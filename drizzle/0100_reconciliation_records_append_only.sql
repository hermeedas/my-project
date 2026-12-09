-- 0100_reconciliation_records_append_only.sql
-- reconciliation_records is the append-only audit trail of financial
-- discrepancies reviewed by humans. The API runtime role (karixo_runtime)
-- must not be able to rewrite or delete that evidence after the fact, so it
-- keeps SELECT and INSERT (the admin reconciliation endpoint reads back the
-- report in-process and records each discrepancy) and loses UPDATE/DELETE —
-- exactly like ledger_entries and financial_audit_logs in 0062.
REVOKE UPDATE, DELETE ON TABLE public.reconciliation_records FROM karixo_runtime;
