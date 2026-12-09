-- Disposable-only candidate; depends on 0044 and 0045. No bank integration.
BEGIN;
CREATE TABLE karixo_finance_shadow.payout_reservations (
  settlement_id uuid PRIMARY KEY REFERENCES public.settlements(id) ON DELETE RESTRICT,
  transaction_id uuid NOT NULL UNIQUE REFERENCES public.transactions(id) ON DELETE RESTRICT,
  specialist_user_id text NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  amount_minor bigint NOT NULL CHECK (amount_minor BETWEEN 50000 AND 1000000000),
  currency text NOT NULL CHECK (currency = 'TOMAN'),
  destination_token text NOT NULL CHECK (destination_token ~ '^[a-f0-9]{64}$'),
  reserved_at timestamptz NOT NULL CHECK (isfinite(reserved_at))
);
CREATE INDEX ON karixo_finance_shadow.payout_reservations (specialist_user_id);
CREATE TABLE karixo_finance_shadow.payout_decisions (
  settlement_id uuid PRIMARY KEY REFERENCES karixo_finance_shadow.payout_reservations(settlement_id) ON DELETE RESTRICT,
  decision text NOT NULL CHECK (decision IN ('approved', 'rejected')),
  actor_id text NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  decided_at timestamptz NOT NULL CHECK (isfinite(decided_at)),
  UNIQUE (settlement_id, decision, actor_id)
);
CREATE TABLE karixo_finance_shadow.payout_confirmations (
  settlement_id uuid PRIMARY KEY,
  approval_kind text NOT NULL DEFAULT 'approved' CHECK (approval_kind = 'approved'),
  approver_id text NOT NULL,
  checker_id text NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT CHECK (checker_id <> approver_id),
  manual_ref text NOT NULL UNIQUE CHECK (length(manual_ref) BETWEEN 4 AND 255 AND manual_ref = btrim(manual_ref) AND manual_ref !~ '[[:cntrl:]]'),
  manual_recorded_at timestamptz NOT NULL CHECK (isfinite(manual_recorded_at)),
  FOREIGN KEY (settlement_id, approval_kind, approver_id)
    REFERENCES karixo_finance_shadow.payout_decisions(settlement_id, decision, actor_id) ON DELETE RESTRICT
);

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['payout_reservations', 'payout_decisions', 'payout_confirmations'] LOOP
    EXECUTE format('CREATE TRIGGER immutable_rows BEFORE UPDATE OR DELETE ON karixo_finance_shadow.%I FOR EACH ROW EXECUTE FUNCTION karixo_finance_shadow.reject_capture_change()', table_name);
    EXECUTE format('CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON karixo_finance_shadow.%I FOR EACH STATEMENT EXECUTE FUNCTION karixo_finance_shadow.reject_capture_change()', table_name);
  END LOOP;
END;
$$;

-- Manual evidence moves clearing to suspense, NOT to bank/cash. A future
-- independent statement match is a separate financial event.
CREATE VIEW karixo_finance_shadow.payout_postings AS
SELECT r.settlement_id, x.event_kind, x.account, x.direction, r.amount_minor, r.currency,
  r.specialist_user_id, x.effective_at
FROM karixo_finance_shadow.payout_reservations r
LEFT JOIN karixo_finance_shadow.payout_decisions d USING (settlement_id)
LEFT JOIN karixo_finance_shadow.payout_confirmations c USING (settlement_id)
CROSS JOIN LATERAL (VALUES
  ('reserved', 'specialist_payable_settled', 'debit', r.reserved_at),
  ('reserved', 'payout_clearing', 'credit', r.reserved_at),
  ('rejected', 'payout_clearing', 'debit', CASE WHEN d.decision = 'rejected' THEN d.decided_at END),
  ('rejected', 'specialist_payable_settled', 'credit', CASE WHEN d.decision = 'rejected' THEN d.decided_at END),
  ('manual_confirmation', 'payout_clearing', 'debit', c.manual_recorded_at),
  ('manual_confirmation', 'payout_confirmation_suspense', 'credit', c.manual_recorded_at)
) x(event_kind, account, direction, effective_at)
WHERE x.effective_at IS NOT NULL;
REVOKE ALL ON karixo_finance_shadow.payout_reservations, karixo_finance_shadow.payout_decisions,
  karixo_finance_shadow.payout_confirmations, karixo_finance_shadow.payout_postings FROM PUBLIC;
COMMIT;
