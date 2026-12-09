-- Authenticator material is user-scoped at the database boundary. Login and
-- recovery happen before a session exists, so those paths use narrow functions
-- that reveal only the state needed for the specific authentication attempt.
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_active_staff()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.users u
    WHERE u.id=public.karixo_rls_user_id() AND u.role::text IN
      ('moderator','support_agent','financial_manager','admin','super_admin')
      AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL)
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_active_staff() FROM PUBLIC,authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_active_staff() TO karixo_runtime;--> statement-breakpoint
ALTER TABLE public.recovery_codes ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.totp_secrets ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE public.recovery_codes,public.totp_secrets FROM PUBLIC,authenticated;--> statement-breakpoint
REVOKE ALL ON TABLE public.recovery_codes,public.totp_secrets FROM karixo_runtime;--> statement-breakpoint
GRANT SELECT,INSERT,UPDATE ON TABLE public.recovery_codes TO karixo_runtime;--> statement-breakpoint
GRANT SELECT,INSERT,UPDATE ON TABLE public.totp_secrets TO karixo_runtime;--> statement-breakpoint
DO $account_auth_backend$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    REVOKE ALL ON TABLE public.recovery_codes,public.totp_secrets FROM karixo_backend_api;
    GRANT SELECT,INSERT,UPDATE ON TABLE public.recovery_codes TO karixo_backend_api;
    GRANT SELECT,INSERT,UPDATE ON TABLE public.totp_secrets TO karixo_backend_api;
  END IF;
END
$account_auth_backend$;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_recovery_codes_owner_select ON public.recovery_codes;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_recovery_codes_owner_insert ON public.recovery_codes;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_recovery_codes_owner_update ON public.recovery_codes;--> statement-breakpoint
CREATE POLICY karixo_recovery_codes_owner_select ON public.recovery_codes FOR SELECT TO karixo_runtime
  USING (user_id=public.karixo_rls_user_id() AND EXISTS (SELECT 1 FROM public.users u
    WHERE u.id=user_id AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL));--> statement-breakpoint
CREATE POLICY karixo_recovery_codes_owner_insert ON public.recovery_codes FOR INSERT TO karixo_runtime
  WITH CHECK (user_id=public.karixo_rls_user_id() AND EXISTS (SELECT 1 FROM public.users u
    WHERE u.id=user_id AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL));--> statement-breakpoint
CREATE POLICY karixo_recovery_codes_owner_update ON public.recovery_codes FOR UPDATE TO karixo_runtime
  USING (user_id=public.karixo_rls_user_id() AND EXISTS (SELECT 1 FROM public.users u
    WHERE u.id=user_id AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL))
  WITH CHECK (user_id=public.karixo_rls_user_id() AND EXISTS (SELECT 1 FROM public.users u
    WHERE u.id=user_id AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL));--> statement-breakpoint
DROP POLICY IF EXISTS karixo_totp_secrets_staff_select ON public.totp_secrets;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_totp_secrets_staff_insert ON public.totp_secrets;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_totp_secrets_staff_update ON public.totp_secrets;--> statement-breakpoint
CREATE POLICY karixo_totp_secrets_staff_select ON public.totp_secrets FOR SELECT TO karixo_runtime
  USING (user_id=public.karixo_rls_user_id() AND public.karixo_rls_active_staff());--> statement-breakpoint
CREATE POLICY karixo_totp_secrets_staff_insert ON public.totp_secrets FOR INSERT TO karixo_runtime
  WITH CHECK (user_id=public.karixo_rls_user_id() AND public.karixo_rls_active_staff());--> statement-breakpoint
CREATE POLICY karixo_totp_secrets_staff_update ON public.totp_secrets FOR UPDATE TO karixo_runtime
  USING (user_id=public.karixo_rls_user_id() AND public.karixo_rls_active_staff())
  WITH CHECK (user_id=public.karixo_rls_user_id() AND public.karixo_rls_active_staff());--> statement-breakpoint
DO $account_auth_backend_policies$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    EXECUTE 'CREATE POLICY karixo_recovery_codes_owner_select_backend ON public.recovery_codes FOR SELECT TO karixo_backend_api USING (user_id=public.karixo_rls_user_id() AND EXISTS (SELECT 1 FROM public.users u WHERE u.id=user_id AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL))';
    EXECUTE 'CREATE POLICY karixo_recovery_codes_owner_insert_backend ON public.recovery_codes FOR INSERT TO karixo_backend_api WITH CHECK (user_id=public.karixo_rls_user_id() AND EXISTS (SELECT 1 FROM public.users u WHERE u.id=user_id AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL))';
    EXECUTE 'CREATE POLICY karixo_recovery_codes_owner_update_backend ON public.recovery_codes FOR UPDATE TO karixo_backend_api USING (user_id=public.karixo_rls_user_id() AND EXISTS (SELECT 1 FROM public.users u WHERE u.id=user_id AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL)) WITH CHECK (user_id=public.karixo_rls_user_id() AND EXISTS (SELECT 1 FROM public.users u WHERE u.id=user_id AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL))';
    EXECUTE 'CREATE POLICY karixo_totp_secrets_staff_select_backend ON public.totp_secrets FOR SELECT TO karixo_backend_api USING (user_id=public.karixo_rls_user_id() AND public.karixo_rls_active_staff())';
    EXECUTE 'CREATE POLICY karixo_totp_secrets_staff_insert_backend ON public.totp_secrets FOR INSERT TO karixo_backend_api WITH CHECK (user_id=public.karixo_rls_user_id() AND public.karixo_rls_active_staff())';
    EXECUTE 'CREATE POLICY karixo_totp_secrets_staff_update_backend ON public.totp_secrets FOR UPDATE TO karixo_backend_api USING (user_id=public.karixo_rls_user_id() AND public.karixo_rls_active_staff()) WITH CHECK (user_id=public.karixo_rls_user_id() AND public.karixo_rls_active_staff())';
    GRANT EXECUTE ON FUNCTION public.karixo_rls_active_staff() TO karixo_backend_api;
  END IF;
END
$account_auth_backend_policies$;--> statement-breakpoint
-- Pre-session recovery proof: callers supply only a keyed digest generated by
-- the server. Claim is atomic and reveals no row, digest, or user existence.
CREATE OR REPLACE FUNCTION public.karixo_auth_claim_recovery_code(p_user_id text,p_code_hash text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
BEGIN
  IF p_user_id IS NULL OR p_code_hash IS NULL OR p_code_hash !~ '^[a-f0-9]{64}$'
     OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id=p_user_id AND u.is_active
       AND u.deleted_at IS NULL AND u.suspended_at IS NULL) THEN RETURN false; END IF;
  UPDATE public.recovery_codes SET used_at=statement_timestamp()
   WHERE user_id=p_user_id AND code_hash=p_code_hash AND used_at IS NULL AND revoked_at IS NULL;
  RETURN FOUND;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_auth_claim_recovery_code(text,text) FROM PUBLIC,authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_auth_claim_recovery_code(text,text) TO karixo_runtime;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_cleanup_recovery_codes(p_limit integer)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
DECLARE deleted_count integer;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'invalid cleanup limit' USING ERRCODE='22023'; END IF;
  WITH batch AS (
    SELECT id FROM public.recovery_codes
     WHERE (used_at IS NOT NULL OR revoked_at IS NOT NULL)
        OR created_at < statement_timestamp()-interval '90 days'
     ORDER BY created_at,id LIMIT p_limit FOR UPDATE SKIP LOCKED
  ) DELETE FROM public.recovery_codes WHERE id IN (SELECT id FROM batch);
  GET DIAGNOSTICS deleted_count=ROW_COUNT;
  RETURN deleted_count;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_cleanup_recovery_codes(integer) FROM PUBLIC,authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_cleanup_recovery_codes(integer) TO karixo_runtime;--> statement-breakpoint
-- Login checks TOTP before session creation. Return only encrypted ciphertext
-- and enrollment state, and only for a live staff identity. The encryption key
-- remains exclusively in the application secret store.
CREATE OR REPLACE FUNCTION public.karixo_auth_totp_snapshot(p_user_id text)
RETURNS TABLE(secret_encrypted text,enabled_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
  SELECT t.secret_encrypted,t.enabled_at FROM public.totp_secrets t
   JOIN public.users u ON u.id=t.user_id
   WHERE t.user_id=p_user_id AND u.role::text IN ('moderator','support_agent','financial_manager','admin','super_admin')
     AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_auth_totp_snapshot(text) FROM PUBLIC,authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_auth_totp_snapshot(text) TO karixo_runtime;
