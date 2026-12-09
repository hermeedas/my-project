BEGIN;
ALTER TABLE identity_otp_session_proofs ADD COLUMN live_delivery boolean NOT NULL DEFAULT false;
CREATE TABLE identity_otp_deliveries (
  challenge_id uuid PRIMARY KEY REFERENCES otp_challenges(id) ON DELETE CASCADE,
  accepted_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE identity_verification_cases
  ADD COLUMN kind text NOT NULL DEFAULT 'BASIC' CHECK (kind IN ('BASIC','VIDEO','PROFESSIONAL','BUSINESS','SETTLEMENT')),
  ADD COLUMN scope text NOT NULL DEFAULT '',
  ADD COLUMN session_id text REFERENCES sessions(id) ON DELETE SET NULL,
  ADD COLUMN valid_until timestamptz, ADD COLUMN job_ciphertext bytea, ADD COLUMN job_claimed_at timestamptz,
  ADD CONSTRAINT identity_business_job_scope CHECK ((job_ciphertext IS NULL AND job_claimed_at IS NULL) OR kind='BUSINESS');
CREATE INDEX identity_business_jobs ON identity_verification_cases(created_at,id) WHERE job_ciphertext IS NOT NULL AND status='PENDING';
DROP INDEX identity_case_active;
CREATE UNIQUE INDEX identity_case_active ON identity_verification_cases(user_id,kind,scope) WHERE status='PENDING';
CREATE INDEX identity_case_queue ON identity_verification_cases(kind,status,created_at DESC,id DESC);
CREATE INDEX identity_case_scope_recent ON identity_verification_cases(user_id,kind,scope,created_at DESC);
ALTER TABLE identity_verification_steps DROP CONSTRAINT identity_verification_steps_step_check;
ALTER TABLE identity_verification_steps ADD CONSTRAINT identity_verification_steps_step_check CHECK(step IN ('otp','shahkar','person','phrase','video','license','medical','company','members','notices','authority','iban','iban_info'));
ALTER TABLE identity_provider_requests DROP CONSTRAINT identity_provider_requests_step_check;
ALTER TABLE identity_provider_requests ADD CONSTRAINT identity_provider_requests_step_check CHECK(step IN ('shahkar','person','phrase','video','license','medical','company','members','notices','authority','iban','iban_info'));
ALTER TABLE identity_provider_results ADD COLUMN matching numeric CHECK(matching BETWEEN 0 AND 100), ADD COLUMN liveness numeric CHECK(liveness BETWEEN 0 AND 100), ADD COLUMN speech numeric CHECK(speech BETWEEN 0 AND 100);

CREATE TABLE professional_credentials (
  case_id uuid PRIMARY KEY REFERENCES identity_verification_cases(id) ON DELETE CASCADE,
  service_slug text NOT NULL,
  document_id uuid REFERENCES verification_documents(id) ON DELETE SET NULL,
  credential_type text NOT NULL CHECK(credential_type IN ('LICENSE','MEDICAL','DOCUMENT')),
  CHECK (char_length(service_slug) BETWEEN 1 AND 200)
);
CREATE TABLE business_verifications (
  case_id uuid PRIMARY KEY REFERENCES identity_verification_cases(id) ON DELETE CASCADE,
  company_fingerprint char(64) NOT NULL,
  authority_purpose text NOT NULL CHECK(authority_purpose IN ('ONBOARDING','CONTRACT','JOINT_SIGNATURE'))
);
CREATE TABLE biometric_verification_sessions (
  case_id uuid PRIMARY KEY REFERENCES identity_verification_cases(id) ON DELETE CASCADE,
  phrase_fingerprint char(64),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  clip_fingerprint char(64) UNIQUE,
  thresholds jsonb NOT NULL,
  CHECK (consumed_at IS NULL OR clip_fingerprint IS NOT NULL)
);
CREATE TABLE settlement_account_verifications (
  case_id uuid PRIMARY KEY REFERENCES identity_verification_cases(id) ON DELETE CASCADE,
  card_id uuid NOT NULL REFERENCES specialist_bank_cards(id) ON DELETE CASCADE,
  iban_fingerprint char(64) NOT NULL,
  owner_kind text NOT NULL CHECK(owner_kind IN ('PERSON','BUSINESS'))
);
CREATE INDEX settlement_account_case_lookup ON settlement_account_verifications(card_id,case_id);

CREATE TABLE verification_policy_rules (
  service_slug text PRIMARY KEY,
  require_manual boolean NOT NULL CHECK(require_manual),
  reason text NOT NULL CHECK(reason IN ('REGULATORY','FRAUD_RISK','SAFETY')),
  author_id text REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE identity_staff_access_logs ADD COLUMN change_id uuid REFERENCES identity_change_requests(id) ON DELETE SET NULL;
ALTER TABLE identity_staff_access_logs DROP CONSTRAINT identity_staff_access_logs_action_check;
ALTER TABLE identity_staff_access_logs ADD CONSTRAINT identity_staff_access_logs_action_check CHECK(action IN ('QUEUE_READ','CASE_READ','CHANGE_QUEUE_READ','CHANGE_READ','DOCUMENT_READ'));
CREATE TABLE identity_review_decisions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  case_id uuid REFERENCES identity_verification_cases(id) ON DELETE CASCADE,
  change_id uuid REFERENCES identity_change_requests(id) ON DELETE CASCADE,
  reviewer_id text REFERENCES users(id) ON DELETE SET NULL,
  decision text NOT NULL CHECK(decision IN ('ACCEPT_DOCUMENT','REJECT','REFER','RECOMMEND_CHANGE','CONFIRM_CHANGE','SUSPEND')),
  reason text NOT NULL CHECK(reason IN ('SCOPE','EVIDENCE','OWNERSHIP','SECURITY','IDENTITY','INCOMPLETE','OTHER')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(case_id,change_id)=1)
);
CREATE INDEX identity_decision_case ON identity_review_decisions(case_id,id DESC);
CREATE INDEX identity_decision_change ON identity_review_decisions(change_id,id DESC);
ALTER TABLE identity_change_requests
  ADD COLUMN state text NOT NULL DEFAULT 'REQUESTED' CHECK(state IN ('REQUESTED','REJECTED','SUSPENDED','RECOMMENDED','REVERIFY_REQUIRED','APPLIED')),
  ADD COLUMN reason text NOT NULL DEFAULT 'OTHER' CHECK(reason IN ('CORRECTION','LOST_ACCESS','LEGAL_UPDATE','OTHER')),
  ADD COLUMN previous_fingerprint char(64), ADD COLUMN proposed_fingerprint char(64),
  ADD COLUMN proposed_ciphertext bytea, ADD COLUMN dependency_snapshot jsonb,
  ADD COLUMN recommended_by text REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN confirmed_by text REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN decided_at timestamptz, ADD COLUMN review_epoch integer NOT NULL DEFAULT 0,
  ADD COLUMN otp_session_id text REFERENCES sessions(id) ON DELETE SET NULL, ADD COLUMN otp_reserved_at timestamptz,
  ADD CONSTRAINT identity_change_distinct_reviewers CHECK(recommended_by IS NULL OR confirmed_by IS NULL OR recommended_by<>confirmed_by);
COMMIT;
