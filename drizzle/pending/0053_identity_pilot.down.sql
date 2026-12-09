BEGIN;
DROP TRIGGER identity_pilot_account_guard ON users;
DROP FUNCTION identity_pilot_account_changed();
DROP TABLE identity_attempt_budget, identity_staff_access_logs, identity_audit_logs, identity_change_requests, identity_provider_results, identity_provider_requests,
  identity_verification_steps, identity_verification_cases, identity_profiles, identity_otp_session_proofs;
COMMIT;
