require("dotenv").config();
const { Client } = require("pg");

async function main() {
  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }
  });

  try {
    await client.connect();

    const result = await client.query(`
      SELECT column_name, data_type
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'staff'
      ORDER BY ordinal_position
    `);

    console.table(result.rows);
  } finally {
    await client.end();
  }
}

main().catch(err => console.error("Database check failed:", err.message));
