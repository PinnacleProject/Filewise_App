# Filewise

Practice workspace for M/s. R S N L & Associates, Chartered Accountants — client register,
Data Protection Act consent tracking, staff logins with role-based access (Partner / HR /
Staff), task assignment and reassignment, and optional Zoho Mail integration to
auto-detect consent confirmations.

This is a real, self-hosted application: Node/Express backend, PostgreSQL database, real
password-based logins over HTTPS. Each staff member signs in from their own computer with
their own email and password — nothing runs from browser storage.

## 1. Deploy (Render, recommended)

1. Push this folder to a new GitHub repository.
2. In the [Render dashboard](https://dashboard.render.com), choose **New > Blueprint**
   and point it at that repository. Render reads `render.yaml` in this folder and sets up
   a web service plus a free managed Postgres database together.
3. Render will ask you to fill in a few environment variables it left blank on purpose
   (it won't let secrets live in a file in your repo):
   - `JWT_SECRET` — any long random string. Generate one with `openssl rand -hex 32`,
     or just mash the keyboard for 40+ characters.
   - `BOOTSTRAP_ADMIN_NAME`, `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD` — the
     very first Partner login. Pick a real password (8+ characters) — you'll be asked to
     change it on first sign-in anyway.
   - Leave the `ZOHO_*` variables blank for now (see section 3).
4. Deploy. Render builds with `npm install` and starts with `npm start`. On its very
   first boot, the app creates its database tables and the one Partner account from the
   bootstrap variables above.
5. Open the app at the `.onrender.com` URL Render gives you, and sign in with the
   bootstrap email/password. You'll immediately be asked to set your own password.

### Railway, as an alternative

Railway doesn't read `render.yaml`. Instead:

1. Create a new Railway project from this repository.
2. Add a **PostgreSQL** database to the project (Railway provisions `DATABASE_URL`
   automatically as a reference variable — add it to the web service's variables as
   `${{ Postgres.DATABASE_URL }}`, or copy the connection string directly).
3. Add the same environment variables listed in `.env.example`: `DATABASE_URL`,
   `DATABASE_SSL=true`, `JWT_SECRET`, `BOOTSTRAP_ADMIN_NAME`, `BOOTSTRAP_ADMIN_EMAIL`,
   `BOOTSTRAP_ADMIN_PASSWORD`, `NODE_ENV=production`.
4. Deploy. Railway auto-detects Node, runs `npm install`, and starts with `npm start`
   (from the `start` script in `package.json`).

## 2. Day-to-day use

- **Partner** — full access: add/edit clients, manage the service catalog, create staff
  logins, assign and reassign tasks, manage the consent tracker, connect Zoho Mail.
- **HR** — creates staff logins, manages the service catalog, assigns and reassigns
  tasks. Cannot add clients or touch the consent tracker (Partner-only, since consent
  status is compliance-sensitive).
- **Staff** — sees only the clients they're the relationship manager for and the tasks
  assigned to them; can update their own task status and add progress notes.

Creating a staff login (Staff & logins > Create login) generates a temporary password
shown once on screen — hand it to that person through a separate channel (chat, in
person), not email in plain text. They'll be forced to set their own password the first
time they sign in.

If someone leaves or is out and their tasks need to move, use **Reassign** on any task
(from the Tasks list, a task's detail drawer, or that person's entry in Staff & logins).
The handoff — who it moved from, to whom, and why — is logged in the task's own history.

**Billing** (Partner/HR only) tracks whether a GST invoice has been raised for each
completed task. The date a task is first marked Completed is recorded automatically. From
the Billing page, or a completed task's own detail drawer, a Partner or HR user can mark it
**Invoiced** (with an optional invoice number, date, and amount) or revert it back to **Not
billed**. The **Export unbilled** button on the Billing page downloads a CSV of every
completed-but-not-yet-invoiced task — client name, PAN, GSTIN, task, assignee, and
completion date — ready to bring into a separate GST invoice/billing tool by hand. This is
a plain file export rather than a live API sync: if your GST software exposes an API you'd
rather connect directly (the way Zoho Mail is connected above), that's a natural next step
to build once you know the tool and what its import/API format expects.

A Partner or HR user can deactivate a staff account from their profile drawer (Staff &
logins > click their row). A deactivated account is signed out immediately and can't sign
back in until reactivated.

## 3. Connecting Zoho Mail (optional, do this whenever you're ready)

This lets Filewise watch your firm's Zoho Mail inbox and automatically mark a client's
consent as **Received** when they reply from their registered email address — instead of
logging it by hand.

1. In the [Zoho API Console](https://api-console.zoho.com) (use
   `https://api-console.zoho.in` instead if your Zoho account is on India's data centre),
   create a **Server-based Application**.
2. Set its redirect URI to `https://<your-app-domain>/api/zoho/callback` — the exact
   domain Render/Railway gave your deployment.
3. Copy the generated **Client ID** and **Client Secret**.
4. In your hosting dashboard, set:
   - `ZOHO_CLIENT_ID`
   - `ZOHO_CLIENT_SECRET`
   - `ZOHO_REDIRECT_URI` — must exactly match what you set in step 2
   - If your Zoho account is on the India data centre, also set
     `ZOHO_ACCOUNTS_BASE_URL=https://accounts.zoho.in` and
     `ZOHO_API_DOMAIN=https://mail.zoho.in`
5. Redeploy so the new environment variables take effect.
6. Sign in as a Partner, go to **Integrations**, and click **Connect Zoho Mail**. You'll
   be sent to Zoho to approve access, then back into Filewise.
7. From then on, Filewise checks the inbox roughly every 10 minutes automatically. Use
   **Sync now** on the Integrations page to check immediately.

**A note on this integration's code** (`src/services/zohoMail.js`): it implements Zoho's
documented OAuth2 flow and Mail API (list accounts, list inbox messages) as they're
documented, but it was written without a live Zoho account to test against — Zoho
credentials weren't available while building this. The OAuth2 mechanics are standard and
should work as-is; if a specific field or endpoint shape has changed on Zoho's side,
you'll see the error surfaced right on the Integrations page (Filewise records the last
error there) and in server logs, and it should point at what to fix in that one file.
Double-check against [Zoho's Mail API docs](https://www.zoho.com/mail/help/api/) if you
hit an error you can't place.

## 4. Local development

```bash
npm install
cp .env.example .env        # fill in DATABASE_URL and JWT_SECRET at minimum
npm run dev                 # restarts on file changes
```

You'll need a local Postgres database; point `DATABASE_URL` at it and set
`DATABASE_SSL=false`. The app creates its tables automatically on first boot.

Useful scripts:

- `npm run create-admin -- "Full Name" "email@example.com" "Password123"` — create (or
  reset) a Partner login by hand, e.g. if you're locked out.
- `npm run migrate` — re-applies `db/schema.sql` directly (the server already does this
  automatically on first boot; this is only for manual/CI use).

## 5. What's in here

- `src/server.js` — Express app entry point.
- `src/routes/` — REST endpoints: `auth`, `staff`, `services`, `clients`, `tasks`,
  `zoho`, plus `state` (a single aggregate `GET /api/state` the frontend uses to hydrate
  the whole UI in one call — every write still goes through its own dedicated,
  authenticated, role-checked endpoint above).
- `src/auth/` — password hashing (bcrypt) and session handling (JWT in an httpOnly
  cookie).
- `src/services/zohoMail.js`, `src/jobs/zohoPoller.js` — the Zoho Mail integration and
  its background polling job.
- `db/schema.sql` — the full database schema, including a starter service catalog
  (ITR, GST, TDS, statutory audit, and so on) seeded on first boot — edit or remove any
  of it afterwards from the Services page.
- `public/index.html` — the entire frontend: one self-contained page (no build step)
  that calls the API above.

## 6. Data protection note

This app is a practice tool, not legal advice. The Data Protection Act consent letters
your firm sends to clients, and the tracking workflow here, should be reviewed against
current DPDP Act/Rules guidance (and, where relevant, your own compliance advisor) —
this app only tracks status; it doesn't generate or validate the legal content of the
letters themselves.
