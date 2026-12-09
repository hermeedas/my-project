-- KIV foundation — additive, deliberately NOT in drizzle/meta/_journal.json.
-- This is a reviewed/pending migration: the normal release migration runner
-- must not apply it to the live `karixo` database. Its target is the dedicated
-- self-hosted KIV database, never the application DB. Any test execution is
-- limited to the explicitly authorized isolated test database.
-- Identity IDs are opaque text references here; there are intentionally no FKs
-- back to externally hosted users/specialist tables. No existing auth tables
-- or enums are altered.

BEGIN;

CREATE TABLE kiv_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  specialist_id text NOT NULL,
  status text NOT NULL DEFAULT 'capture_pending'
    CHECK (status IN ('capture_pending','processing','review_required','retry_required','approved','rejected','cancelled','expired')),
  policy_version varchar(40) NOT NULL,
  consent_version varchar(40) NOT NULL,
  attempt_number integer NOT NULL DEFAULT 1 CHECK (attempt_number >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
  completed_at timestamptz
);

-- At most one non-terminal case per specialist. A retry is a new attempt on
-- the same case, not a second parallel identity case.
CREATE UNIQUE INDEX kiv_cases_one_active_per_specialist
  ON kiv_cases(specialist_id)
  WHERE status IN ('capture_pending','processing','review_required','retry_required');
CREATE INDEX kiv_cases_status_created ON kiv_cases(status, created_at);

-- Rate-limit state stays in the isolated KIV database. The application stores
-- only HMAC-derived bucket keys, never raw user IDs or IP addresses.
CREATE TABLE kiv_rate_limit_buckets (
  bucket_key char(64) PRIMARY KEY,
  window_started_at timestamptz NOT NULL,
  hit_count integer NOT NULL CHECK (hit_count >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX kiv_rate_limit_buckets_updated ON kiv_rate_limit_buckets(updated_at);

CREATE TABLE kiv_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES kiv_cases(id) ON DELETE RESTRICT,
  specialist_id text NOT NULL,
  policy_version varchar(40) NOT NULL,
  consent_version varchar(40) NOT NULL,
  purposes text[] NOT NULL,
  accepted_at timestamptz NOT NULL DEFAULT now(),
  withdrawn_at timestamptz,
  CONSTRAINT kiv_consents_required_purposes CHECK (
    purposes @> ARRAY[
      'identity_document_verification',
      'selfie_face_comparison_1_to_1',
      'liveness_and_fraud_prevention',
      'human_review_when_required'
    ]::text[]
    AND purposes <@ ARRAY[
      'identity_document_verification',
      'selfie_face_comparison_1_to_1',
      'liveness_and_fraud_prevention',
      'human_review_when_required'
    ]::text[]
  ),
  CONSTRAINT kiv_consents_case_version_unique UNIQUE(case_id, consent_version)
);
CREATE INDEX kiv_consents_specialist_created ON kiv_consents(specialist_id, accepted_at DESC);

-- Object keys only: no public URL, signed URL, face embedding, OCR text or raw
-- model payload is stored in this table. The KIV object-store adapter must be
-- self-hosted before artifact ingestion is enabled.
CREATE TABLE kiv_artifacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES kiv_cases(id) ON DELETE RESTRICT,
  artifact_kind text NOT NULL
    CHECK (artifact_kind IN ('national_card_front','national_card_back','selfie','liveness_video','hand_challenge_video')),
  storage_backend text NOT NULL CHECK (storage_backend = 'karixo_private_object_store'),
  object_key text NOT NULL UNIQUE,
  sha256 char(64) NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  content_type varchar(100) NOT NULL,
  byte_size bigint NOT NULL CHECK (byte_size > 0),
  attempt_number integer NOT NULL CHECK (attempt_number > 0),
  encryption_key_version varchar(64) NOT NULL,
  retention_policy_version varchar(40) NOT NULL,
  retention_until timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
CREATE INDEX kiv_artifacts_case_created ON kiv_artifacts(case_id, attempt_number, created_at);
CREATE INDEX kiv_artifacts_retention ON kiv_artifacts(retention_until) WHERE deleted_at IS NULL;

CREATE TABLE kiv_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES kiv_cases(id) ON DELETE RESTRICT,
  challenge_kind text NOT NULL CHECK (challenge_kind IN ('capture_freshness','liveness','hand_gesture')),
  nonce_sha256 char(64) NOT NULL UNIQUE CHECK (nonce_sha256 ~ '^[0-9a-f]{64}$'),
  -- Contains only the server-issued action sequence/parameters, never image or
  -- biometric data. It is retained to audit the challenge after consumption.
  challenge_payload jsonb NOT NULL CHECK (jsonb_typeof(challenge_payload) = 'object'),
  issued_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  attempt_number integer NOT NULL CHECK (attempt_number > 0),
  CHECK (expires_at > issued_at)
);
CREATE INDEX kiv_challenges_case_expiry ON kiv_challenges(case_id, expires_at);

CREATE TABLE kiv_engine_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES kiv_cases(id) ON DELETE RESTRICT,
  engine_kind text NOT NULL CHECK (engine_kind IN ('document_quality','ocr_consistency','face_match_1_to_1','presentation_attack_detection','hand_gesture')),
  engine_status text NOT NULL CHECK (engine_status IN ('succeeded','failed','skipped')),
  disposition text NOT NULL CHECK (disposition IN ('review_required','retry_required')),
  model_id varchar(120),
  model_version varchar(80),
  model_sha256 char(64),
  runtime_version varchar(80) NOT NULL,
  input_artifact_sha256 char(64)[] NOT NULL DEFAULT '{}',
  reason_codes text[] NOT NULL DEFAULT '{}',
  duration_ms integer CHECK (duration_ms IS NULL OR duration_ms >= 0),
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CHECK (model_sha256 IS NULL OR model_sha256 ~ '^[0-9a-f]{64}$')
);
CREATE INDEX kiv_engine_runs_case_created ON kiv_engine_runs(case_id, started_at DESC);

-- Transactional outbox: the request transaction writes a job intent here; a
-- private worker claims rows with SKIP LOCKED. Payloads must contain only IDs
-- and reason codes, never document bytes, OCR text, tokens or embeddings.
CREATE TABLE kiv_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES kiv_cases(id) ON DELETE RESTRICT,
  artifact_id uuid REFERENCES kiv_artifacts(id) ON DELETE RESTRICT,
  event_type text NOT NULL CHECK (event_type IN ('artifact_processing_requested','engine_run_completed','human_review_requested','retention_delete_requested')),
  dedupe_key varchar(180) NOT NULL UNIQUE,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','leased','completed','failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts integer NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 20),
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  last_error_code varchar(80),
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
CREATE INDEX kiv_outbox_case_id ON kiv_outbox(case_id);
CREATE INDEX kiv_outbox_artifact_id ON kiv_outbox(artifact_id) WHERE artifact_id IS NOT NULL;
CREATE INDEX kiv_outbox_claimable ON kiv_outbox(available_at, created_at) WHERE status = 'pending';
CREATE INDEX kiv_outbox_expired_leases ON kiv_outbox(lease_until) WHERE status = 'leased';

CREATE TABLE kiv_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES kiv_cases(id) ON DELETE RESTRICT,
  reviewer_id text NOT NULL,
  reviewer_role varchar(40) NOT NULL,
  decision text NOT NULL CHECK (decision IN ('approve','reject','request_retry')),
  rationale_code varchar(80) NOT NULL,
  policy_version varchar(40) NOT NULL,
  engine_run_id uuid REFERENCES kiv_engine_runs(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX kiv_decisions_case_created ON kiv_decisions(case_id, created_at DESC);
CREATE INDEX kiv_decisions_reviewer_created ON kiv_decisions(reviewer_id, created_at DESC);
CREATE INDEX kiv_decisions_engine_run_id ON kiv_decisions(engine_run_id) WHERE engine_run_id IS NOT NULL;

CREATE TABLE kiv_case_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES kiv_cases(id) ON DELETE RESTRICT,
  actor_id text,
  actor_kind text NOT NULL CHECK (actor_kind IN ('specialist','staff','system')),
  event_type varchar(60) NOT NULL,
  from_status text,
  to_status text,
  reason_code varchar(80),
  correlation_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX kiv_case_events_case_created ON kiv_case_events(case_id, created_at);

-- Separate from ordinary verification_events: opening a biometric artifact is
-- a security event even when no identity decision/status changes.
CREATE TABLE kiv_access_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES kiv_cases(id) ON DELETE RESTRICT,
  artifact_id uuid REFERENCES kiv_artifacts(id) ON DELETE RESTRICT,
  actor_id text,
  actor_role varchar(40),
  action text NOT NULL CHECK (action IN ('case_view','artifact_view','artifact_download','decision')),
  purpose_code varchar(80) NOT NULL,
  request_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX kiv_access_events_case_created ON kiv_access_events(case_id, created_at DESC);
CREATE INDEX kiv_access_events_artifact_id ON kiv_access_events(artifact_id) WHERE artifact_id IS NOT NULL;
CREATE INDEX kiv_access_events_actor_created ON kiv_access_events(actor_id, created_at DESC);

-- Enforce the state machine at the database boundary too. Application/domain
-- checks improve UX; this trigger protects against accidental direct writes.
CREATE FUNCTION kiv_guard_case_status_transition() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.specialist_id IS DISTINCT FROM OLD.specialist_id
     OR NEW.policy_version IS DISTINCT FROM OLD.policy_version
     OR NEW.consent_version IS DISTINCT FROM OLD.consent_version
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.attempt_number < OLD.attempt_number THEN
    RAISE EXCEPTION 'KIV case identity, policy versions and creation time are immutable; attempts cannot decrease';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'capture_pending' AND NEW.status IN ('processing','retry_required','cancelled','expired'))
    OR (OLD.status = 'processing' AND NEW.status IN ('review_required','retry_required','cancelled','expired'))
    OR (OLD.status = 'review_required' AND NEW.status IN ('approved','rejected','retry_required','cancelled','expired'))
    OR (OLD.status = 'retry_required' AND NEW.status IN ('capture_pending','cancelled','expired'))
  ) THEN
    RAISE EXCEPTION 'Invalid KIV case status transition: % -> %', OLD.status, NEW.status;
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER kiv_cases_guard_update
  BEFORE UPDATE ON kiv_cases
  FOR EACH ROW EXECUTE FUNCTION kiv_guard_case_status_transition();

COMMIT;
