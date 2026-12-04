-- Additive noncash DEMO Next Result Setup table
-- Strictly isolated from real-money game_rounds, bets, wallets, and ledger_transactions.

CREATE TABLE IF NOT EXISTS demo_next_results (
  id serial PRIMARY KEY,
  mode text NOT NULL,
  period_id text NOT NULL,
  test_number integer NOT NULL,
  colors_json jsonb NOT NULL,
  size text NOT NULL,
  status text NOT NULL DEFAULT 'scheduled',
  is_demo boolean NOT NULL DEFAULT true,
  starts_at timestamp NOT NULL,
  closes_at timestamp NOT NULL,
  ends_at timestamp NOT NULL,
  configured_by_admin_id integer REFERENCES users(id),
  configured_by_email text,
  published_at timestamp,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_demo_next_results_active_uidx
  ON demo_next_results (mode, period_id)
  WHERE status IN ('scheduled', 'completed');

CREATE INDEX IF NOT EXISTS idx_demo_next_results_mode_ends
  ON demo_next_results (mode, ends_at DESC);
