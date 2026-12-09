-- KARIXO Migration 0023: Reports + Account Deletion
-- Safe, non-destructive, additive-only migration.
--
-- 1. Creates report_status enum
-- 2. Creates reports table (user safety)
-- 3. Creates account_deletion_status enum
-- 4. Creates account_deletions table

-- ── 1. Report Status Enum ──────────────────────────────────────────────────
DO $$ BEGIN
  CREATE TYPE report_status AS ENUM ('pending', 'under_review', 'resolved', 'dismissed');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

-- ── 2. Reports Table ───────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  entity_type VARCHAR(50) NOT NULL,
  entity_id TEXT NOT NULL,
  reported_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  category VARCHAR(50) NOT NULL,
  description TEXT,
  evidence JSONB NOT NULL DEFAULT '[]',
  status report_status NOT NULL DEFAULT 'pending',
  reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  review_note TEXT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_reports_reporter_id ON reports(reporter_id);
CREATE INDEX IF NOT EXISTS idx_reports_entity ON reports(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_reports_reported_user_id ON reports(reported_user_id);
CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status);

-- Prevent duplicate reports: one report per user per entity
CREATE UNIQUE INDEX IF NOT EXISTS idx_reports_unique_per_user_entity
  ON reports(reporter_id, entity_type, entity_id);

-- ── 3. Account Deletion Status Enum ────────────────────────────────────────
DO $$ BEGIN
  CREATE TYPE account_deletion_status AS ENUM ('requested', 'processing', 'completed', 'cancelled');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

-- ── 4. Account Deletions Table ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS account_deletions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT,
  status account_deletion_status NOT NULL DEFAULT 'requested',
  processed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_account_deletions_user_id ON account_deletions(user_id);
CREATE INDEX IF NOT EXISTS idx_account_deletions_status ON account_deletions(status);
