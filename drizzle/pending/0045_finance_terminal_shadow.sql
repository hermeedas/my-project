-- Unpromoted disposable-only candidate. Depends on 0044_finance_capture_shadow.
-- One terminal disposition per capture: full refund OR internal payable release.
-- A bank payout is a different lifecycle and cannot post here.
BEGIN;
CREATE TABLE karixo_finance_shadow.capture_outcomes (
  payment_id text PRIMARY KEY REFERENCES karixo_finance_shadow.captures(payment_id) ON DELETE RESTRICT,
  escrow_id uuid NOT NULL UNIQUE REFERENCES public.escrows(id) ON DELETE RESTRICT,
  outcome text NOT NULL CHECK (outcome IN ('full_refund', 'payable_release')),
  refund_id uuid UNIQUE REFERENCES public.refunds(id) ON DELETE RESTRICT,
  release_transaction_id uuid UNIQUE REFERENCES public.transactions(id) ON DELETE RESTRICT,
  provider_refund_ref text UNIQUE CHECK (length(provider_refund_ref) BETWEEN 1 AND 255 AND provider_refund_ref = btrim(provider_refund_ref)),
  effective_at timestamptz NOT NULL CHECK (isfinite(effective_at)),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (
    (outcome = 'full_refund' AND refund_id IS NOT NULL AND provider_refund_ref IS NOT NULL AND release_transaction_id IS NULL)
    OR (outcome = 'payable_release' AND release_transaction_id IS NOT NULL AND refund_id IS NULL AND provider_refund_ref IS NULL)
  )
);
CREATE TRIGGER immutable_capture_outcome_rows BEFORE UPDATE OR DELETE ON karixo_finance_shadow.capture_outcomes
FOR EACH ROW EXECUTE FUNCTION karixo_finance_shadow.reject_capture_change();
CREATE TRIGGER immutable_capture_outcome_truncate BEFORE TRUNCATE ON karixo_finance_shadow.capture_outcomes
FOR EACH STATEMENT EXECUTE FUNCTION karixo_finance_shadow.reject_capture_change();

-- Amounts must come from the original capture; no independent allocation can drift.
CREATE VIEW karixo_finance_shadow.outcome_postings AS
SELECT o.payment_id, o.outcome, o.refund_id, o.release_transaction_id, o.effective_at, c.currency,
       p.account, p.direction, p.amount_minor, p.subject_user_id
FROM karixo_finance_shadow.capture_outcomes o
JOIN karixo_finance_shadow.captures c USING (payment_id)
CROSS JOIN LATERAL (VALUES
  ('full_refund', 'specialist_payable_pending', 'debit', c.specialist_payable_minor, c.specialist_user_id),
  ('full_refund', 'platform_fee_deferred', 'debit', c.platform_fee_minor, NULL::text),
  ('full_refund', 'gateway_clearing', 'credit', c.gross_minor, c.customer_user_id),
  ('payable_release', 'specialist_payable_pending', 'debit', c.specialist_payable_minor, c.specialist_user_id),
  ('payable_release', 'specialist_payable_settled', 'credit', c.specialist_payable_minor, c.specialist_user_id)
) p(outcome, account, direction, amount_minor, subject_user_id)
WHERE o.outcome = p.outcome AND p.amount_minor > 0;
REVOKE ALL ON karixo_finance_shadow.capture_outcomes, karixo_finance_shadow.outcome_postings FROM PUBLIC;
COMMIT;
