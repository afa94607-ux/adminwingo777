-- Additive performance indexes for Master 1 read-only reporting
-- Safe, non-destructive, preserves all existing rows and schemas.

CREATE INDEX IF NOT EXISTS idx_master_customers_master_attributed
  ON master_customers (master_id, attributed_at DESC);

CREATE INDEX IF NOT EXISTS idx_deposit_requests_user_status_completed
  ON deposit_requests (user_id, status, completed_at DESC);

CREATE INDEX IF NOT EXISTS idx_withdrawal_requests_user_status_created
  ON withdrawal_requests (user_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_bets_user_created_status
  ON bets (user_id, created_at DESC, status);

CREATE INDEX IF NOT EXISTS idx_bets_period_mode
  ON bets (period_id, mode);

CREATE INDEX IF NOT EXISTS idx_game_rounds_status_mode_ends
  ON game_rounds (status, mode, ends_at DESC);
