-- No user balance. An invoice is an immutable quote plus a single payment attempt.
CREATE TABLE identity_tariffs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), operation text NOT NULL,
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 100),
  provider text NOT NULL DEFAULT 'API.ir' CHECK(provider='API.ir'),
  unit_amount integer NOT NULL CHECK (unit_amount BETWEEN 0 AND 1000000000),
  currency text NOT NULL DEFAULT 'TOMAN' CHECK(currency='TOMAN'),
  version integer NOT NULL CHECK(version>0), enabled boolean NOT NULL,
  source text NOT NULL CHECK(source IN ('CONTRACT','OWNER_CONFIRMED')),
  source_ref text NOT NULL CHECK(length(source_ref) BETWEEN 1 AND 120),
  failed_charge text NOT NULL CHECK(failed_charge IN ('UNKNOWN','MAY_CHARGE','NO_CHARGE')),
  effective_at timestamptz NOT NULL DEFAULT now(), valid_until timestamptz NOT NULL,
  confirmed_at timestamptz NOT NULL DEFAULT now(), UNIQUE(operation,version), CHECK(valid_until>effective_at)
);
--> statement-breakpoint
CREATE TABLE identity_billing_control (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), sales_enabled boolean NOT NULL DEFAULT false,
  execution_enabled boolean NOT NULL DEFAULT false,
  reported_credit integer CHECK(reported_credit BETWEEN 0 AND 1000000000),
  minimum_credit integer NOT NULL DEFAULT 0 CHECK(minimum_credit BETWEEN 0 AND 1000000000),
  checked_at timestamptz, report_ref text, last_topup_amount integer CHECK(last_topup_amount>0),last_topup_at timestamptz,
  worker_seen_at timestamptz, updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
INSERT INTO identity_billing_control(singleton) VALUES(true);
--> statement-breakpoint
CREATE TABLE identity_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id text REFERENCES users(id) ON DELETE SET NULL,
  session_id text REFERENCES sessions(id) ON DELETE SET NULL,
  profile_version integer NOT NULL CHECK(profile_version>0), claim_fingerprint char(64) NOT NULL,
  policy_version text NOT NULL, terms_version text NOT NULL, consented_at timestamptz,
  -- Case tables are optional staging patch (0053/0054), not active journal dependencies.
  case_id uuid UNIQUE, payload bytea,
  currency text NOT NULL DEFAULT 'TOMAN' CHECK(currency='TOMAN'), total integer NOT NULL CHECK(total BETWEEN 1 AND 1000000000),
  status text NOT NULL CHECK(status IN ('QUOTED','EXPIRED','CREATING','AWAITING_PAYMENT','VERIFYING','PAYMENT_REVIEW','QUEUED','PROCESSING','FINISHED')),
  track_id text UNIQUE, bank_reference text UNIQUE, paid_amount integer CHECK(paid_amount=total), paid_at timestamptz,
  calculated_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz,
  CHECK ((paid_amount IS NULL AND paid_at IS NULL AND bank_reference IS NULL) OR
    (paid_amount IS NOT NULL AND paid_at IS NOT NULL AND bank_reference IS NOT NULL AND track_id IS NOT NULL)),
  CHECK ((status IN ('QUEUED','PROCESSING','FINISHED'))=(paid_at IS NOT NULL)),
  CHECK (status IN ('QUOTED','EXPIRED') OR consented_at IS NOT NULL)
);
--> statement-breakpoint
CREATE INDEX identity_invoices_user ON identity_invoices(user_id,calculated_at DESC);
CREATE INDEX identity_invoices_session ON identity_invoices(session_id);
CREATE INDEX identity_invoices_jobs ON identity_invoices(status,changed_at,id);
CREATE INDEX identity_invoices_payload_expiry ON identity_invoices(expires_at) WHERE payload IS NOT NULL;
CREATE UNIQUE INDEX identity_invoices_one_open ON identity_invoices(user_id) WHERE status NOT IN ('FINISHED','EXPIRED');
--> statement-breakpoint
CREATE TABLE identity_invoice_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), invoice_id uuid NOT NULL REFERENCES identity_invoices(id) ON DELETE RESTRICT,
  operation text NOT NULL, tariff_id uuid NOT NULL REFERENCES identity_tariffs(id) ON DELETE RESTRICT,
  tariff_version integer NOT NULL, label text NOT NULL, unit_amount integer NOT NULL CHECK(unit_amount>=0),
  failed_charge text NOT NULL, quantity smallint NOT NULL DEFAULT 1 CHECK(quantity=1),
  status text NOT NULL DEFAULT 'NOT_STARTED' CHECK(status IN ('NOT_STARTED','QUEUED','PROCESSING','SUCCEEDED','FAILED','PROVIDER_UNAVAILABLE','PROVIDER_REJECTED','CANCELLED','MANUAL_REVIEW')),
  dispatched_at timestamptz, completed_at timestamptz, actual_cost integer CHECK(actual_cost BETWEEN 0 AND 1000000000), cost_evidence text,
  refund_status text NOT NULL DEFAULT 'NONE' CHECK(refund_status IN ('NONE','ELIGIBLE','REFUND_PENDING','REFUNDED')),
  refunded_amount integer NOT NULL DEFAULT 0 CHECK(refunded_amount BETWEEN 0 AND unit_amount),
  CHECK ((refund_status='REFUNDED') = (refunded_amount>0)), UNIQUE(invoice_id,operation)
);
--> statement-breakpoint
CREATE INDEX identity_invoice_items_tariff ON identity_invoice_items(tariff_id);
