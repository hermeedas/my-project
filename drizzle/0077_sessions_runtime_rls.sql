-- Session tokens are bearer credentials. The runtime may read only non-token
-- metadata for the current account and may mutate only revocation/last-used
-- timestamps. All pre-session token operations are narrowly scoped functions.
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_account_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id=public.karixo_rls_user_id()
    AND u.role::text IN ('admin','super_admin') AND u.is_active
    AND u.deleted_at IS NULL AND u.suspended_at IS NULL)
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_account_admin() FROM PUBLIC,authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_account_admin() TO karixo_runtime;--> statement-breakpoint
ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE public.sessions FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
GRANT SELECT (id,user_id,created_at,last_used_at,expires_at,revoked_at,ip_address,user_agent)
  ON TABLE public.sessions TO karixo_runtime;--> statement-breakpoint
GRANT UPDATE (last_used_at,revoked_at) ON TABLE public.sessions TO karixo_runtime;--> statement-breakpoint
DO $sessions_backend_acl$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    REVOKE ALL ON TABLE public.sessions FROM karixo_backend_api;
    GRANT SELECT (id,user_id,created_at,last_used_at,expires_at,revoked_at,ip_address,user_agent)
      ON TABLE public.sessions TO karixo_backend_api;
    GRANT UPDATE (last_used_at,revoked_at) ON TABLE public.sessions TO karixo_backend_api;
  END IF;
END
$sessions_backend_acl$;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_sessions_owner_select ON public.sessions;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_sessions_owner_update ON public.sessions;--> statement-breakpoint
CREATE POLICY karixo_sessions_owner_select ON public.sessions FOR SELECT TO karixo_runtime
  USING (user_id=public.karixo_rls_user_id() OR public.karixo_rls_account_admin());--> statement-breakpoint
CREATE POLICY karixo_sessions_owner_update ON public.sessions FOR UPDATE TO karixo_runtime
  USING (user_id=public.karixo_rls_user_id() OR public.karixo_rls_account_admin())
  WITH CHECK (user_id=public.karixo_rls_user_id() OR public.karixo_rls_account_admin());--> statement-breakpoint
DO $sessions_backend_policies$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    EXECUTE 'CREATE POLICY karixo_sessions_owner_select_backend ON public.sessions FOR SELECT TO karixo_backend_api USING (user_id=public.karixo_rls_user_id() OR public.karixo_rls_account_admin())';
    EXECUTE 'CREATE POLICY karixo_sessions_owner_update_backend ON public.sessions FOR UPDATE TO karixo_backend_api USING (user_id=public.karixo_rls_user_id() OR public.karixo_rls_account_admin()) WITH CHECK (user_id=public.karixo_rls_user_id() OR public.karixo_rls_account_admin())';
    GRANT EXECUTE ON FUNCTION public.karixo_rls_account_admin() TO karixo_backend_api;
  END IF;
END
$sessions_backend_policies$;--> statement-breakpoint
-- A session can be created only with a fresh, transaction-bound signature from
-- the application server. The signer is the existing dedicated RLS identity
-- secret; arbitrary SQL clients/runtime queries cannot mint sessions.
CREATE OR REPLACE FUNCTION public.karixo_auth_create_session(
  p_id text,p_user_id text,p_token_hash text,p_expires_at_ms bigint,p_ip_address text,p_user_agent text,
  p_xid bigint,p_nonce uuid,p_signature text
)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
DECLARE signed_payload text;
BEGIN
  IF p_id IS NULL OR length(p_id) NOT BETWEEN 1 AND 255 OR p_user_id IS NULL OR length(p_user_id) NOT BETWEEN 1 AND 255
     OR p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' OR p_expires_at_ms IS NULL
     OR p_expires_at_ms <= (extract(epoch FROM statement_timestamp())*1000)::bigint
     OR p_expires_at_ms > (extract(epoch FROM statement_timestamp()+interval '8 days')*1000)::bigint
     OR p_xid IS NULL OR p_xid<>txid_current() OR p_nonce IS NULL
     OR p_signature IS NULL OR p_signature !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'invalid session creation proof' USING ERRCODE='42501';
  END IF;
  signed_payload:='karixo.auth.session.create.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_id||'|'||p_user_id||'|'||p_token_hash||'|'||p_expires_at_ms::text;
  IF NOT public.karixo_rls_verify_signature(signed_payload,p_signature) THEN
    RAISE EXCEPTION 'invalid session creation signature' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id=p_user_id AND u.is_active
    AND u.deleted_at IS NULL AND u.suspended_at IS NULL) THEN
    RAISE EXCEPTION 'account cannot create session' USING ERRCODE='42501';
  END IF;
  INSERT INTO public.sessions(id,user_id,token_hash,expires_at,ip_address,user_agent)
  VALUES(p_id,p_user_id,p_token_hash,to_timestamp(p_expires_at_ms::numeric/1000),p_ip_address,p_user_agent);
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_auth_create_session(text,text,text,bigint,text,text,bigint,uuid,text) FROM PUBLIC,authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_auth_create_session(text,text,text,bigint,text,text,bigint,uuid,text) TO karixo_runtime;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_auth_revoke_session(p_token_hash text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN RETURN false; END IF;
  UPDATE public.sessions SET revoked_at=statement_timestamp()
   WHERE token_hash=p_token_hash AND revoked_at IS NULL;
  RETURN FOUND;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_auth_revoke_session(text) FROM PUBLIC,authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_auth_revoke_session(text) TO karixo_runtime;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_auth_rotate_session(
  p_old_token_hash text,p_id text,p_token_hash text,p_expires_at_ms bigint,p_ip_address text,p_user_agent text,
  p_xid bigint,p_nonce uuid,p_signature text
)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
DECLARE signed_payload text; owner_id text;
BEGIN
  IF p_old_token_hash IS NULL OR p_old_token_hash !~ '^[0-9a-f]{64}$' OR p_id IS NULL
     OR p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' OR p_expires_at_ms IS NULL
     OR p_expires_at_ms <= (extract(epoch FROM statement_timestamp())*1000)::bigint
     OR p_expires_at_ms > (extract(epoch FROM statement_timestamp()+interval '8 days')*1000)::bigint
     OR p_xid IS NULL OR p_xid<>txid_current() OR p_nonce IS NULL OR p_signature IS NULL
     OR p_signature !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'invalid session rotation proof' USING ERRCODE='42501';
  END IF;
  signed_payload:='karixo.auth.session.rotate.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_old_token_hash||'|'||p_id||'|'||p_token_hash||'|'||p_expires_at_ms::text;
  IF NOT public.karixo_rls_verify_signature(signed_payload,p_signature) THEN
    RAISE EXCEPTION 'invalid session rotation signature' USING ERRCODE='42501';
  END IF;
  SELECT s.user_id INTO owner_id FROM public.sessions s WHERE s.token_hash=p_old_token_hash
    AND s.revoked_at IS NULL AND s.expires_at>statement_timestamp() FOR UPDATE;
  IF owner_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id=owner_id AND u.is_active
    AND u.deleted_at IS NULL AND u.suspended_at IS NULL) THEN RETURN false; END IF;
  UPDATE public.sessions SET revoked_at=statement_timestamp() WHERE token_hash=p_old_token_hash AND revoked_at IS NULL;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO public.sessions(id,user_id,token_hash,expires_at,ip_address,user_agent)
  VALUES(p_id,owner_id,p_token_hash,to_timestamp(p_expires_at_ms::numeric/1000),p_ip_address,p_user_agent);
  RETURN true;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_auth_rotate_session(text,text,text,bigint,text,text,bigint,uuid,text) FROM PUBLIC,authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_auth_rotate_session(text,text,text,bigint,text,text,bigint,uuid,text) TO karixo_runtime;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_session_matches_token(p_session_id text,p_token_hash text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.sessions s WHERE s.id=p_session_id
    AND s.user_id=public.karixo_rls_user_id() AND s.token_hash=p_token_hash)
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_session_matches_token(text,text) FROM PUBLIC,authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_session_matches_token(text,text) TO karixo_runtime;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_session_id_for_token(p_token_hash text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
  SELECT s.id FROM public.sessions s WHERE s.token_hash=p_token_hash
    AND s.user_id=public.karixo_rls_user_id() AND s.revoked_at IS NULL AND s.expires_at>statement_timestamp()
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_session_id_for_token(text) FROM PUBLIC,authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_session_id_for_token(text) TO karixo_runtime;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_cleanup_expired_sessions(p_cutoff timestamptz,p_limit integer)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
DECLARE deleted_count integer;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000 OR p_cutoff IS NULL OR p_cutoff>statement_timestamp() THEN
    RAISE EXCEPTION 'invalid session cleanup bounds' USING ERRCODE='22023';
  END IF;
  WITH batch AS (
    SELECT id FROM public.sessions WHERE expires_at<p_cutoff
    ORDER BY expires_at,id LIMIT p_limit FOR UPDATE SKIP LOCKED
  ) DELETE FROM public.sessions WHERE id IN (SELECT id FROM batch);
  GET DIAGNOSTICS deleted_count=ROW_COUNT;
  RETURN deleted_count;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_cleanup_expired_sessions(timestamptz,integer) FROM PUBLIC,authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_cleanup_expired_sessions(timestamptz,integer) TO karixo_runtime;
