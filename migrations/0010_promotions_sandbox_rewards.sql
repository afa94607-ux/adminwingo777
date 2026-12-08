-- Additive Sandbox Promotion Rewards audit & simulation table
-- Strictly non-withdrawable virtual credits; never modifies real player wallets or ledger_transactions.

CREATE TABLE IF NOT EXISTS sandbox_promotion_rewards (
  id serial PRIMARY KEY,
  campaign_id text NOT NULL,
  campaign_title text NOT NULL,
  referrer_username text NOT NULL,
  referred_username text NOT NULL,
  recipient_role text NOT NULL,
  recipient_username text NOT NULL,
  deposit_amount numeric(18, 2) NOT NULL,
  reward_amount numeric(18, 2) NOT NULL,
  is_first_deposit boolean NOT NULL DEFAULT true,
  is_sandbox boolean NOT NULL DEFAULT true,
  is_withdrawable boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'credited_virtual',
  idempotency_key text NOT NULL UNIQUE,
  admin_user_id integer REFERENCES users(id),
  admin_email text,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_sandbox_promo_unique_referral
  ON sandbox_promotion_rewards (campaign_id, referred_username, recipient_username);

CREATE INDEX IF NOT EXISTS idx_sandbox_promo_campaign_created
  ON sandbox_promotion_rewards (campaign_id, created_at DESC);
