const express = require("express");
const db = require("../db");
const { hashPassword, verifyPassword } = require("../auth/password");
const {
  issueSessionCookie,
  clearSessionCookie,
  requireAuth,
} = require("../auth/middleware");
const ah = require("../asyncHandler");

const router = express.Router();

function publicUser(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    status: row.status,
    mustChangePassword: row.must_change_password,
  };
}

router.post(
  "/login",
  ah(async (req, res) => {
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");
    if (!email || !password) {
      return res.status(400).json({ error: "Email and password are required." });
    }
    const { rows } = await db.query("SELECT * FROM staff WHERE lower(email) = $1", [email]);
    const row = rows[0];
    // Same generic error whether the email doesn't exist or the password is wrong —
    // don't reveal which staff emails are registered to an unauthenticated caller.
    const genericError = () => res.status(401).json({ error: "Incorrect email or password." });
    if (!row) return genericError();
    if (row.status !== "active") {
      return res.status(403).json({ error: "This account has been deactivated. Contact a Partner." });
    }
    const ok = await verifyPassword(password, row.password_hash);
    if (!ok) return genericError();
    issueSessionCookie(res, row);
    res.json({ user: publicUser(row) });
  })
);

router.post("/logout", (req, res) => {
  clearSessionCookie(res);
  res.json({ ok: true });
});

router.get("/me", requireAuth, (req, res) => {
  res.json({ user: publicUser(req.user) });
});

router.post(
  "/change-password",
  requireAuth,
  ah(async (req, res) => {
    const newPassword = String(req.body.newPassword || "");
    const currentPassword = String(req.body.currentPassword || "");
    if (newPassword.length < 8) {
      return res.status(400).json({ error: "New password must be at least 8 characters." });
    }
    const { rows } = await db.query(
      "SELECT password_hash, must_change_password FROM staff WHERE id = $1",
      [req.user.id]
    );
    const row = rows[0];
    // A forced first-login change doesn't require re-entering the temp password (they just
    // used it to sign in); any later, voluntary change does require the current password.
    if (!row.must_change_password) {
      if (!currentPassword) {
        return res.status(400).json({ error: "Current password is required." });
      }
      const ok = await verifyPassword(currentPassword, row.password_hash);
      if (!ok) return res.status(401).json({ error: "Current password is incorrect." });
    }
    const hash = await hashPassword(newPassword);
    await db.query(
      "UPDATE staff SET password_hash = $1, must_change_password = false WHERE id = $2",
      [hash, req.user.id]
    );
    res.json({ ok: true });
  })
);

module.exports = { router, publicUser };
