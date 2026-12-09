-- KARIXO Migration 0024: Production hardening
-- Additive, idempotent.
--
-- 1. HMAC digest column on otp_challenges (plaintext codes are retired)
-- 2. users.deleted_at / users.suspended_at
-- 3. stored_files catalog for private KYC objects
-- 4. rate_limit_buckets for the durable limiter

-- ── 1. OTP HMAC ────────────────────────────────────────────────────────────
ALTER TABLE otp_challenges ADD COLUMN IF NOT EXISTS code_hash varchar(64);

-- Any leftover plaintext challenge is immediately unusable.
UPDATE otp_challenges
SET consumed_at = COALESCE(consumed_at, now())
WHERE code_hash IS NULL AND consumed_at IS NULL;

-- Rows created before this migration have no digest. Give them a sentinel
-- so the NOT NULL constraint can be applied; they are already consumed.
UPDATE otp_challenges
SET code_hash = 'invalidated'
WHERE code_hash IS NULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'otp_challenges'
      AND column_name = 'code_hash'
      AND is_nullable = 'YES'
  ) THEN
    ALTER TABLE otp_challenges ALTER COLUMN code_hash SET NOT NULL;
  END IF;
END $$;

ALTER TABLE otp_challenges ALTER COLUMN code DROP NOT NULL;

-- ── 2. Account lifecycle ───────────────────────────────────────────────────
ALTER TABLE users ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS suspended_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_users_deleted_at ON users (deleted_at);
CREATE INDEX IF NOT EXISTS idx_users_suspended_at ON users (suspended_at);

-- ── 3. Stored files ────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS stored_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bucket varchar(40) NOT NULL,
  object_key text NOT NULL,
  folder varchar(40) NOT NULL,
  content_type varchar(100) NOT NULL,
  byte_size integer NOT NULL,
  visibility varchar(20) NOT NULL DEFAULT 'private',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_stored_files_object_key_unique ON stored_files (object_key);
CREATE INDEX IF NOT EXISTS idx_stored_files_owner_user_id ON stored_files (owner_user_id);
CREATE INDEX IF NOT EXISTS idx_stored_files_folder ON stored_files (folder);

-- ── 4. Durable rate-limit counters ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS rate_limit_buckets (
  bucket_key text PRIMARY KEY,
  window_start timestamptz NOT NULL,
  hit_count integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
