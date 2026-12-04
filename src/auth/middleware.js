const jwt = require("jsonwebtoken");
const db = require("../db");

const COOKIE_NAME = "filewise_session";
const TOKEN_TTL = "12h";

function requireJwtSecret() {
  const secret = process.env.JWT_SECRET;

  console.error("[JWT diagnostic]", {
    configured: Boolean(secret),
    length: secret ? secret.length : 0,
  });

  if (!secret) {
    throw new Error(
      "JWT_SECRET is not set. Generate one (e.g. `openssl rand -hex 32`) and set it as an environment variable."
    );
  }

  return secret;
}
function issueSessionCookie(res, staffRow) {
  const token = jwt.sign({ sub: staffRow.id }, requireJwtSecret(), {
    expiresIn: TOKEN_TTL,
  });
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 12 * 60 * 60 * 1000,
  });
}

function clearSessionCookie(res) {
  res.clearCookie(COOKIE_NAME);
}

/** Populates req.user from the session cookie. Responds 401 if missing/invalid/expired,
 *  or if the account has since been deactivated — a deactivated staff member is logged
 *  out on their very next request, not just blocked from logging in again. */
async function requireAuth(req, res, next) {
  try {
    const token = req.cookies && req.cookies[COOKIE_NAME];
    if (!token) return res.status(401).json({ error: "Not signed in." });
    const payload = jwt.verify(token, requireJwtSecret());
    const { rows } = await db.query(
      "SELECT id, name, email, role, status, must_change_password FROM staff WHERE id = $1",
      [payload.sub]
    );
    const user = rows[0];
    if (!user || user.status !== "active") {
      clearSessionCookie(res);
      return res.status(401).json({ error: "Session no longer valid." });
    }
    req.user = user;
    next();
  } catch (err) {
    clearSessionCookie(res);
    return res.status(401).json({ error: "Session expired or invalid." });
  }
}

/** Use after requireAuth. Pass the roles allowed to proceed, e.g. requireRole('partner','hr'). */
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: "You don't have permission to do that." });
    }
    next();
  };
}

module.exports = {
  COOKIE_NAME,
  issueSessionCookie,
  clearSessionCookie,
  requireAuth,
  requireRole,
};
