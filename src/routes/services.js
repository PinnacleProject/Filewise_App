const express = require("express");
const db = require("../db");
const { requireAuth, requireRole } = require("../auth/middleware");
const ah = require("../asyncHandler");

const router = express.Router();
router.use(requireAuth);

router.get(
  "/",
  ah(async (req, res) => {
    const { rows } = await db.query("SELECT label FROM services ORDER BY created_at");
    res.json({ services: rows.map((r) => r.label) });
  })
);

router.post(
  "/",
  requireRole("partner", "hr"),
  ah(async (req, res) => {
    const label = String(req.body.label || "").trim();
    if (!label) return res.status(400).json({ error: "Service name is required." });
    const existing = await db.query("SELECT 1 FROM services WHERE lower(label) = lower($1)", [label]);
    if (existing.rows.length) {
      return res.status(409).json({ error: `"${label}" is already in the list.` });
    }
    await db.query("INSERT INTO services (label) VALUES ($1)", [label]);
    res.status(201).json({ ok: true });
  })
);

// Deleting a service also strips it from every client that has it — same cascade
// behaviour as the prototype, done here as one transaction instead of client-side.
router.delete(
  "/:label",
  requireRole("partner", "hr"),
  ah(async (req, res) => {
    const label = decodeURIComponent(req.params.label);
    await db.withTransaction(async (client) => {
      await client.query("DELETE FROM client_services WHERE service_label = $1", [label]);
      await client.query("DELETE FROM services WHERE label = $1", [label]);
    });
    res.json({ ok: true });
  })
);

module.exports = router;
