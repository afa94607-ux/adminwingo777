-- 0012_enterprise_crm_system.sql
-- Backward-compatible Enterprise CRM tables reusing existing users, wallets, deposits, withdrawals, support_tickets, audit_logs

ALTER TABLE support_tickets
  ADD COLUMN IF NOT EXISTS resolution_details TEXT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP NOT NULL DEFAULT NOW();

CREATE TABLE IF NOT EXISTS crm_customer_tags (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tag TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'custom', -- system | custom
  assigned_by_admin_id INTEGER REFERENCES users(id),
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, tag)
);

CREATE INDEX IF NOT EXISTS idx_crm_customer_tags_user ON crm_customer_tags(user_id);
CREATE INDEX IF NOT EXISTS idx_crm_customer_tags_tag ON crm_customer_tags(tag);

CREATE TABLE IF NOT EXISTS crm_customer_assignments (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE UNIQUE,
  assigned_staff_id INTEGER REFERENCES users(id),
  assigned_by_admin_id INTEGER REFERENCES users(id),
  notes TEXT,
  updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_crm_assignments_staff ON crm_customer_assignments(assigned_staff_id);

CREATE TABLE IF NOT EXISTS crm_customer_notes (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  staff_user_id INTEGER REFERENCES users(id),
  staff_name TEXT NOT NULL,
  ticket_id INTEGER REFERENCES support_tickets(id) ON DELETE SET NULL,
  category TEXT NOT NULL DEFAULT 'general', -- general | support | verification | payment_inquiry | account_protection
  content TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_crm_notes_user_created ON crm_customer_notes(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS crm_tasks (
  id SERIAL PRIMARY KEY,
  task_ref TEXT NOT NULL UNIQUE,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  ticket_id INTEGER REFERENCES support_tickets(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT,
  assigned_staff_id INTEGER REFERENCES users(id),
  created_by_admin_id INTEGER REFERENCES users(id),
  priority TEXT NOT NULL DEFAULT 'normal', -- low | normal | high | urgent
  status TEXT NOT NULL DEFAULT 'open', -- open | in_progress | completed | cancelled
  due_at TIMESTAMP,
  completion_notes TEXT,
  completed_at TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_crm_tasks_status_due ON crm_tasks(status, due_at);
CREATE INDEX IF NOT EXISTS idx_crm_tasks_assigned ON crm_tasks(assigned_staff_id);

CREATE TABLE IF NOT EXISTS crm_dashboard_preferences (
  id SERIAL PRIMARY KEY,
  admin_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE UNIQUE,
  prefs_json JSONB NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS crm_settings (
  id SERIAL PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  value_json JSONB NOT NULL,
  updated_by_user_id INTEGER REFERENCES users(id),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
