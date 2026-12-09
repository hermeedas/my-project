-- Activity-log append path for the RLS boundary (0102 companion).
--
-- Two defects are fixed together:
--
-- 1. The pre-session login-failure marker. user_activity_logs.user_id carries
--    a FK to users.id, so the 'unknown' sentinel used by the OTP and staff
--    login routes could never be stored — every such insert died on the FK
--    and logActivity's catch swallowed it. The audit trail for failed logins
--    was silently empty all along. The column becomes nullable instead:
--    anonymous pre-auth events carry user_id NULL (the FK ignores NULLs),
--    which carries no user data and cannot impersonate a resolved identity.
--
-- 2. Identity-state dependence. A direct runtime INSERT is only allowed by
--    the 0102 policy when the transaction carries a matching RLS identity,
--    so audit rows written from pre-session flows, staff-on-behalf flows or
--    routes that do not enter an identity were silently dropped. The signed,
--    transaction-bound definer function below follows the 0067 financial
--    audit precedent (canonical jsonb_build_array payload — collision-free
--    even for arbitrary metadata) and makes the append independent of the
--    caller's identity state. The signature still proves the write originates
--    from the application server; route-level authorization is unchanged.
--> statement-breakpoint
ALTER TABLE public.user_activity_logs ALTER COLUMN user_id DROP NOT NULL;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_user_activity_self_insert ON public.user_activity_logs;--> statement-breakpoint
CREATE POLICY karixo_user_activity_self_insert ON public.user_activity_logs FOR INSERT TO karixo_runtime
  WITH CHECK (user_id = public.karixo_rls_user_id() OR user_id IS NULL);--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_append_activity_log(
  p_user_id text, p_action text, p_entity_type text, p_entity_id text, p_metadata jsonb,
  p_xid bigint, p_nonce uuid, p_signature text)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_id uuid;
  signed_payload text;
BEGIN
  IF p_action IS NULL OR length(p_action) NOT BETWEEN 1 AND 200
     OR p_entity_type IS NULL OR length(p_entity_type) NOT BETWEEN 1 AND 50
     OR (p_user_id IS NOT NULL AND p_user_id !~ '^[A-Za-z0-9_.:-]{1,64}$')
     OR (p_entity_id IS NOT NULL AND length(p_entity_id) > 512)
     OR (p_metadata IS NOT NULL AND jsonb_typeof(p_metadata) <> 'object')
     OR p_xid IS NULL OR p_xid <> txid_current() OR p_nonce IS NULL
     OR p_signature IS NULL OR p_signature !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'invalid activity log proof' USING ERRCODE='42501';
  END IF;
  signed_payload := jsonb_build_array('karixo.activity.log.v1',p_xid::text,p_nonce::text,
    coalesce(p_user_id,'-'),p_action,p_entity_type,coalesce(p_entity_id,'-'),
    coalesce(p_metadata,'{}'::jsonb))::text;
  IF public.karixo_rls_verify_signature(signed_payload,p_signature) IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'invalid activity log signature' USING ERRCODE='42501';
  END IF;
  INSERT INTO public.user_activity_logs(user_id,action,entity_type,entity_id,metadata)
  VALUES(p_user_id,p_action,p_entity_type,p_entity_id,coalesce(p_metadata,'{}'::jsonb))
  RETURNING id INTO v_id;
  RETURN v_id;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_append_activity_log(text,text,text,text,jsonb,bigint,uuid,text) FROM PUBLIC, authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_append_activity_log(text,text,text,text,jsonb,bigint,uuid,text) TO karixo_runtime;