-- Filewise schema — run once against a fresh database (the app also runs this
-- automatically on boot if the `staff` table doesn't exist yet; see src/db.js).

CREATE EXTENSION IF NOT EXISTS pgcrypto; -- for gen_random_uuid()

CREATE TABLE IF NOT EXISTS staff (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name                  TEXT NOT NULL,
  email                 TEXT UNIQUE NOT NULL,
  password_hash         TEXT NOT NULL,
  role                  TEXT NOT NULL CHECK (role IN ('partner','hr','staff')),
  status                TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  must_change_password  BOOLEAN NOT NULL DEFAULT true,
  joined_at             DATE NOT NULL DEFAULT CURRENT_DATE,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS services (
  label       TEXT PRIMARY KEY,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS clients (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name                    TEXT NOT NULL,
  constitution            TEXT,
  pan                     TEXT,
  gstin                   TEXT,
  email                   TEXT,
  phone                   TEXT,
  relationship_manager_id UUID REFERENCES staff(id) ON DELETE SET NULL,
  notes                   TEXT DEFAULT '',
  consent_status          TEXT NOT NULL DEFAULT 'draft'
                            CHECK (consent_status IN ('draft','sent','awaiting','received','needs_renewal','not_applicable')),
  consent_date_sent       DATE,
  consent_date_received   DATE,
  consent_method          TEXT,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS client_services (
  client_id      UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  service_label  TEXT NOT NULL,
  PRIMARY KEY (client_id, service_label)
);

CREATE TABLE IF NOT EXISTS tasks (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title           TEXT NOT NULL,
  client_id       UUID REFERENCES clients(id) ON DELETE SET NULL,
  assigned_to     UUID REFERENCES staff(id) ON DELETE SET NULL,
  assigned_by     UUID REFERENCES staff(id) ON DELETE SET NULL,
  priority        TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low','medium','high')),
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','in_progress','blocked','completed')),
  due_date        DATE,
  completed_at    DATE, -- stamped automatically the first time status becomes 'completed'
  billing_status  TEXT NOT NULL DEFAULT 'not_billed' CHECK (billing_status IN ('not_billed','invoiced')),
  invoice_number  TEXT,
  invoice_date    DATE,
  invoice_amount  NUMERIC(12,2),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Idempotent — lets `npm run migrate` add the billing columns to a database that was
-- created before this feature existed, without touching anything else.
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS completed_at DATE;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS billing_status TEXT NOT NULL DEFAULT 'not_billed';
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS invoice_number TEXT;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS invoice_date DATE;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS invoice_amount NUMERIC(12,2);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tasks_billing_status_check') THEN
    ALTER TABLE tasks ADD CONSTRAINT tasks_billing_status_check CHECK (billing_status IN ('not_billed','invoiced'));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS task_notes (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id     UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  author_id   UUID REFERENCES staff(id) ON DELETE SET NULL,
  author_name TEXT NOT NULL, -- denormalized snapshot so history reads correctly even if staff is later removed
  body        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Single-row table holding this firm's Zoho Mail OAuth connection.
CREATE TABLE IF NOT EXISTS zoho_connection (
  id                 INT PRIMARY KEY DEFAULT 1,
  connected          BOOLEAN NOT NULL DEFAULT false,
  account_email      TEXT,
  zoho_account_id    TEXT,
  access_token       TEXT,
  refresh_token      TEXT,
  token_expires_at   TIMESTAMPTZ,
  last_synced_at     TIMESTAMPTZ,
  last_error         TEXT,
  CHECK (id = 1)
);
INSERT INTO zoho_connection (id, connected) VALUES (1, false) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS consent_confirmations (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id     UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  source        TEXT NOT NULL CHECK (source IN ('manual','zoho')),
  detected_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  from_email    TEXT,
  subject       TEXT,
  raw_snippet   TEXT
);

CREATE INDEX IF NOT EXISTS idx_tasks_assigned_to ON tasks(assigned_to);
CREATE INDEX IF NOT EXISTS idx_tasks_client_id ON tasks(client_id);
CREATE INDEX IF NOT EXISTS idx_clients_email ON clients(email);
CREATE INDEX IF NOT EXISTS idx_task_notes_task_id ON task_notes(task_id);

-- Starter service catalog matching what the firm asked for. Purely configuration (not
-- client data), so it's safe to seed on every fresh database — edit or delete any of
-- these from the Services page afterwards, same as anything added later.
INSERT INTO services (label) VALUES
  ('ITR'), ('GST'), ('TDS'), ('PF'), ('ESI'), ('PT'),
  ('Tax Certifications'), ('Book-keeping & Billing'), ('E-Invoicing'), ('Incorporation Services'),
  ('Financial Statements'), ('Statutory Audit'), ('Internal Audit'), ('Concurrent Audit'),
  ('Other Services')
ON CONFLICT (label) DO NOTHING;
