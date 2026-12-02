const express = require("express");
const crypto = require("crypto");
const db = require("../db");
const { requireAuth, requireRole } = require("../auth/middleware");
const ah = require("../asyncHandler");
const zoho = require("../services/zohoMail");

const router = express.Router();

router.get(
  "/status",
  requireAuth,
  ah(async (req, res) => {
    const { rows } = await db.query(
      "SELECT connected, account_email, last_synced_at, last_error FROM zoho_connection WHERE id = 1"
    );
    const conn = rows[0] || {};
    res.json({
      configured: zoho.isConfigured(),
      connected: !!conn.connected,
      accountEmail: conn.account_email || null,
      lastSyncedAt: conn.last_synced_at || null,
      lastError: conn.last_error || null,
    });
  })
);

// Kicks off the OAuth redirect. Partner-only — starting this flow authorizes the app
// against a real Zoho mailbox, so it shouldn't be triggerable by just anyone signed in.
router.get(
  "/connect",
  requireAuth,
  requireRole("partner"),
  ah(async (req, res) => {
    if (!zoho.isConfigured()) {
      return res
        .status(400)
        .send("Zoho isn't configured on this server yet — set ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET and ZOHO_REDIRECT_URI, then redeploy.");
    }
    const state = crypto.randomBytes(16).toString("hex");
    res.cookie("zoho_oauth_state", state, { httpOnly: true, maxAge: 10 * 60 * 1000, sameSite: "lax" });
    res.redirect(zoho.getAuthUrl(state));
  })
);

// Zoho redirects the browser back here after the user approves (or denies) access.
router.get(
  "/callback",
  requireAuth,
  requireRole("partner"),
  ah(async (req, res) => {
    const { code, state, error } = req.query;
    const expectedState = req.cookies && req.cookies.zoho_oauth_state;
    res.clearCookie("zoho_oauth_state");
    if (error) return res.redirect("/?zoho=denied");
    if (!code || !state || state !== expectedState) {
      return res.redirect("/?zoho=error");
    }
    try {
      const tokens = await zoho.exchangeCodeForTokens(code);
      const account = await zoho.fetchPrimaryAccount(tokens.access_token);
      const expiresAt = new Date(Date.now() + tokens.expires_in * 1000);
      await db.query(
        `UPDATE zoho_connection SET connected=true, account_email=$1, zoho_account_id=$2,
           access_token=$3, refresh_token=$4, token_expires_at=$5, last_error=NULL WHERE id=1`,
        [account.email, account.accountId, tokens.access_token, tokens.refresh_token, expiresAt]
      );
      res.redirect("/?zoho=connected");
    } catch (err) {
      await db.query("UPDATE zoho_connection SET last_error=$1 WHERE id=1", [err.message]);
      res.redirect("/?zoho=error");
    }
  })
);

router.post(
  "/disconnect",
  requireAuth,
  requireRole("partner"),
  ah(async (req, res) => {
    await db.query(
      `UPDATE zoho_connection SET connected=false, account_email=NULL, zoho_account_id=NULL,
         access_token=NULL, refresh_token=NULL, token_expires_at=NULL, last_error=NULL WHERE id=1`
    );
    res.json({ ok: true });
  })
);

// Manual "sync now" so a Partner can test the connection without waiting for the next
// scheduled poll (see src/jobs/zohoPoller.js for the automatic cadence).
router.post(
  "/sync",
  requireAuth,
  requireRole("partner"),
  ah(async (req, res) => {
    const result = await zoho.runSyncCycle();
    res.json(result);
  })
);

module.exports = router;
