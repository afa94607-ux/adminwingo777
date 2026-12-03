-- Additive migration for WinGo777 Master 1 Portal & Attribution System
CREATE TABLE IF NOT EXISTS master_accounts (
  id SERIAL PRIMARY KEY,
  username TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  invite_code TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active', -- active | disabled | suspended
  created_by_admin_id INTEGER REFERENCES users(id),
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
  last_login_at TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS master_accounts_username_lower_uidx
  ON master_accounts (LOWER(username));

CREATE UNIQUE INDEX IF NOT EXISTS master_accounts_invite_code_lower_uidx
  ON master_accounts (LOWER(invite_code));

CREATE TABLE IF NOT EXISTS master_sessions (
  id SERIAL PRIMARY KEY,
  master_id INTEGER NOT NULL REFERENCES master_accounts(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  ip_address TEXT,
  user_agent TEXT,
  expires_at TIMESTAMP NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS master_sessions_master_idx
  ON master_sessions (master_id);

CREATE TABLE IF NOT EXISTS master_customers (
  id SERIAL PRIMARY KEY,
  master_id INTEGER NOT NULL REFERENCES master_accounts(id),
  player_id INTEGER NOT NULL UNIQUE REFERENCES users(id),
  invite_code_used TEXT NOT NULL,
  attributed_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS master_customers_master_idx
  ON master_customers (master_id, attributed_at DESC);

CREATE TABLE IF NOT EXISTS master_audit_logs (
  id SERIAL PRIMARY KEY,
  admin_id INTEGER REFERENCES users(id),
  master_id INTEGER REFERENCES master_accounts(id),
  action TEXT NOT NULL,
  details_json JSONB,
  ip_address TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS master_audit_logs_created_idx
  ON master_audit_logs (created_at DESC);
