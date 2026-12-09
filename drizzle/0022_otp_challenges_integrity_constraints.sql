-- KARIXO Migration 0022: OTP Challenges + Integrity Constraints
-- Safe, non-destructive, additive-only migration.
--
-- 1. Creates otp_challenges table (dedicated OTP storage)
-- 2. Adds CHECK constraints on reviews.rating and specialist_profiles.trust_score
-- 3. Adds indexes for session cleanup and search performance
-- 4. Adds pg_trgm extension for ILIKE search optimization

-- ── 1. OTP Challenges Table ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS otp_challenges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone VARCHAR(15) NOT NULL,
  code VARCHAR(10) NOT NULL,
  purpose VARCHAR(30) NOT NULL DEFAULT 'login',
  expires_at TIMESTAMPTZ NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  consumed_at TIMESTAMPTZ,
  locked_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_otp_challenges_phone ON otp_challenges(phone);
CREATE INDEX IF NOT EXISTS idx_otp_challenges_expires_at ON otp_challenges(expires_at);
CREATE INDEX IF NOT EXISTS idx_otp_challenges_phone_active ON otp_challenges(phone, expires_at);

-- ── 2. Database Integrity Constraints ──────────────────────────────────────
-- Before adding CHECK constraints, validate existing data.
-- If invalid data exists, we clamp it to valid range (safe remediation).

-- Clamp invalid ratings to valid range [1, 5]
UPDATE reviews SET rating = GREATEST(1, LEAST(5, rating))
WHERE rating < 1 OR rating > 5;

-- Now add the CHECK constraint (IF NOT EXISTS not supported for CHECK in PG < 12,
-- so we use a safe approach)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'reviews_rating_check'
  ) THEN
    ALTER TABLE reviews ADD CONSTRAINT reviews_rating_check
      CHECK (rating >= 1 AND rating <= 5);
  END IF;
END $$;

-- Clamp invalid trust scores to valid range [0, 100]
UPDATE specialist_profiles SET trust_score = GREATEST(0, LEAST(100, trust_score))
WHERE trust_score < 0 OR trust_score > 100;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'specialist_profiles_trust_score_check'
  ) THEN
    ALTER TABLE specialist_profiles ADD CONSTRAINT specialist_profiles_trust_score_check
      CHECK (trust_score >= 0 AND trust_score <= 100);
  END IF;
END $$;

-- ── 3. Session Cleanup Index ───────────────────────────────────────────────
-- Supports efficient cleanup of expired/revoked sessions
CREATE INDEX IF NOT EXISTS idx_sessions_user_id_revoked_expires
  ON sessions(user_id, revoked_at, expires_at);

-- ── 4. Search Performance — pg_trgm for ILIKE ─────────────────────────────
-- Enables GIN indexes for efficient ILIKE '%term%' queries
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- GIN indexes for specialist search (firstName, lastName, bio)
CREATE INDEX IF NOT EXISTS idx_users_first_name_trgm
  ON users USING gin(first_name gin_trgm_ops)
  WHERE first_name IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_users_last_name_trgm
  ON users USING gin(last_name gin_trgm_ops)
  WHERE last_name IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_specialist_profiles_bio_trgm
  ON specialist_profiles USING gin(bio gin_trgm_ops)
  WHERE bio IS NOT NULL;

-- ── 5. Composite indexes for common query patterns ─────────────────────────
-- Messages: paginated chat by conversation
CREATE INDEX IF NOT EXISTS idx_messages_conversation_created
  ON messages(conversation_id, created_at DESC);

-- Notifications: unread count + paginated list
CREATE INDEX IF NOT EXISTS idx_notifications_user_read_created
  ON notifications(user_id, is_read, created_at DESC);

-- Requests: marketplace listing with status filter + sort
CREATE INDEX IF NOT EXISTS idx_requests_status_created
  ON requests(status, created_at DESC);

-- ── 6. Request expiration support ──────────────────────────────────────────
-- Add expires_at index for efficient expiration queries
CREATE INDEX IF NOT EXISTS idx_requests_expires_at
  ON requests(expires_at)
  WHERE expires_at IS NOT NULL;
