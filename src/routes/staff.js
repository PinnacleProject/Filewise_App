const express = require("express");
const db = require("../db");
const { requireAuth, requireRole } = require("../auth/middleware");
const { hashPassword, generateTempPassword } = require("../auth/password");
const ah = require("../asyncHandler");

const router = express.Router();
router.use(requireAuth);

function shape(row, taskCounts) {
  const counts = taskCounts && taskCounts[row.id];
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    status: row.status,
    joined: row.joined_at,
    openTasks: counts ? counts.open : 0,
    completedTasks: counts ? counts.completed : 0,
  };
}

router.get(
  "/",
  ah(async (req, res) => {
    const { rows: staffRows } = await db.query(
      "SELECT * FROM staff ORDER BY (role = 'partner') DESC, (role = 'hr') DESC, name"
    );
    const { rows: taskAgg } = await db.query(`
      SELECT assigned_to,
             count(*) FILTER (WHERE status <> 'completed') AS open,
             count(*) FILTER (WHERE status = 'completed') AS completed
      FROM tasks
      WHERE assigned_to IS NOT NULL
      GROUP BY assigned_to
    `);
    const counts = {};
    taskAgg.forEach((r) => {
      counts[r.assigned_to] = { open: Number(r.open), completed: Number(r.completed) };
    });
    res.json({ staff: staffRows.map((r) => shape(r, counts)) });
  })
);

router.post(
  "/",
  requireRole("partner", "hr"),
  ah(async (req, res) => {
    const name = String(req.body.name || "").trim();
    const email = String(req.body.email || "").trim().toLowerCase();
    const role = String(req.body.role || "staff");
    if (!name || !email) {
      return res.status(400).json({ error: "Name and email are required." });
    }
    if (!["staff", "hr"].includes(role)) {
      return res.status(400).json({ error: "Role must be staff or hr." });
    }
    const existing = await db.query("SELECT id FROM staff WHERE lower(email) = $1", [email]);
    if (existing.rows.length) {
      return res.status(409).json({ error: "A staff member with that email already exists." });
    }
    const tempPassword = generateTempPassword();
    const hash = await hashPassword(tempPassword);
    const { rows } = await db.query(
      `INSERT INTO staff (name, email, password_hash, role) VALUES ($1,$2,$3,$4) RETURNING *`,
      [name, email, hash, role]
    );
    res.status(201).json({ staff: shape(rows[0]), tempPassword });
  })
);

router.patch(
  "/:id/status",
  requireRole("partner", "hr"),
  ah(async (req, res) => {
    const status = String(req.body.status || "");
    if (!["active", "inactive"].includes(status)) {
      return res.status(400).json({ error: "Status must be active or inactive." });
    }
    if (req.params.id === req.user.id && status === "inactive") {
      return res.status(400).json({ error: "You can't deactivate your own account." });
    }
    const { rows } = await db.query("UPDATE staff SET status = $1 WHERE id = $2 RETURNING *", [
      status,
      req.params.id,
    ]);
    if (!rows[0]) return res.status(404).json({ error: "Staff member not found." });
    res.json({ staff: shape(rows[0]) });
  })
);

// Full task history for one staff member — backs the employee detail drawer.
router.get(
  "/:id/tasks",
  ah(async (req, res) => {
    const { rows } = await db.query(
      `SELECT t.*, c.name AS client_name
       FROM tasks t LEFT JOIN clients c ON c.id = t.client_id
       WHERE t.assigned_to = $1
       ORDER BY t.due_date DESC NULLS LAST`,
      [req.params.id]
    );
    res.json({
      tasks: rows.map((t) => ({
        id: t.id,
        title: t.title,
        clientId: t.client_id,
        clientName: t.client_name,
        priority: t.priority,
        status: t.status,
        due: t.due_date,
      })),
    });
  })
);

module.exports = router;
