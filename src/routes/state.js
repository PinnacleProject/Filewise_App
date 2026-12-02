// A single aggregate read for the frontend to hydrate its whole UI from, refreshed after
// every mutation. Keeps the client-side rendering code close to the original prototype
// (which worked off one in-memory STATE object) while every write still goes through its
// own validated, authorised, real endpoint — this route is read-only.
const express = require("express");
const db = require("../db");
const { requireAuth } = require("../auth/middleware");
const ah = require("../asyncHandler");
const { publicUser } = require("./auth");

const router = express.Router();
router.use(requireAuth);

router.get(
  "/",
  ah(async (req, res) => {
    const [staffRes, servicesRes, zohoRes] = await Promise.all([
      db.query("SELECT * FROM staff ORDER BY (role='partner') DESC, (role='hr') DESC, name"),
      db.query("SELECT label FROM services ORDER BY created_at"),
      db.query("SELECT connected, account_email, last_synced_at, last_error FROM zoho_connection WHERE id=1"),
    ]);

    let clientSql = `SELECT c.*, s.name AS rm_name FROM clients c LEFT JOIN staff s ON s.id=c.relationship_manager_id`;
    const clientParams = [];
    let taskSql = `
      SELECT t.*, c.name AS client_name, a.name AS assigned_to_name, b.name AS assigned_by_name
      FROM tasks t LEFT JOIN clients c ON c.id=t.client_id
      LEFT JOIN staff a ON a.id=t.assigned_to LEFT JOIN staff b ON b.id=t.assigned_by`;
    const taskParams = [];
    if (req.user.role === "staff") {
      clientSql += ` WHERE c.relationship_manager_id = $1`;
      clientParams.push(req.user.id);
      taskSql += ` WHERE t.assigned_to = $1`;
      taskParams.push(req.user.id);
    }
    clientSql += ` ORDER BY c.created_at DESC`;
    taskSql += ` ORDER BY t.created_at DESC`;

    const [clientsRes, tasksRes] = await Promise.all([
      db.query(clientSql, clientParams),
      db.query(taskSql, taskParams),
    ]);

    const clientIds = clientsRes.rows.map((c) => c.id);
    const svcRes = clientIds.length
      ? await db.query("SELECT client_id, service_label FROM client_services WHERE client_id = ANY($1)", [clientIds])
      : { rows: [] };
    const svcByClient = {};
    svcRes.rows.forEach((r) => (svcByClient[r.client_id] ||= []).push(r.service_label));

    const taskIds = tasksRes.rows.map((t) => t.id);
    const notesRes = taskIds.length
      ? await db.query("SELECT * FROM task_notes WHERE task_id = ANY($1) ORDER BY created_at", [taskIds])
      : { rows: [] };
    const notesByTask = {};
    notesRes.rows.forEach((n) =>
      (notesByTask[n.task_id] ||= []).push({ by: n.author_name, at: n.created_at, text: n.body })
    );

    const taskAggRes = await db.query(`
      SELECT assigned_to, count(*) FILTER (WHERE status <> 'completed') AS open,
             count(*) FILTER (WHERE status = 'completed') AS completed
      FROM tasks WHERE assigned_to IS NOT NULL GROUP BY assigned_to
    `);
    const workload = {};
    taskAggRes.rows.forEach((r) => (workload[r.assigned_to] = { open: Number(r.open), completed: Number(r.completed) }));

    res.json({
      me: publicUser(req.user),
      staff: staffRes.rows.map((s) => ({
        id: s.id,
        name: s.name,
        email: s.email,
        role: s.role,
        status: s.status,
        joined: s.joined_at,
        openTasks: (workload[s.id] || {}).open || 0,
        completedTasks: (workload[s.id] || {}).completed || 0,
      })),
      services: servicesRes.rows.map((r) => r.label),
      clients: clientsRes.rows.map((c) => ({
        id: c.id,
        name: c.name,
        constitution: c.constitution,
        pan: c.pan,
        gstin: c.gstin,
        email: c.email,
        phone: c.phone,
        rm: c.relationship_manager_id,
        rmName: c.rm_name,
        services: svcByClient[c.id] || [],
        notes: c.notes || "",
        consent: {
          status: c.consent_status,
          dateSent: c.consent_date_sent,
          dateReceived: c.consent_date_received,
          method: c.consent_method,
        },
      })),
      tasks: tasksRes.rows.map((t) => ({
        id: t.id,
        title: t.title,
        client: t.client_id,
        clientName: t.client_name,
        assignedTo: t.assigned_to,
        assignedToName: t.assigned_to_name,
        assignedBy: t.assigned_by,
        assignedByName: t.assigned_by_name,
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
      })),
      zoho: {
        connected: !!(zohoRes.rows[0] && zohoRes.rows[0].connected),
        accountEmail: zohoRes.rows[0] && zohoRes.rows[0].account_email,
        lastSyncedAt: zohoRes.rows[0] && zohoRes.rows[0].last_synced_at,
        lastError: zohoRes.rows[0] && zohoRes.rows[0].last_error,
      },
    });
  })
);

module.exports = router;
