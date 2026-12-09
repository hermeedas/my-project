-- Approved, enrolled staging only. Apply manually after 0109 and the pending 0053/0054 identity schema patches.
-- Separate NOLOGIN group; grant only to the private identity job login. The job
-- never gets the Zibal merchant key, tariff writes, or generic Worker rights.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='karixo_identity_job' AND NOT (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb)) THEN
    RAISE EXCEPTION 'safe private identity group required';
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname IN ('anon','authenticated','karixo_backend_api','karixo_worker') AND
    (pg_has_role(oid,'karixo_identity_job','MEMBER') OR pg_has_role('karixo_identity_job',oid,'MEMBER'))) THEN
    RAISE EXCEPTION 'identity job group must be isolated';
  END IF;
END $$;
GRANT USAGE ON SCHEMA public,karixo_ops TO karixo_identity_job;
GRANT SELECT (singleton,target_id,database_oid) ON karixo_ops.managed_target TO karixo_identity_job;
GRANT SELECT(id,phone,role,identity_role_epoch,is_active,is_verified,deleted_at,suspended_at) ON users TO karixo_identity_job;
-- The billing job must lock the selected account while validating the
-- invoice/session fence, but must never receive UPDATE on users.id. Migration
-- 0109 provides a fixed SECURITY DEFINER row-lock RPC and grants it only to
-- this isolated group; direct row visibility remains SELECT-only.
REVOKE UPDATE ON TABLE public.users FROM karixo_identity_job;
REVOKE UPDATE (id) ON TABLE public.users FROM karixo_identity_job;
DROP POLICY IF EXISTS karixo_users_identity_job_select ON public.users;
CREATE POLICY karixo_users_identity_job_select ON public.users FOR SELECT TO karixo_identity_job USING (true);
DROP POLICY IF EXISTS karixo_users_identity_job_update ON public.users;
GRANT EXECUTE ON FUNCTION public.karixo_identity_job_lock_subject(uuid,text,text,integer,integer) TO karixo_identity_job;
GRANT SELECT(id,user_id,token_hash,revoked_at,expires_at) ON sessions TO karixo_identity_job;
-- 0077 enables row security on sessions for runtime/backend only. The private
-- job must still verify that the invoice's session is a live session of the
-- subject; without this policy the column grant above silently matches no row.
-- Only unexpired, unrevoked sessions are visible, and the column grant keeps
-- every other session field unreadable.
DROP POLICY IF EXISTS karixo_sessions_identity_job_select ON public.sessions;
CREATE POLICY karixo_sessions_identity_job_select ON public.sessions FOR SELECT TO karixo_identity_job
  USING (revoked_at IS NULL AND expires_at > clock_timestamp());
GRANT SELECT ON identity_otp_session_proofs TO karixo_identity_job;
GRANT SELECT,INSERT,UPDATE ON identity_profiles,identity_verification_cases,identity_verification_steps TO karixo_identity_job;
GRANT SELECT,INSERT,DELETE ON identity_attempt_budget TO karixo_identity_job;
GRANT INSERT ON identity_provider_requests,identity_provider_results,identity_audit_logs TO karixo_identity_job;
GRANT USAGE ON SEQUENCE identity_audit_logs_id_seq TO karixo_identity_job;
GRANT SELECT(singleton,execution_enabled),UPDATE(worker_seen_at) ON identity_billing_control TO karixo_identity_job;
GRANT SELECT ON identity_invoices,identity_invoice_items TO karixo_identity_job;
GRANT UPDATE(status,payload,case_id,changed_at,finished_at) ON identity_invoices TO karixo_identity_job;
GRANT UPDATE(status,dispatched_at,completed_at,actual_cost,refund_status) ON identity_invoice_items TO karixo_identity_job;
GRANT INSERT(actor_id,action,entity_type,entity_id,currency,amount_minor,metadata) ON financial_audit_logs TO karixo_identity_job;
-- 0067 attaches the matching RLS INSERT policy only when this group already
-- exists, so the documented late-enrollment order must create it here; the
-- column grant alone would be refused by row-level security.
DROP POLICY IF EXISTS karixo_financial_audit_identity_job_insert ON public.financial_audit_logs;
CREATE POLICY karixo_financial_audit_identity_job_insert ON public.financial_audit_logs
  FOR INSERT TO karixo_identity_job WITH CHECK (entity_type='identity_billing');
COMMIT;
