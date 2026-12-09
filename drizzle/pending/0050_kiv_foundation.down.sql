-- Safe rollback for the KIV foundation. Refuse to drop audit/consent/evidence
-- when it contains data. Export and follow the approved retention/deletion
-- process before considering a populated rollback.
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM kiv_cases LIMIT 1)
     OR EXISTS (SELECT 1 FROM kiv_consents LIMIT 1)
     OR EXISTS (SELECT 1 FROM kiv_artifacts LIMIT 1)
     OR EXISTS (SELECT 1 FROM kiv_challenges LIMIT 1)
     OR EXISTS (SELECT 1 FROM kiv_engine_runs LIMIT 1)
     OR EXISTS (SELECT 1 FROM kiv_outbox LIMIT 1)
     OR EXISTS (SELECT 1 FROM kiv_decisions LIMIT 1)
     OR EXISTS (SELECT 1 FROM kiv_case_events LIMIT 1)
     OR EXISTS (SELECT 1 FROM kiv_access_events LIMIT 1) THEN
    RAISE EXCEPTION 'KIV rollback refused: tables contain records; use the approved export and retention procedure first';
  END IF;
END $$;

DROP TABLE kiv_rate_limit_buckets;
DROP TABLE kiv_access_events;
DROP TABLE kiv_case_events;
DROP TABLE kiv_decisions;
DROP TABLE kiv_outbox;
DROP TABLE kiv_engine_runs;
DROP TABLE kiv_challenges;
DROP TABLE kiv_artifacts;
DROP TABLE kiv_consents;
DROP TABLE kiv_cases;
DROP FUNCTION kiv_guard_case_status_transition();

COMMIT;
