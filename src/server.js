require("dotenv").config();

const path = require("path");
const express = require("express");
const cookieParser = require("cookie-parser");
const cors = require("cors");

const db = require("./db");
const { startZohoPoller } = require("./jobs/zohoPoller");

const { router: authRouter } = require("./routes/auth");
const staffRouter = require("./routes/staff");
const servicesRouter = require("./routes/services");
const clientsRouter = require("./routes/clients");
const tasksRouter = require("./routes/tasks");
const zohoRouter = require("./routes/zoho");
const stateRouter = require("./routes/state");

const app = express();
app.set("trust proxy", 1); // Render/Railway sit behind a proxy — needed for secure cookies to work correctly

// CORS is only relevant if the frontend is ever served from a different origin than the
// API (e.g. local dev with a separate dev server). In production the frontend is served
// by this same Express app (see the static block below), so requests are same-origin and
// cookies work without any CORS configuration at all. CORS_ORIGIN is opt-in.
if (process.env.CORS_ORIGIN) {
  app.use(cors({ origin: process.env.CORS_ORIGIN, credentials: true }));
}

app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());

app.use("/api/auth", authRouter);
app.use("/api/staff", staffRouter);
app.use("/api/services", servicesRouter);
app.use("/api/clients", clientsRouter);
app.use("/api/tasks", tasksRouter);
app.use("/api/zoho", zohoRouter);
app.use("/api/state", stateRouter);

app.get("/api/health", (req, res) => res.json({ ok: true }));

// Serve the frontend. Anything that isn't an /api/* route falls through to index.html so
// the client-side app can handle its own routing/refreshes.
const PUBLIC_DIR = path.join(__dirname, "..", "public");
app.use(express.static(PUBLIC_DIR));
app.get(/^(?!\/api\/).*/, (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, "index.html"));
});

// Central error handler — catches anything asyncHandler forwarded, plus body-parser
// errors etc. Always JSON, never leaks stack traces to the client.
app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return next(err);
  const status = err.status && Number.isInteger(err.status) ? err.status : 500;
  res.status(status).json({ error: status === 500 ? "Something went wrong on our end." : err.message });
});

const PORT = process.env.PORT || 3000;

async function start() {
  if (!process.env.JWT_SECRET) {
    console.error("FATAL: JWT_SECRET is not set. Generate one (e.g. `openssl rand -hex 32`) and set it as an environment variable.");
    process.exit(1);
  }
  await db.ensureSchema();
  await bootstrapFirstAdmin();
  startZohoPoller();
  app.listen(PORT, () => {
    console.log(`Filewise server listening on port ${PORT}`);
  });
}

/** If the staff table is empty and BOOTSTRAP_ADMIN_* env vars are set, creates the first
 *  Partner account so there's a way to log in at all on a brand-new deployment. Safe to
 *  leave these env vars set permanently — this only ever fires when staff is empty. */
async function bootstrapFirstAdmin() {
  const { rows } = await db.query("SELECT count(*)::int AS n FROM staff");
  if (rows[0].n > 0) return;
  const name = process.env.BOOTSTRAP_ADMIN_NAME;
  const email = process.env.BOOTSTRAP_ADMIN_EMAIL;
  const password = process.env.BOOTSTRAP_ADMIN_PASSWORD;
  if (!name || !email || !password) {
    console.warn(
      "No staff accounts exist yet, and BOOTSTRAP_ADMIN_NAME/EMAIL/PASSWORD aren't all set — " +
        "no one will be able to log in. Set those three environment variables and restart, " +
        "or run `npm run create-admin`."
    );
    return;
  }
  const { hashPassword } = require("./auth/password");
  const hash = await hashPassword(password);
  await db.query(
    `INSERT INTO staff (name, email, password_hash, role, must_change_password) VALUES ($1,$2,$3,'partner',true)`,
    [name, email.toLowerCase(), hash]
  );
  console.log(`Bootstrapped first Partner account: ${email}`);
}

start().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
