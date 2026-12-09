BEGIN;

CREATE TABLE identity_otp_session_proofs (
  session_id text PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  phone_fingerprint char(64) NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE identity_profiles (
  user_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  state text NOT NULL DEFAULT 'UNVERIFIED' CHECK (state IN ('UNVERIFIED','VERIFIED','CHANGE_REVIEW')),
  national_fingerprint char(64) UNIQUE,
  phone_fingerprint char(64),
  claim_fingerprint char(64),
  policy_version text,
  verified_at timestamptz,
  expires_at timestamptz,
  CHECK (state <> 'VERIFIED' OR (national_fingerprint IS NOT NULL AND phone_fingerprint IS NOT NULL AND claim_fingerprint IS NOT NULL AND policy_version IS NOT NULL AND verified_at IS NOT NULL AND expires_at IS NOT NULL AND expires_at > verified_at))
);
CREATE TABLE identity_verification_cases (
  id uuid PRIMARY KEY,
  user_id text NOT NULL REFERENCES identity_profiles(user_id) ON DELETE CASCADE,
  profile_version integer NOT NULL,
  idempotency_key uuid NOT NULL,
  claim_fingerprint char(64) NOT NULL,
  policy_version text NOT NULL,
  consent_version text NOT NULL,
  status text NOT NULL CHECK (status IN ('VERIFIED','MISMATCH','PENDING','PROVIDER_UNAVAILABLE','PROVIDER_REJECTED','MANUAL_REVIEW','EXPIRED','CANCELLED','INCOMPLETE')),
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  UNIQUE(user_id, idempotency_key),
  CHECK ((status = 'PENDING') = (finished_at IS NULL))
);
CREATE UNIQUE INDEX identity_case_active ON identity_verification_cases(user_id) WHERE status = 'PENDING';
CREATE INDEX identity_case_recent ON identity_verification_cases(user_id, created_at DESC);
-- Anonymous spend reservations survive subject erasure for the rolling cap.
CREATE TABLE identity_attempt_budget (
  id uuid PRIMARY KEY,
  reserved_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX identity_attempt_recent_global ON identity_attempt_budget(reserved_at DESC);

CREATE TABLE identity_verification_steps (
  case_id uuid NOT NULL REFERENCES identity_verification_cases(id) ON DELETE CASCADE,
  step text NOT NULL CHECK (step IN ('otp','shahkar','person')),
  source text NOT NULL CHECK (source IN ('apiir-live','karixo-otp','synthetic','unavailable')),
  status text NOT NULL CHECK (status IN ('VERIFIED','MISMATCH','PENDING','PROVIDER_UNAVAILABLE','PROVIDER_REJECTED','MANUAL_REVIEW','EXPIRED','CANCELLED','INCOMPLETE')),
  reason varchar(64) NOT NULL,
  checked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(case_id, step)
);
CREATE TABLE identity_provider_requests (
  case_id uuid NOT NULL,
  step text NOT NULL CHECK(step IN ('shahkar','person')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(case_id,step),
  FOREIGN KEY(case_id,step) REFERENCES identity_verification_steps(case_id,step) ON DELETE CASCADE
);
CREATE TABLE identity_provider_results (
  case_id uuid NOT NULL,
  step text NOT NULL,
  http_status integer CHECK (http_status BETWEEN 100 AND 599),
  latency_ms integer CHECK (latency_ms >= 0),
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(case_id,step),
  FOREIGN KEY(case_id,step) REFERENCES identity_provider_requests(case_id,step) ON DELETE CASCADE
);
CREATE TABLE identity_change_requests (
  id uuid PRIMARY KEY,
  user_id text NOT NULL REFERENCES identity_profiles(user_id) ON DELETE CASCADE,
  previous_version integer NOT NULL,
  kind text NOT NULL CHECK(kind IN ('PHONE','NATIONAL_CODE')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(user_id,previous_version)
);
CREATE TABLE identity_audit_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id text NOT NULL REFERENCES identity_profiles(user_id) ON DELETE CASCADE,
  event varchar(48) NOT NULL,
  case_id uuid REFERENCES identity_verification_cases(id) ON DELETE CASCADE,
  change_id uuid REFERENCES identity_change_requests(id) ON DELETE CASCADE,
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX identity_audit_case_recent ON identity_audit_logs(case_id,occurred_at DESC) WHERE case_id IS NOT NULL;
CREATE INDEX identity_audit_user_recent ON identity_audit_logs(user_id,occurred_at DESC);

-- Access audit is separate from subject lifecycle and contains no inputs.
CREATE TABLE identity_staff_access_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id text REFERENCES users(id) ON DELETE SET NULL,
  action text NOT NULL CHECK(action IN ('QUEUE_READ','CASE_READ')),
  case_id uuid REFERENCES identity_verification_cases(id) ON DELETE SET NULL,
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX identity_staff_access_recent ON identity_staff_access_logs(occurred_at DESC);

-- Detect changes even if a legacy route updates the account and subsequently
-- restores its old number. Never populate pilot proof from legacy settings.
CREATE FUNCTION identity_pilot_account_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM identity_otp_session_proofs WHERE session_id IN (SELECT id FROM sessions WHERE user_id=NEW.id);
  IF NEW.deleted_at IS NOT NULL THEN
    DELETE FROM identity_profiles WHERE user_id=NEW.id;
  ELSIF OLD.phone IS DISTINCT FROM NEW.phone THEN
    UPDATE identity_profiles SET version=version+1, state='CHANGE_REVIEW', expires_at=NULL WHERE user_id=NEW.id;
    UPDATE identity_verification_cases SET status='CANCELLED', finished_at=now() WHERE user_id=NEW.id AND status='PENDING';
    INSERT INTO identity_audit_logs(user_id,event) SELECT user_id,'LEGACY_PHONE_CHANGED' FROM identity_profiles WHERE user_id=NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER identity_pilot_account_guard AFTER UPDATE OF phone,deleted_at ON users FOR EACH ROW
WHEN (OLD.phone IS DISTINCT FROM NEW.phone OR OLD.deleted_at IS DISTINCT FROM NEW.deleted_at)
EXECUTE FUNCTION identity_pilot_account_changed();
COMMIT;
