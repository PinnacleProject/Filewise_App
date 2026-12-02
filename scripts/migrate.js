// Applies db/schema.sql directly. The server also does this automatically on first boot
// (see ensureSchema() in src/db.js), so you won't usually need to run this by hand — it's
// here for CI/deploy hooks that want an explicit migration step, or to re-apply the schema
// after manually dropping a table. Safe to run repeatedly: every statement is
// CREATE TABLE/INDEX IF NOT EXISTS.
require("dotenv").config();
const fs = require("fs");
const path = require("path");
const db = require("../src/db");

async function main() {
  const sql = fs.readFileSync(path.join(__dirname, "..", "db", "schema.sql"), "utf8");
  await db.query(sql);
  console.log("Schema applied.");
  await db.pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
