-- Additive Result Management lifecycle & audit schema
-- Safe, non-destructive, preserves all existing rounds, bets, and balances.

ALTER TABLE game_rounds
  ADD COLUMN IF NOT EXISTS result_source text NOT NULL DEFAULT 'csprng_auto',
  ADD COLUMN IF NOT EXISTS publication_status text NOT NULL DEFAULT 'published',
  ADD COLUMN IF NOT EXISTS verified_by_user_id integer REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS verified_at timestamp,
  ADD COLUMN IF NOT EXISTS published_by_user_id integer REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS published_at timestamp,
  ADD COLUMN IF NOT EXISTS processing_error text;

UPDATE game_rounds
SET publication_status = 'scheduled'
WHERE status IN ('open', 'closed') AND publication_status = 'published';

CREATE TABLE IF NOT EXISTS result_audit_logs (
  id serial PRIMARY KEY,
  round_id integer NOT NULL REFERENCES game_rounds(id) ON DELETE CASCADE,
  period_id text NOT NULL,
  mode text NOT NULL,
  action text NOT NULL,
  previous_number integer,
  new_number integer,
  result_source text,
  reason text,
  evidence text,
  admin_user_id integer REFERENCES users(id),
  admin_email text,
  ip_address text,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_result_audit_logs_round_created
  ON result_audit_logs (round_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_result_audit_logs_mode_created
  ON result_audit_logs (mode, created_at DESC);
