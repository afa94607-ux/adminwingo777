-- Additive migration for real Email SMTP & SMS OTP verification tracking
CREATE TABLE IF NOT EXISTS otp_verifications (
  id SERIAL PRIMARY KEY,
  channel TEXT NOT NULL, -- email | sms
  destination TEXT NOT NULL,
  purpose TEXT NOT NULL DEFAULT 'register',
  code_hash TEXT,
  provider TEXT NOT NULL,
  provider_ref TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  verified_at TIMESTAMP,
  verification_token_hash TEXT,
  used_at TIMESTAMP,
  ip_address TEXT,
  expires_at TIMESTAMP NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS otp_verifications_dest_idx ON otp_verifications (channel, destination, created_at DESC);

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS verification_channel TEXT,
  ADD COLUMN IF NOT EXISTS verified_at TIMESTAMP;
