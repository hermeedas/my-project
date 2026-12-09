-- Unpromoted, additive candidate. Apply atomically on disposable PostgreSQL only.
-- The separate schema has no legacy readers or balance authority. No backfill.
-- The database owner is the migration operator, not the application role.
BEGIN;
CREATE SCHEMA karixo_finance_shadow;
REVOKE ALL ON SCHEMA karixo_finance_shadow FROM PUBLIC;

CREATE TABLE karixo_finance_shadow.captures (
  payment_id text PRIMARY KEY REFERENCES public.payments(id) ON DELETE RESTRICT,
  transaction_id uuid NOT NULL UNIQUE REFERENCES public.transactions(id) ON DELETE RESTRICT,
  provider text NOT NULL CHECK (provider IN ('mock', 'zibal', 'zarinpal')),
  provider_ref text NOT NULL CHECK (length(provider_ref) BETWEEN 1 AND 255 AND provider_ref = btrim(provider_ref)),
  customer_user_id text NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  specialist_user_id text NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  currency text NOT NULL CHECK (currency = 'TOMAN'),
  gross_minor bigint NOT NULL CHECK (gross_minor BETWEEN 1 AND 1000000000),
  specialist_payable_minor bigint NOT NULL CHECK (specialist_payable_minor BETWEEN 0 AND 1000000000),
  platform_fee_minor bigint NOT NULL CHECK (platform_fee_minor BETWEEN 0 AND 1000000000),
  captured_at timestamptz NOT NULL CHECK (isfinite(captured_at)),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (provider, provider_ref),
  CHECK (gross_minor = specialist_payable_minor + platform_fee_minor)
);

CREATE FUNCTION karixo_finance_shadow.reject_capture_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'capture journal is append-only' USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER immutable_capture_rows BEFORE UPDATE OR DELETE ON karixo_finance_shadow.captures
FOR EACH ROW EXECUTE FUNCTION karixo_finance_shadow.reject_capture_change();
CREATE TRIGGER immutable_capture_truncate BEFORE TRUNCATE ON karixo_finance_shadow.captures
FOR EACH STATEMENT EXECUTE FUNCTION karixo_finance_shadow.reject_capture_change();

-- Derive both sides from one immutable, balanced envelope. A partial entry is
-- unrepresentable; a zero allocation emits no posting. Deferred fee is a
-- candidate control account, not tax/revenue recognition or bank settlement.
CREATE VIEW karixo_finance_shadow.capture_postings AS
SELECT c.payment_id, c.transaction_id, c.currency, c.captured_at,
       p.account, p.direction, p.amount_minor, p.subject_user_id
FROM karixo_finance_shadow.captures c
CROSS JOIN LATERAL (VALUES
  ('gateway_clearing', 'debit', c.gross_minor, c.customer_user_id),
  ('specialist_payable_pending', 'credit', c.specialist_payable_minor, c.specialist_user_id),
  ('platform_fee_deferred', 'credit', c.platform_fee_minor, NULL::text)
) p(account, direction, amount_minor, subject_user_id)
WHERE p.amount_minor > 0;

REVOKE ALL ON ALL TABLES IN SCHEMA karixo_finance_shadow FROM PUBLIC;
REVOKE ALL ON FUNCTION karixo_finance_shadow.reject_capture_change() FROM PUBLIC;
COMMIT;
