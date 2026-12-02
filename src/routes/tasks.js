const express = require("express");
const db = require("../db");
const { requireAuth, requireRole } = require("../auth/middleware");
const ah = require("../asyncHandler");

const router = express.Router();
router.use(requireAuth);

async function shapeTasks(rows) {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const { rows: noteRows } = await db.query(
    "SELECT * FROM task_notes WHERE task_id = ANY($1) ORDER BY created_at",
    [ids]
  );
  const notesByTask = {};
  noteRows.forEach((n) => {
    (notesByTask[n.task_id] ||= []).push({ by: n.author_name, at: n.created_at, text: n.body });
  });
  return rows.map((t) => ({
    id: t.id,
    title: t.title,
    client: t.client_id,
    clientName: t.client_name || null,
    assignedTo: t.assigned_to,
    assignedToName: t.assigned_to_name || null,
    assignedBy: t.assigned_by,
    assignedByName: t.assigned_by_name || null,
    priority: t.priority,
    status: t.status,
    due: t.due_date,
    completedAt: t.completed_at,
    billing: {
      status: t.billing_status,
      invoiceNumber: t.invoice_number,
      invoiceDate: t.invoice_date,
      amount: t.invoice_amount !== null && t.invoice_amount !== undefined ? Number(t.invoice_amount) : null,
    },
    notes: notesByTask[t.id] || [],
  }));
}

const SELECT_TASK_JOIN = `
  SELECT t.*, c.name AS client_name, a.name AS assigned_to_name, b.name AS assigned_by_name
  FROM tasks t
  LEFT JOIN clients c ON c.id = t.client_id
  LEFT JOIN staff a ON a.id = t.assigned_to
  LEFT JOIN staff b ON b.id = t.assigned_by
`;

router.get(
  "/",
  ah(async (req, res) => {
    let sql = SELECT_TASK_JOIN;
    const params = [];
    if (req.user.role === "staff") {
      sql += ` WHERE t.assigned_to = $1`;
      params.push(req.user.id);
    }
    sql += ` ORDER BY t.created_at DESC`;
    const { rows } = await db.query(sql, params);
    res.json({ tasks: await shapeTasks(rows) });
  })
);

router.post(
  "/",
  requireRole("partner", "hr"),
  ah(async (req, res) => {
    const b = req.body || {};
    const title = String(b.title || "").trim();
    if (!title) return res.status(400).json({ error: "Task title is required." });
    if (!b.assignedTo) return res.status(400).json({ error: "Choose who to assign this to." });
    const { rows } = await db.query(
      `INSERT INTO tasks (title, client_id, assigned_to, assigned_by, priority, due_date)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [title, b.clientId || null, b.assignedTo, req.user.id, b.priority || "medium", b.due || null]
    );
    const { rows: full } = await db.query(SELECT_TASK_JOIN + " WHERE t.id = $1", [rows[0].id]);
    const [shaped] = await shapeTasks(full);
    res.status(201).json({ task: shaped });
  })
);

// A staff member may only update the status of their own task; Partner/HR can update any.
router.patch(
  "/:id/status",
  ah(async (req, res) => {
    const status = String(req.body.status || "");
    if (!["pending", "in_progress", "blocked", "completed"].includes(status)) {
      return res.status(400).json({ error: "Invalid status." });
    }
    const { rows: existing } = await db.query("SELECT assigned_to, completed_at FROM tasks WHERE id = $1", [
      req.params.id,
    ]);
    if (!existing[0]) return res.status(404).json({ error: "Task not found." });
    const canEdit = ["partner", "hr"].includes(req.user.role) || existing[0].assigned_to === req.user.id;
    if (!canEdit) return res.status(403).json({ error: "You can only update your own tasks." });
    // Stamp completed_at the first time a task reaches 'completed' — never overwritten on
    // later status changes, so it stays a true record of when the work first finished.
    if (status === "completed" && !existing[0].completed_at) {
      await db.query("UPDATE tasks SET status=$1, completed_at=CURRENT_DATE, updated_at=now() WHERE id=$2", [
        status,
        req.params.id,
      ]);
    } else {
      await db.query("UPDATE tasks SET status=$1, updated_at=now() WHERE id=$2", [status, req.params.id]);
    }
    res.json({ ok: true });
  })
);

// Billing: whether a GST invoice has been raised for a completed task. Restricted to
// Partner/HR, same as reassigning — this is back-office bookkeeping, not something a
// staff member marks on their own task.
router.patch(
  "/:id/billing",
  requireRole("partner", "hr"),
  ah(async (req, res) => {
    const action = String(req.body.action || "");
    const { rows: existing } = await db.query("SELECT status FROM tasks WHERE id = $1", [req.params.id]);
    if (!existing[0]) return res.status(404).json({ error: "Task not found." });
    if (existing[0].status !== "completed") {
      return res.status(400).json({ error: "Only completed tasks can be marked for billing." });
    }
    if (action === "invoice") {
      const invoiceNumber = String(req.body.invoiceNumber || "").trim() || null;
      const invoiceDate = req.body.invoiceDate || new Date().toISOString().slice(0, 10);
      let amount = null;
      if (req.body.amount !== undefined && req.body.amount !== null && req.body.amount !== "") {
        const n = Number(req.body.amount);
        if (!Number.isNaN(n)) amount = n;
      }
      await db.query(
        `UPDATE tasks SET billing_status='invoiced', invoice_number=$1, invoice_date=$2, invoice_amount=$3, updated_at=now() WHERE id=$4`,
        [invoiceNumber, invoiceDate, amount, req.params.id]
      );
    } else if (action === "uninvoice") {
      await db.query(
        `UPDATE tasks SET billing_status='not_billed', invoice_number=NULL, invoice_date=NULL, invoice_amount=NULL, updated_at=now() WHERE id=$1`,
        [req.params.id]
      );
    } else {
      return res.status(400).json({ error: "Unknown action." });
    }
    res.json({ ok: true });
  })
);

// CSV of completed, not-yet-invoiced tasks — meant to feed into a separate GST invoice
// manager. A real file download (unlike the prototype, which could only offer a
// copy-paste view inside its preview sandbox).
router.get(
  "/export/billing.csv",
  requireRole("partner", "hr"),
  ah(async (req, res) => {
    const { rows } = await db.query(`
      SELECT t.title, t.completed_at, c.name AS client_name, c.pan, c.gstin, a.name AS assigned_to_name
      FROM tasks t
      LEFT JOIN clients c ON c.id = t.client_id
      LEFT JOIN staff a ON a.id = t.assigned_to
      WHERE t.status = 'completed' AND t.billing_status = 'not_billed'
      ORDER BY t.completed_at NULLS LAST, t.title
    `);
    const esc = (v) => {
      const s = v === null || v === undefined ? "" : String(v);
      return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    // pg returns a DATE column as a JS Date object, not a string — String(date) gives a
    // locale-formatted string like "Wed Aug 26 2026 ...", not an ISO date. Format explicitly.
    const dateOnly = (v) => {
      if (!v) return "";
      if (v instanceof Date) return v.toISOString().slice(0, 10);
      return String(v).slice(0, 10);
    };
    const header = ["Client Name", "PAN", "GSTIN", "Task / Service", "Assigned To", "Completed Date", "Amount"];
    const lines = [header.join(",")];
    rows.forEach((r) => {
      lines.push(
        [r.client_name, r.pan, r.gstin, r.title, r.assigned_to_name, dateOnly(r.completed_at), ""].map(esc).join(",")
      );
    });
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="filewise-unbilled-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(lines.join("\n"));
  })
);

router.post(
  "/:id/notes",
  ah(async (req, res) => {
    const text = String(req.body.text || "").trim();
    if (!text) return res.status(400).json({ error: "Note text is required." });
    const { rows: existing } = await db.query("SELECT assigned_to FROM tasks WHERE id = $1", [req.params.id]);
    if (!existing[0]) return res.status(404).json({ error: "Task not found." });
    const canEdit = ["partner", "hr"].includes(req.user.role) || existing[0].assigned_to === req.user.id;
    if (!canEdit) return res.status(403).json({ error: "You can only update your own tasks." });
    await db.query(
      "INSERT INTO task_notes (task_id, author_id, author_name, body) VALUES ($1,$2,$3,$4)",
      [req.params.id, req.user.id, req.user.name, text]
    );
    res.status(201).json({ ok: true });
  })
);

// Reassign — a task that's stuck, or whose owner is on leave, moves to someone else in
// one call, with the handoff logged into its history for the audit trail.
router.patch(
  "/:id/reassign",
  requireRole("partner", "hr"),
  ah(async (req, res) => {
    const newAssignee = req.body.assignedTo;
    const reason = String(req.body.reason || "").trim();
    if (!newAssignee) return res.status(400).json({ error: "Choose who to reassign this to." });

    let outcome;
    try {
      outcome = await db.withTransaction(async (client) => {
        const { rows: taskRows } = await client.query("SELECT * FROM tasks WHERE id=$1 FOR UPDATE", [
          req.params.id,
        ]);
        if (!taskRows[0]) {
          const e = new Error("Task not found.");
          e.status = 404;
          throw e;
        }
        const { rows: oldStaffRows } = await client.query("SELECT name FROM staff WHERE id=$1", [
          taskRows[0].assigned_to,
        ]);
        const { rows: newStaffRows } = await client.query("SELECT name FROM staff WHERE id=$1", [newAssignee]);
        if (!newStaffRows[0]) {
          const e = new Error("New assignee not found.");
          e.status = 400;
          throw e;
        }
        const oldName = oldStaffRows[0] ? oldStaffRows[0].name : "Unassigned";
        const newName = newStaffRows[0].name;
        await client.query("UPDATE tasks SET assigned_to=$1, updated_at=now() WHERE id=$2", [
          newAssignee,
          req.params.id,
        ]);
        const noteText = `Reassigned from ${oldName} to ${newName}${reason ? " — " + reason : ""}`;
        await client.query(
          "INSERT INTO task_notes (task_id, author_id, author_name, body) VALUES ($1,$2,$3,$4)",
          [req.params.id, req.user.id, req.user.name, noteText]
        );
        return { newName };
      });
    } catch (err) {
      if (err.status) return res.status(err.status).json({ error: err.message });
      throw err;
    }
    res.json({ ok: true, reassignedTo: outcome.newName });
  })
);

module.exports = router;
