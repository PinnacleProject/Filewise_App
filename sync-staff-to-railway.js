require("dotenv").config();
const { Client } = require("pg");
const readline = require("readline");

async function main() {
  if (!process.env.DATABASE_URL || !process.env.LOCAL_DB_PASSWORD) {
    throw new Error("Railway DATABASE_URL or local database password is missing.");
  }

  const local = new Client({
    host: "localhost",
    port: 5432,
    user: "postgres",
    database: "filewise",
    password: process.env.LOCAL_DB_PASSWORD,
    ssl: false
  });

  const railway = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }
  });

  try {
    await local.connect();
    await railway.connect();

    const { rows } = await local.query(`
      SELECT id, name, email, password_hash, role, status,
             must_change_password, joined_at, created_at
      FROM public.staff
      ORDER BY email
    `);

    console.log(`Found ${rows.length} local staff accounts.`);
    console.log("Accounts to sync:");
    for (const staff of rows) console.log(`- ${staff.email}`);

    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout
    });

    const answer = await new Promise(resolve =>
      rl.question(
        "Type SYNC to update matching password hashes and add missing accounts: ",
        resolve
      )
    );
    rl.close();

    if (answer !== "SYNC") {
      console.log("Cancelled. No changes made.");
      return;
    }

    await railway.query("BEGIN");
    try {
      for (const s of rows) {
        const existing = await railway.query(
          "SELECT id FROM public.staff WHERE lower(email) = lower($1) FOR UPDATE",
          [s.email]
        );

        if (existing.rowCount) {
          await railway.query(`
            UPDATE public.staff
            SET password_hash = $1,
                must_change_password = $2
            WHERE id = $3
          `, [s.password_hash, s.must_change_password, existing.rows[0].id]);

          console.log(`Updated password hash: ${s.email} (Railway ID preserved)`);
        } else {
          await railway.query(`
            INSERT INTO public.staff
              (id, name, email, password_hash, role, status,
               must_change_password, joined_at, created_at)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
          `, [
            s.id, s.name, s.email, s.password_hash, s.role, s.status,
            s.must_change_password, s.joined_at, s.created_at
          ]);

          console.log(`Added staff account: ${s.email}`);
        }
      }

      await railway.query("COMMIT");
      console.log("Staff synchronization completed.");
    } catch (err) {
      await railway.query("ROLLBACK");
      throw err;
    }
  } finally {
    await Promise.allSettled([local.end(), railway.end()]);
  }
}

main().catch(err => {
  console.error("Staff sync failed:", err.message);
  process.exitCode = 1;
});
