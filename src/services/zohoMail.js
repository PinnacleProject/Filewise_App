// Zoho Mail OAuth2 + inbox polling.
//
// Region matters: an India-based Zoho account normally lives on the .in data centre, not
// .com. Set ZOHO_ACCOUNTS_BASE_URL / ZOHO_API_DOMAIN to match where your Zoho Mail account
// actually is (https://accounts.zoho.in / https://mail.zoho.in for India), or leave the
// .com defaults if your org is on the global data centre. Getting this wrong shows up as
// every request failing with an "invalid_client" or "invalid_code" error.
//
// NOTE: endpoint shapes here follow Zoho's documented Mail API as of when this was written.
// Verify against https://www.zoho.com/mail/help/api/ before relying on this in production —
// this code was written without a live Zoho account to test against.

const db = require("../db");

const ACCOUNTS_BASE = process.env.ZOHO_ACCOUNTS_BASE_URL || "https://accounts.zoho.com";
const API_DOMAIN = process.env.ZOHO_API_DOMAIN || "https://mail.zoho.com";
const SCOPE = "ZohoMail.accounts.READ,ZohoMail.messages.READ";

function isConfigured() {
  return Boolean(process.env.ZOHO_CLIENT_ID && process.env.ZOHO_CLIENT_SECRET && process.env.ZOHO_REDIRECT_URI);
}

function requireConfigured() {
  if (!isConfigured()) {
    throw new Error(
      "Zoho isn't configured yet. Set ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET and ZOHO_REDIRECT_URI as environment variables."
    );
  }
}

function getAuthUrl(state) {
  requireConfigured();
  const params = new URLSearchParams({
    scope: SCOPE,
    client_id: process.env.ZOHO_CLIENT_ID,
    response_type: "code",
    access_type: "offline",
    redirect_uri: process.env.ZOHO_REDIRECT_URI,
    prompt: "consent",
    state: state || "",
  });
  return `${ACCOUNTS_BASE}/oauth/v2/auth?${params.toString()}`;
}

async function exchangeCodeForTokens(code) {
  requireConfigured();
  const params = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: process.env.ZOHO_CLIENT_ID,
    client_secret: process.env.ZOHO_CLIENT_SECRET,
    redirect_uri: process.env.ZOHO_REDIRECT_URI,
    code,
  });
  const resp = await fetch(`${ACCOUNTS_BASE}/oauth/v2/token`, { method: "POST", body: params });
  const data = await resp.json();
  if (!resp.ok || data.error) {
    throw new Error("Zoho token exchange failed: " + (data.error || resp.status));
  }
  return data; // { access_token, refresh_token, expires_in, ... }
}

async function refreshAccessToken(refreshToken) {
  requireConfigured();
  const params = new URLSearchParams({
    grant_type: "refresh_token",
    client_id: process.env.ZOHO_CLIENT_ID,
    client_secret: process.env.ZOHO_CLIENT_SECRET,
    refresh_token: refreshToken,
  });
  const resp = await fetch(`${ACCOUNTS_BASE}/oauth/v2/token`, { method: "POST", body: params });
  const data = await resp.json();
  if (!resp.ok || data.error) {
    throw new Error("Zoho token refresh failed: " + (data.error || resp.status));
  }
  return data; // { access_token, expires_in, ... } — refresh_token is not reissued
}

async function fetchPrimaryAccount(accessToken) {
  const resp = await fetch(`${API_DOMAIN}/api/accounts`, {
    headers: { Authorization: `Zoho-oauthtoken ${accessToken}` },
  });
  const data = await resp.json();
  if (!resp.ok) throw new Error("Could not list Zoho Mail accounts: " + resp.status);
  const account = data && data.data && data.data[0];
  if (!account) throw new Error("No Zoho Mail account returned for this login.");
  return { accountId: account.accountId, email: account.primaryEmailAddress || account.mailboxAddress };
}

/** Ensures the stored access token is fresh, refreshing it (and persisting the new
 *  expiry) if it's within 2 minutes of expiring or already expired. Returns the row. */
async function getFreshConnection() {
  const { rows } = await db.query("SELECT * FROM zoho_connection WHERE id = 1");
  const conn = rows[0];
  if (!conn || !conn.connected) return null;
  const expiresAt = conn.token_expires_at ? new Date(conn.token_expires_at).getTime() : 0;
  if (expiresAt - Date.now() > 2 * 60 * 1000) return conn;
  const refreshed = await refreshAccessToken(conn.refresh_token);
  const newExpiry = new Date(Date.now() + refreshed.expires_in * 1000);
  await db.query("UPDATE zoho_connection SET access_token=$1, token_expires_at=$2 WHERE id=1", [
    refreshed.access_token,
    newExpiry,
  ]);
  conn.access_token = refreshed.access_token;
  conn.token_expires_at = newExpiry;
  return conn;
}

/** Lists recent inbox messages. Zoho's "list messages" endpoint paginates with start/limit
 *  and returns newest first by default — we just take the first page and filter in code
 *  rather than relying on Zoho's search-key query syntax, which is easy to get subtly wrong. */
async function fetchRecentInboxMessages(conn, limit = 50) {
  const resp = await fetch(
    `${API_DOMAIN}/api/accounts/${conn.zoho_account_id}/messages/view?limit=${limit}&sortBy=date&sortorder=false`,
    { headers: { Authorization: `Zoho-oauthtoken ${conn.access_token}` } }
  );
  const data = await resp.json();
  if (!resp.ok) throw new Error("Could not list Zoho Mail messages: " + resp.status);
  return (data && data.data) || [];
}

/** One sync cycle: refresh token if needed, pull recent inbox mail, and for any message
 *  from an email address that matches a client currently awaiting consent, mark that
 *  client's consent as received. Returns { checked, matched }. Never throws — errors are
 *  written to zoho_connection.last_error so the Integrations page can surface them. */
async function runSyncCycle() {
  let conn;
  try {
    conn = await getFreshConnection();
  } catch (err) {
    await db.query("UPDATE zoho_connection SET last_error=$1 WHERE id=1", [err.message]);
    return { checked: 0, matched: 0, error: err.message };
  }
  if (!conn) return { checked: 0, matched: 0, skipped: true };

  try {
    const messages = await fetchRecentInboxMessages(conn);
    const since = conn.last_synced_at ? new Date(conn.last_synced_at).getTime() : 0;

    const { rows: pending } = await db.query(
      `SELECT id, email FROM clients WHERE consent_status IN ('sent','awaiting','needs_renewal') AND email IS NOT NULL AND email <> ''`
    );
    const byEmail = {};
    pending.forEach((c) => (byEmail[c.email.toLowerCase()] = c.id));

    let matched = 0;
    for (const msg of messages) {
      const receivedAt = Number(msg.receivedTime || msg.sentDateInGMT || 0);
      if (receivedAt && receivedAt <= since) continue; // already covered by a previous cycle
      const fromAddr = (msg.fromAddress || "").toLowerCase().trim();
      const clientId = byEmail[fromAddr];
      if (!clientId) continue;

      const dup = await db.query(
        "SELECT 1 FROM consent_confirmations WHERE client_id=$1 AND source='zoho' AND from_email=$2 AND subject=$3",
        [clientId, fromAddr, msg.subject || ""]
      );
      if (dup.rows.length) continue;

      await db.withTransaction(async (client) => {
        await client.query(
          `UPDATE clients SET consent_status='received', consent_date_received=CURRENT_DATE, consent_method='Zoho Mail — auto-detected' WHERE id=$1`,
          [clientId]
        );
        await client.query(
          `INSERT INTO consent_confirmations (client_id, source, from_email, subject, raw_snippet) VALUES ($1,'zoho',$2,$3,$4)`,
          [clientId, fromAddr, msg.subject || "", (msg.summary || "").slice(0, 500)]
        );
      });
      matched++;
    }

    await db.query("UPDATE zoho_connection SET last_synced_at=now(), last_error=NULL WHERE id=1", []);
    return { checked: messages.length, matched };
  } catch (err) {
    await db.query("UPDATE zoho_connection SET last_error=$1 WHERE id=1", [err.message]);
    return { checked: 0, matched: 0, error: err.message };
  }
}

module.exports = {
  isConfigured,
  getAuthUrl,
  exchangeCodeForTokens,
  fetchPrimaryAccount,
  runSyncCycle,
};
