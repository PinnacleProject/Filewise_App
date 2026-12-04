require("dotenv").config();
const { Client } = require("pg");

async function main() {
  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }
  });

  try {
    await client.connect();
    const result = await client.query(
      "SELECT id, name, email, role, status, must_change_password FROM public.staff ORDER BY email"
    );
    console.table(result.rows);
  } finally {
    await client.end();
  }
}

main().catch(err => console.error(err.message));
