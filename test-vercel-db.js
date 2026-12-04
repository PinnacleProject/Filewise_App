require("dotenv").config({ path: ".env.vercel.production" });

const { Pool } = require("pg");

if (!process.env.DATABASE_URL) {
  console.error("FAILED: DATABASE_URL was not loaded from the file.");
  process.exit(1);
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

pool.query("SELECT current_user, current_database()")
  .then(result => {
    console.log("CONNECTED:", result.rows[0]);
  })
  .catch(error => {
    console.error("FAILED:", error.code, error.message);
  })
  .finally(() => pool.end());
