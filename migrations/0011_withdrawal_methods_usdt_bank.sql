-- 0011_withdrawal_methods_usdt_bank.sql
-- Backward-compatible upgrade for independent USDT (TRC20) and Bank Transfer withdrawals

CREATE TABLE IF NOT EXISTS player_usdt_wallets (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE UNIQUE,
  cryptocurrency TEXT NOT NULL DEFAULT 'USDT',
  network TEXT NOT NULL DEFAULT 'TRON (TRC20)',
  wallet_address_encrypted TEXT NOT NULL,
  wallet_address_masked TEXT NOT NULL,
  verification_status TEXT NOT NULL DEFAULT 'verified',
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_player_usdt_wallets_user ON player_usdt_wallets(user_id);

ALTER TABLE bank_accounts
  ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'USD',
  ADD COLUMN IF NOT EXISTS additional_info TEXT;

ALTER TABLE withdrawal_requests
  ALTER COLUMN bank_account_id DROP NOT NULL;

ALTER TABLE withdrawal_requests
  ADD COLUMN IF NOT EXISTS method TEXT NOT NULL DEFAULT 'bank_transfer',
  ADD COLUMN IF NOT EXISTS usdt_wallet_id INTEGER REFERENCES player_usdt_wallets(id),
  ADD COLUMN IF NOT EXISTS destination_masked TEXT,
  ADD COLUMN IF NOT EXISTS destination_snapshot_encrypted TEXT,
  ADD COLUMN IF NOT EXISTS fee_amount NUMERIC(18, 2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS net_amount NUMERIC(18, 2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'USD',
  ADD COLUMN IF NOT EXISTS verification_status TEXT NOT NULL DEFAULT 'verified',
  ADD COLUMN IF NOT EXISTS is_sandbox BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT,
  ADD COLUMN IF NOT EXISTS settlement_evidence_json JSONB,
  ADD COLUMN IF NOT EXISTS processed_at TIMESTAMP,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_withdrawal_requests_method_status
  ON withdrawal_requests(method, status, created_at DESC);
