const { Pool } = require("pg");
const fs = require("fs");
const path = require("path");




if (!process.env.DATABASE_URL) {
  console.error("FATAL: DATABASE_URL is not set. See .env.example.");
  process.exit(1);
}

// Render/Railway managed Postgres both sit behind a proxy that presents a
// certificate not in Node's default trust store — rejectUnauthorized:false
// is the standard, documented workaround both platforms recommend.
const useSsl = process.env.DATABASE_SSL !== "false";

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: useSsl ? { rejectUnauthorized: false } : false,
});

pool.on("error", (err) => {
  // A backend connection died in the pool's idle queue — log, don't crash the process.
  console.error("Unexpected error on idle Postgres client", err);
});

async function query(text, params) {
  return pool.query(text, params);
}

async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/** Runs db/schema.sql if the `staff` table doesn't exist yet. Safe to call on every boot —
 *  the schema itself is all CREATE TABLE IF NOT EXISTS, this just skips the read+exec when unneeded. */
async function ensureSchema() {
  const check = await pool.query(
    "SELECT to_regclass('public.staff') AS exists"
  );
  if (check.rows[0].exists) return false;
  const schemaPath = path.join(__dirname, "..", "db", "schema.sql");
  const sql = fs.readFileSync(schemaPath, "utf8");
  await pool.query(sql);
  console.log("Applied database schema (first boot).");
  return true;
}

module.exports = { pool, query, withTransaction, ensureSchema };
