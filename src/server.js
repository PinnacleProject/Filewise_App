
require("dotenv").config();

const express = require("express");
const cookieParser = require("cookie-parser");
const cors = require("cors");
const path = require("path");
const app = express();

app.set("trust proxy", 1);

if (process.env.CORS_ORIGIN) {
  app.use(
    cors({
      origin: process.env.CORS_ORIGIN,
      credentials: true,
    })
  );
}

app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());

// Existing API routes
const { router: authRouter } = require("./routes/auth");
const staffRouter = require("./routes/staff");
const servicesRouter = require("./routes/services");
const clientsRouter = require("./routes/clients");
const tasksRouter = require("./routes/tasks");
const zohoRouter = require("./routes/zoho");
const stateRouter = require("./routes/state");

// React frontend fallback
const PUBLIC_DIR = path.join(__dirname, "..", "public");

app.get(/^(?!\/api(?:\/|$)).*/, (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, "index.html"));
});

app.use("/api/auth", authRouter);
app.use("/api/staff", staffRouter);
app.use("/api/services", servicesRouter);
app.use("/api/clients", clientsRouter);
app.use("/api/tasks", tasksRouter);
app.use("/api/zoho", zohoRouter);
app.use("/api/state", stateRouter);

app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    message: "Filewise API is running",
  });
});

// API 404 handler
app.use("/api", (req, res) => {
  res.status(404).json({
    error: "API endpoint not found",
  });
});

// Central error handler
app.use((err, req, res, next) => {
  console.error("API Error:", err);

  if (res.headersSent) return next(err);

  const status =
    err.status && Number.isInteger(err.status)
      ? err.status
      : 500;

  res.status(status).json({
    error:
      status === 500
        ? "Something went wrong on our end."
        : err.message,
  });
});

// IMPORTANT: Export app for Vercel.
// Do not call app.listen() here.
module.exports = app;

// Start server locally or on Railway
if (require.main === module) {
  const PORT = process.env.PORT || 3000;

  app.listen(PORT, () => {
    console.log(`Filewise API is running on port ${PORT}`);
  });
}