CREATE SEQUENCE IF NOT EXISTS master1_customer_seq START WITH 1001;

ALTER TABLE master_customers
  ADD COLUMN IF NOT EXISTS original_master_code text,
  ADD COLUMN IF NOT EXISTS immediate_inviter_id integer REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS immediate_inviter_code text,
  ADD COLUMN IF NOT EXISTS customer_referral_code text,
  ADD COLUMN IF NOT EXISTS combined_invite_code text,
  ADD COLUMN IF NOT EXISTS referral_level integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS referral_source text NOT NULL DEFAULT 'direct',
  ADD COLUMN IF NOT EXISTS attribution_status text NOT NULL DEFAULT 'active';

CREATE INDEX IF NOT EXISTS idx_master_customers_master_level
  ON master_customers(master_id, referral_level);

CREATE INDEX IF NOT EXISTS idx_master_customers_immediate_inviter
  ON master_customers(immediate_inviter_id);

-- Backfill existing Master customers safely without altering existing attribution
UPDATE master_customers mc
SET
  original_master_code = COALESCE(mc.original_master_code, ma.invite_code),
  customer_referral_code = COALESCE(mc.customer_referral_code, u.invite_code),
  combined_invite_code = COALESCE(
    mc.combined_invite_code,
    CASE
      WHEN UPPER(ma.invite_code) = 'M1B9S7ZF' THEN ma.invite_code || '-' || u.invite_code
      ELSE u.invite_code
    END
  )
FROM master_accounts ma, users u
WHERE mc.master_id = ma.id
  AND mc.player_id = u.id
  AND (
    mc.original_master_code IS NULL
    OR mc.customer_referral_code IS NULL
    OR mc.combined_invite_code IS NULL
  );
