-- Persistent database storage for uploaded QR codes and deposit payment proofs (survives Railway redeploys)
CREATE TABLE IF NOT EXISTS uploaded_files (
  id SERIAL PRIMARY KEY,
  filename TEXT NOT NULL UNIQUE,
  purpose TEXT NOT NULL, -- qr_image | deposit_proof
  mime_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  data_base64 TEXT NOT NULL,
  created_by_user_id INTEGER REFERENCES users(id),
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

ALTER TABLE deposit_requests
  ADD COLUMN IF NOT EXISTS proof_image_path TEXT;
