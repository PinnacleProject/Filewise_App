// Manual escape hatch for creating (or resetting) a Partner account, run with:
//   npm run create-admin -- "Full Name" "email@example.com" "TempPassword123"
// Useful if you didn't set BOOTSTRAP_ADMIN_* env vars before first boot, or you're
// locked out and need a new Partner login. If the email already exists, this resets
// its password and role instead of failing, so it also works as a "break glass" tool.
require("dotenv").config();
const db = require("../src/db");
const { hashPassword } = require("../src/auth/password");

async function main() {
  const [name, email, password] = process.argv.slice(2);
  if (!name || !email || !password) {
    console.error('Usage: npm run create-admin -- "Full Name" "email@example.com" "Password123"');
    process.exit(1);
  }
  if (password.length < 8) {
    console.error("Password must be at least 8 characters.");
    process.exit(1);
  }
  await db.ensureSchema();
  const hash = await hashPassword(password);
  const existing = await db.query("SELECT id FROM staff WHERE lower(email) = $1", [email.toLowerCase()]);
  if (existing.rows.length) {
    await db.query(
      "UPDATE staff SET name=$1, password_hash=$2, role='partner', status='active', must_change_password=true WHERE id=$3",
      [name, hash, existing.rows[0].id]
    );
    console.log(`Updated existing account and reset it to an active Partner: ${email}`);
  } else {
    await db.query(
      `INSERT INTO staff (name, email, password_hash, role, must_change_password) VALUES ($1,$2,$3,'partner',true)`,
      [name, email.toLowerCase(), hash]
    );
    console.log(`Created Partner account: ${email}`);
  }
  await db.pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
