-- Financial audit is append-only evidence. Runtime writes use a signed
-- transaction-bound operation; runtime never reads or edits this table.
--> statement-breakpoint
ALTER TABLE public.financial_audit_logs ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_financial_audit_identity_job_insert ON public.financial_audit_logs;--> statement-breakpoint
DO $identity_audit$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_identity_job') THEN
    EXECUTE 'CREATE POLICY karixo_financial_audit_identity_job_insert ON public.financial_audit_logs FOR INSERT TO karixo_identity_job WITH CHECK (entity_type = ''identity_billing'')';
  END IF;
END
$identity_audit$;--> statement-breakpoint
REVOKE ALL ON TABLE public.financial_audit_logs FROM karixo_runtime;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_append_financial_audit(
  p_id uuid, p_actor_id text, p_actor_role text, p_action text,
  p_entity_type text, p_entity_id text, p_before_state jsonb, p_after_state jsonb,
  p_amount_minor integer, p_currency text, p_reason text, p_metadata jsonb,
  p_nonce uuid, p_xid bigint, p_signature text
)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  active_role text;
  signed_payload text;
BEGIN
  IF p_id IS NULL OR p_actor_id IS NULL OR p_action IS NULL OR length(p_action) NOT BETWEEN 1 AND 200
     OR p_entity_type IS NULL OR length(p_entity_type) NOT BETWEEN 1 AND 50
     OR p_xid IS NULL OR p_xid <> txid_current() OR p_nonce IS NULL
     OR p_signature IS NULL OR p_signature !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'invalid financial audit proof' USING ERRCODE='42501';
  END IF;
  SELECT u.role::text INTO active_role FROM public.users u
   WHERE u.id=p_actor_id AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL;
  IF active_role IS NULL OR (p_actor_role IS NOT NULL AND p_actor_role <> active_role) THEN
    RAISE EXCEPTION 'financial audit actor is not active or role changed' USING ERRCODE='42501';
  END IF;
  signed_payload := jsonb_build_array('karixo.financial.audit.v1',p_xid::text,p_nonce::text,p_id::text,
    p_actor_id,p_actor_role,p_action,p_entity_type,p_entity_id,p_before_state,p_after_state,
    p_amount_minor,p_currency,p_reason,coalesce(p_metadata,'{}'::jsonb))::text;
  IF NOT public.karixo_rls_verify_signature(signed_payload,p_signature) THEN
    RAISE EXCEPTION 'invalid financial audit signature' USING ERRCODE='42501';
  END IF;
  INSERT INTO public.financial_audit_logs(id,actor_id,actor_role,action,entity_type,entity_id,
    before_state,after_state,amount_minor,currency,reason,metadata)
  VALUES (p_id,p_actor_id,p_actor_role,p_action,p_entity_type,p_entity_id,p_before_state,p_after_state,
    p_amount_minor,p_currency,p_reason,coalesce(p_metadata,'{}'::jsonb));
  RETURN p_id;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_append_financial_audit(uuid,text,text,text,text,text,jsonb,jsonb,integer,text,text,jsonb,uuid,bigint,text) FROM PUBLIC, authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_append_financial_audit(uuid,text,text,text,text,text,jsonb,jsonb,integer,text,text,jsonb,uuid,bigint,text) TO karixo_runtime;--> statement-breakpoint
DO $financial_audit_backend$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    REVOKE ALL ON TABLE public.financial_audit_logs FROM karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_append_financial_audit(uuid,text,text,text,text,text,jsonb,jsonb,integer,text,text,jsonb,uuid,bigint,text) TO karixo_backend_api;
  END IF;
END
$financial_audit_backend$;
