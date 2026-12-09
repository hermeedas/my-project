BEGIN;
DROP TABLE identity_otp_deliveries;
ALTER TABLE identity_otp_session_proofs DROP COLUMN live_delivery;
-- Keep Basic data and remove only assurance state; exported statistics must not include PII.
DROP TABLE identity_review_decisions, verification_policy_rules, settlement_account_verifications, biometric_verification_sessions, business_verifications, professional_credentials;
DELETE FROM identity_staff_access_logs WHERE action IN ('CHANGE_QUEUE_READ','CHANGE_READ','DOCUMENT_READ');
ALTER TABLE identity_staff_access_logs DROP CONSTRAINT identity_staff_access_logs_action_check;
ALTER TABLE identity_staff_access_logs ADD CONSTRAINT identity_staff_access_logs_action_check CHECK(action IN ('QUEUE_READ','CASE_READ'));
ALTER TABLE identity_staff_access_logs DROP COLUMN change_id;
DELETE FROM identity_verification_cases WHERE kind<>'BASIC' OR scope<>'';
ALTER TABLE identity_change_requests DROP CONSTRAINT identity_change_distinct_reviewers,
  DROP COLUMN state, DROP COLUMN reason, DROP COLUMN previous_fingerprint, DROP COLUMN proposed_fingerprint,
  DROP COLUMN proposed_ciphertext, DROP COLUMN dependency_snapshot, DROP COLUMN recommended_by, DROP COLUMN confirmed_by, DROP COLUMN decided_at, DROP COLUMN review_epoch, DROP COLUMN otp_session_id, DROP COLUMN otp_reserved_at;
ALTER TABLE identity_provider_results DROP COLUMN matching, DROP COLUMN liveness, DROP COLUMN speech;
ALTER TABLE identity_provider_requests DROP CONSTRAINT identity_provider_requests_step_check;
ALTER TABLE identity_provider_requests ADD CONSTRAINT identity_provider_requests_step_check CHECK(step IN ('shahkar','person'));
ALTER TABLE identity_verification_steps DROP CONSTRAINT identity_verification_steps_step_check;
ALTER TABLE identity_verification_steps ADD CONSTRAINT identity_verification_steps_step_check CHECK(step IN ('otp','shahkar','person'));
DROP INDEX identity_case_active;
ALTER TABLE identity_verification_cases DROP CONSTRAINT identity_business_job_scope, DROP COLUMN job_ciphertext, DROP COLUMN job_claimed_at, DROP COLUMN kind, DROP COLUMN scope, DROP COLUMN session_id, DROP COLUMN valid_until;
CREATE UNIQUE INDEX identity_case_active ON identity_verification_cases(user_id) WHERE status='PENDING';
COMMIT;
