-- Signed, transaction-bound definer function for "force logout everywhere".
--
-- sessions has been RLS-protected since 0077 and karixo_runtime holds only a
-- column-level UPDATE (last_used_at, revoked_at) behind the owner/admin
-- policies. A direct UPDATE ... WHERE user_id=$1 therefore depends on the
-- caller's RLS identity: without one (or for a different user than the
-- identity subject) the statement silently matches zero rows — a forced
-- logout that appears to succeed but does nothing.
--
-- This migration adds the missing member of the 0077 signed-session family
-- (create/rotate/revoke-one): a purpose-bound, xid+nonce+HMAC signed revoke
-- of every active session of exactly one user id. The signature proves the
-- call originates from the application server holding
-- DATABASE_RLS_CONTEXT_SECRET; route-level staff/self authorization is still
-- enforced before the call (admin permission guards or the account's own
-- verified session), exactly as for the other session RPCs.
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_auth_revoke_all_user_sessions(p_user_id text, p_xid bigint, p_nonce uuid, p_signature text)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
DECLARE signed_payload text; v_rows integer;
BEGIN
  IF p_user_id IS NULL OR p_user_id !~ '^[A-Za-z0-9_.:-]{1,64}$'
     OR p_xid IS NULL OR p_xid<>txid_current() OR p_nonce IS NULL
     OR p_signature IS NULL OR p_signature !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'invalid session revocation proof' USING ERRCODE='42501';
  END IF;
  signed_payload:='karixo.auth.session.revoke_all.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_user_id;
  IF public.karixo_rls_verify_signature(signed_payload,p_signature) IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'invalid session revocation signature' USING ERRCODE='42501';
  END IF;
  UPDATE public.sessions SET revoked_at=statement_timestamp()
   WHERE user_id=p_user_id AND revoked_at IS NULL;
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  RETURN v_rows;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_auth_revoke_all_user_sessions(text,bigint,uuid,text) FROM PUBLIC,authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_auth_revoke_all_user_sessions(text,bigint,uuid,text) TO karixo_runtime;