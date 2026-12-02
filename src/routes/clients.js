const express = require("express");
const db = require("../db");
const { requireAuth, requireRole } = require("../auth/middleware");
const ah = require("../asyncHandler");

const router = express.Router();
router.use(requireAuth);

async function shapeClients(rows) {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const { rows: svcRows } = await db.query(
    "SELECT client_id, service_label FROM client_services WHERE client_id = ANY($1)",
    [ids]
  );
  const svcByClient = {};
  svcRows.forEach((r) => {
    (svcByClient[r.client_id] ||= []).push(r.service_label);
  });
  return rows.map((c) => ({
    id: c.id,
    name: c.name,
    constitution: c.constitution,
    pan: c.pan,
    gstin: c.gstin,
    email: c.email,
    phone: c.phone,
    rm: c.relationship_manager_id,
    rmName: c.rm_name || null,
    services: svcByClient[c.id] || [],
    notes: c.notes || "",
    consent: {
      status: c.consent_status,
      dateSent: c.consent_date_sent,
      dateReceived: c.consent_date_received,
      method: c.consent_method,
    },
  }));
}

router.get(
  "/",
  ah(async (req, res) => {
    let sql = `SELECT c.*, s.name AS rm_name FROM clients c LEFT JOIN staff s ON s.id = c.relationship_manager_id`;
    const params = [];
    // Staff only see clients where they're the relationship manager — same restriction as the prototype.
    if (req.user.role === "staff") {
      sql += ` WHERE c.relationship_manager_id = $1`;
      params.push(req.user.id);
    }
    sql += ` ORDER BY c.created_at DESC`;
    const { rows } = await db.query(sql, params);
    res.json({ clients: await shapeClients(rows) });
  })
);

router.post(
  "/",
  requireRole("partner"),
  ah(async (req, res) => {
    const b = req.body || {};
    const name = String(b.name || "").trim();
    if (!name) return res.status(400).json({ error: "Client name is required." });
    const services = Array.isArray(b.services) ? b.services : [];
    const consentApplicable = b.consentApplicable !== false; // default true unless explicitly false

    const created = await db.withTransaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO clients (name, constitution, pan, gstin, email, phone, relationship_manager_id, notes, consent_status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [
          name,
          b.constitution || null,
          (b.pan || "").toUpperCase() || null,
          (b.gstin || "").toUpperCase() || null,
          b.email || null,
          b.phone || null,
          b.rm || null,
          b.notes || "",
          consentApplicable ? "draft" : "not_applicable",
        ]
      );
      const c = rows[0];
      for (const label of services) {
        await client.query(
          "INSERT INTO client_services (client_id, service_label) VALUES ($1,$2) ON CONFLICT DO NOTHING",
          [c.id, label]
        );
      }
      return c;
    });

    const [shaped] = await shapeClients([created]);
    res.status(201).json({ client: shaped });
  })
);

// Consent actions: send | receive | notapplicable | applicable — mirrors the drawer/tracker
// buttons in the UI. Restricted to Partner, same as the prototype.
router.patch(
  "/:id/consent",
  requireRole("partner"),
  ah(async (req, res) => {
    const action = String(req.body.action || "");
    const id = req.params.id;
    let sql, params;
    if (action === "send") {
      sql = `UPDATE clients SET consent_status='sent', consent_date_sent=CURRENT_DATE WHERE id=$1 RETURNING *`;
      params = [id];
    } else if (action === "receive") {
      const method = String(req.body.method || "Confirmed");
      sql = `UPDATE clients SET consent_status='received', consent_date_received=CURRENT_DATE, consent_method=$2 WHERE id=$1 RETURNING *`;
      params = [id, method];
      await db.query(
        `INSERT INTO consent_confirmations (client_id, source, from_email, subject) VALUES ($1,'manual',NULL,$2)`,
        [id, method]
      );
    } else if (action === "notapplicable") {
      sql = `UPDATE clients SET consent_status='not_applicable', consent_date_sent=NULL, consent_date_received=NULL, consent_method=NULL WHERE id=$1 RETURNING *`;
      params = [id];
    } else if (action === "applicable") {
      sql = `UPDATE clients SET consent_status='draft', consent_date_sent=NULL, consent_date_received=NULL, consent_method=NULL WHERE id=$1 RETURNING *`;
      params = [id];
    } else {
      return res.status(400).json({ error: "Unknown action." });
    }
    const { rows } = await db.query(sql, params);
    if (!rows[0]) return res.status(404).json({ error: "Client not found." });
    const [shaped] = await shapeClients([{ ...rows[0], rm_name: null }]);
    res.json({ client: shaped });
  })
);

module.exports = router;
