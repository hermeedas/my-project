-- ─── VERIFICATION_DOCUMENTS.DOCUMENT_TYPE CHECK — CONDITIONAL VALIDATION ────
-- Migration 0032 (specialist_capability_config) added the
-- verification_documents_document_type_check constraint as NOT VALID so
-- existing rows could not fail a deploy. The constraint is already enforced
-- for every new INSERT/UPDATE (NOT VALID only skips the one-time full-table
-- scan), so no junk rows can be CREATED today. What NOT VALID still leaves
-- on the table is any junk rows that existed BEFORE 0032 was applied.
--
-- This migration validates the constraint IFF the audit query returns zero
-- invalid rows. Three outcomes:
--
--   1. ZERO invalid rows (clean data, e.g. a fresh environment or a database
--      where every pre-0032 row already used an allowed type):
--      → ALTER TABLE … VALIDATE CONSTRAINT runs, the constraint becomes
--        enforced for the historical rows, the migration is recorded as
--        applied. Subsequent deploys on this database see the constraint as
--        already-validated (convalidated = true) and skip the work.
--
--   2. ANY invalid rows (legacy bad data in a hand-migrated production DB):
--      → the migration does NOT validate, the constraint stays NOT VALID.
--      → the operator gets a single, clear NOTICE naming the bad types and
--        the exact remediation recipe. They can fix the rows, then re-run
--        this migration (the DO block is idempotent — it re-counts and
--        re-validates on every run).
--
--   3. Constraint is already validated (idempotent re-run after a successful
--      validation, or a database where the constraint never went through
--      NOT VALID because 0032 was applied in the same transaction as
--      initial provisioning):
--      → no-op. The migration is recorded as applied.
--
-- This DO block is the safe equivalent of the audit's "ALTER TABLE …
-- VALIDATE CONSTRAINT" recommendation: it can never fail a deploy because
-- of bad historical data, and it can never silently leave bad rows behind.
-- Operators with bad data get an actionable error message and a
-- well-defined path forward, and the migration ledger records what happened.
--
-- The bootstrap detection in scripts/migrate.mjs uses the constraint's
-- convalidated flag as the marker for 0033 — see the markers map.

DO $$
DECLARE
  bad_count bigint;
  bad_types text;
  already_validated boolean;
BEGIN
  -- 0. If the constraint is already validated, this is a no-op. The marker
  --    bootstrap uses convalidated=true to detect a previously-applied 0033.
  SELECT convalidated INTO already_validated
    FROM pg_constraint
   WHERE conrelid = 'verification_documents'::regclass
     AND conname = 'verification_documents_document_type_check';

  IF already_validated THEN
    RAISE NOTICE 'verification_documents_document_type_check is already validated; 0033 is a no-op';
    RETURN;
  END IF;

  -- 1. Audit: count rows that would fail the constraint. The list mirrors
  --    DOCUMENT_TYPES in src/db/service-requirements.ts. A list-mismatch is
  --    a code bug caught by service-workflow.test.ts check 7c; this DO block
  --    reads the four canonical values to keep the migration self-contained.
  SELECT count(*),
         string_agg(DISTINCT document_type, ', ' ORDER BY document_type)
    INTO bad_count, bad_types
    FROM verification_documents
   WHERE document_type NOT IN ('national_card', 'selfie', 'license', 'certificate');

  IF bad_count > 0 THEN
    -- 2a. Refuse to validate. The constraint remains NOT VALID, the
    --     migration is recorded as applied, and the operator gets a clear,
    --     single-line NOTICE they can grep for in deploy logs.
    RAISE NOTICE
      'verification_documents: % row(s) would fail document_type_check (types: %). '
      'The constraint is staying NOT VALID. '
      'Remediation: review the rows, decide whether to UPDATE document_type to a canonical value '
      'or DELETE the row, then re-run this migration (0033). '
      'Diagnostic: SELECT id, specialist_id, document_type, created_at FROM verification_documents '
      'WHERE document_type NOT IN (''national_card'', ''selfie'', ''license'', ''certificate'');',
      bad_count, bad_types;
    RETURN;
  END IF;

  -- 2b. Clean data — validate. This acquires a SHARE UPDATE EXCLUSIVE lock
  --     (no concurrent writes to the table), runs the full-table scan, and
  --     sets convalidated = true. Safe to run online: the scan does not block
  --     reads or writes of other tables.
  ALTER TABLE verification_documents
    VALIDATE CONSTRAINT verification_documents_document_type_check;

  RAISE NOTICE 'verification_documents_document_type_check validated (0 invalid rows)';
END $$;
