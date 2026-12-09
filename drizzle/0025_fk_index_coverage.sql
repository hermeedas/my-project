-- KARIXO Migration 0025: remaining FK index coverage
-- Additive, idempotent.

CREATE INDEX IF NOT EXISTS idx_account_deletions_processed_by
  ON account_deletions (processed_by);

CREATE INDEX IF NOT EXISTS idx_reports_reviewed_by
  ON reports (reviewed_by);
