-- Signed, transaction-bound definer functions for the pre-authentication
-- window (0102 boundary companion).
--
-- Login/registration runs before any session exists, so there is no RLS
-- identity to scope with. The codebase already solves exactly this for OTP
-- challenges (0078 karixo_auth_otp_issue/verify) and staff password login
-- (0078 karixo_auth_staff_lookup): the app signs a purpose-bound payload with
-- the dedicated DATABASE_RLS_CONTEXT_SECRET, bound to the open transaction's
-- xid and a fresh nonce, and the definer function verifies it before touching
-- protected tables. This migration extends the same primitive to:
--   * account-state lookups by phone / by id (OTP request+verify, recovery
--     code verify, passkey login),
--   * passkey challenge issue/consume (login purpose is unauthenticated;
--     register/step-up use the same signed path),
--   * the post-assertion credential counter write.
-- Every function enforces: input grammar, p_xid = txid_current(), a
-- non-null nonce, and an HMAC-SHA256 signature over a canonical payload that
-- includes every parameter that influences the result (no substitution).
-- A forged, replayed-in-other-transaction, or stale (>30s) proof is refused.

--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_auth_account_state(p_phone text, p_xid bigint, p_nonce uuid, p_signature text)
RETURNS TABLE(id text, phone text, first_name text, last_name text, role text, is_active boolean, is_verified boolean,
  deleted_at timestamptz, suspended_at timestamptz, accepted_terms boolean, terms_version text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE payload text;
BEGIN
  IF p_phone IS NULL OR p_phone !~ '^09[0-9]{9}$' OR p_xid IS NULL OR p_xid <> txid_current() OR p_nonce IS NULL THEN
    RAISE EXCEPTION 'invalid account state proof' USING ERRCODE='42501';
  END IF;
  payload:='karixo.auth.account.state.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_phone;
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'invalid account state signature' USING ERRCODE='42501';
  END IF;
  RETURN QUERY SELECT u.id,u.phone::text,u.first_name::text,u.last_name::text,u.role::text,u.is_active,u.is_verified,
    u.deleted_at,u.suspended_at,u.accepted_terms,u.terms_version::text
  FROM public.users u WHERE u.phone=p_phone;
END $function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_auth_account_state_by_id(p_user_id text, p_xid bigint, p_nonce uuid, p_signature text)
RETURNS TABLE(id text, phone text, first_name text, last_name text, role text, is_active boolean, is_verified boolean,
  deleted_at timestamptz, suspended_at timestamptz, accepted_terms boolean, terms_version text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE payload text;
BEGIN
  IF p_user_id IS NULL OR p_user_id !~ '^[A-Za-z0-9_.:-]{1,64}$' OR p_xid IS NULL OR p_xid <> txid_current() OR p_nonce IS NULL THEN
    RAISE EXCEPTION 'invalid account state proof' USING ERRCODE='42501';
  END IF;
  payload:='karixo.auth.account.state_by_id.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_user_id;
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'invalid account state signature' USING ERRCODE='42501';
  END IF;
  RETURN QUERY SELECT u.id,u.phone::text,u.first_name::text,u.last_name::text,u.role::text,u.is_active,u.is_verified,
    u.deleted_at,u.suspended_at,u.accepted_terms,u.terms_version::text
  FROM public.users u WHERE u.id=p_user_id;
END $function$;--> statement-breakpoint

-- Passkey login: one signed lookup returns the credential (unrevoked only)
-- exactly as the route needs it; the caller still enforces account usability,
-- role eligibility, entry separation and assertion verification in the app.
-- Note: the PostgreSQL regex engine refuses repetition counts above 255, so
-- the grammar bound is 255 (WebAuthn credential ids are far shorter in
-- practice); the app-side check in webauthn-service.ts uses the same bound.
CREATE OR REPLACE FUNCTION public.karixo_auth_webauthn_login_credential(p_credential_id text, p_xid bigint, p_nonce uuid, p_signature text)
RETURNS TABLE(credential_id text, user_id text, public_key text, counter integer, transports jsonb, device_type varchar,
  backed_up boolean, name varchar, revoked_at timestamptz, last_used_at timestamptz, created_at timestamptz, updated_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE payload text;
BEGIN
  IF p_credential_id IS NULL OR p_credential_id !~ '^[A-Za-z0-9_-]{8,255}$' OR p_xid IS NULL OR p_xid <> txid_current() OR p_nonce IS NULL THEN
    RAISE EXCEPTION 'invalid webauthn credential proof' USING ERRCODE='42501';
  END IF;
  payload:='karixo.auth.webauthn.login_credential.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_credential_id;
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'invalid webauthn credential signature' USING ERRCODE='42501';
  END IF;
  RETURN QUERY SELECT c.id,c.user_id,c.public_key::text,c.counter,c.transports,c.device_type,c.backed_up,c.name,
    c.revoked_at,c.last_used_at,c.created_at,c.updated_at
  FROM public.user_webauthn_credentials c WHERE c.id=p_credential_id AND c.revoked_at IS NULL;
END $function$;--> statement-breakpoint

-- Challenge issue/consume for every purpose. The raw challenge never reaches
-- the database — only its SHA-256 hash, as before. Consume is a single atomic
-- UPDATE ... RETURNING (claim-or-nothing), replacing the previous
-- select-then-update pair; a replayed hash can never be claimed twice.
CREATE OR REPLACE FUNCTION public.karixo_auth_webauthn_issue(p_challenge_hash text, p_purpose text, p_user_id text, p_step_up_binding text, p_ttl_ms bigint, p_xid bigint, p_nonce uuid, p_signature text)
RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE
  payload text;
  new_id text;
BEGIN
  IF p_challenge_hash IS NULL OR p_challenge_hash !~ '^[0-9a-f]{64}$'
     OR p_purpose IS NULL OR p_purpose NOT IN ('register','login','stepup')
     OR (p_user_id IS NOT NULL AND p_user_id !~ '^[A-Za-z0-9_.:-]{1,64}$')
     OR (p_step_up_binding IS NOT NULL AND p_step_up_binding !~ '^[0-9a-f]{64}$')
     OR p_ttl_ms IS NULL OR p_ttl_ms < 60000 OR p_ttl_ms > 3600000
     OR p_xid IS NULL OR p_xid <> txid_current() OR p_nonce IS NULL THEN
    RAISE EXCEPTION 'invalid webauthn challenge proof' USING ERRCODE='42501';
  END IF;
  payload:='karixo.auth.webauthn.issue.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_challenge_hash||'|'||p_purpose
    ||'|'||coalesce(p_user_id,'-')||'|'||coalesce(p_step_up_binding,'-')||'|'||p_ttl_ms::text;
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'invalid webauthn challenge signature' USING ERRCODE='42501';
  END IF;
  new_id:='wc_'||gen_random_uuid()::text;
  INSERT INTO public.webauthn_challenges(id,challenge_hash,user_id,purpose,step_up_binding,expires_at)
  VALUES(new_id,p_challenge_hash,p_user_id,p_purpose,p_step_up_binding,clock_timestamp()+make_interval(secs=>p_ttl_ms/1000.0));
  RETURN new_id;
END $function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_auth_webauthn_consume(p_challenge_hash text, p_purpose text, p_user_id text, p_step_up_binding text, p_xid bigint, p_nonce uuid, p_signature text)
RETURNS TABLE(challenge_id text, challenge_hash text, user_id text, purpose text, expires_at timestamptz, consumed_at timestamptz, created_at timestamptz)
-- NOTE: every table column reference below is qualified with the row alias.
-- The RETURNS TABLE output names (challenge_hash, purpose, user_id, …) are
-- plpgsql variables and would otherwise shadow the table columns of the same
-- name, making unqualified references ambiguous (SQLSTATE 42702).
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE
  payload text;
BEGIN
  IF p_challenge_hash IS NULL OR p_challenge_hash !~ '^[0-9a-f]{64}$'
     OR p_purpose IS NULL OR p_purpose NOT IN ('register','login','stepup')
     OR (p_user_id IS NOT NULL AND p_user_id !~ '^[A-Za-z0-9_.:-]{1,64}$')
     OR (p_step_up_binding IS NOT NULL AND p_step_up_binding !~ '^[0-9a-f]{64}$')
     OR p_xid IS NULL OR p_xid <> txid_current() OR p_nonce IS NULL THEN
    RAISE EXCEPTION 'invalid webauthn consume proof' USING ERRCODE='42501';
  END IF;
  payload:='karixo.auth.webauthn.consume.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_challenge_hash||'|'||p_purpose
    ||'|'||coalesce(p_user_id,'-')||'|'||coalesce(p_step_up_binding,'-');
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'invalid webauthn consume signature' USING ERRCODE='42501';
  END IF;
  RETURN QUERY
  WITH claimed AS (
    UPDATE public.webauthn_challenges wc
       SET consumed_at = clock_timestamp()
     WHERE wc.challenge_hash = p_challenge_hash
       AND wc.purpose = p_purpose
       AND wc.consumed_at IS NULL
       AND wc.expires_at > clock_timestamp()
       AND (p_user_id IS NULL OR wc.user_id = p_user_id)
       AND (p_purpose <> 'stepup' OR (p_step_up_binding IS NOT NULL AND wc.step_up_binding = p_step_up_binding))
    RETURNING wc.id,wc.challenge_hash,wc.user_id,wc.purpose,wc.expires_at,wc.consumed_at,wc.created_at
  )
  SELECT c.id,c.challenge_hash::text,c.user_id,c.purpose::text,c.expires_at,c.consumed_at,c.created_at FROM claimed c;
END $function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_auth_webauthn_credential_used(p_credential_id text, p_counter integer, p_xid bigint, p_nonce uuid, p_signature text)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE
  payload text;
  v_rows bigint;
BEGIN
  IF p_credential_id IS NULL OR p_credential_id !~ '^[A-Za-z0-9_-]{8,255}$'
     OR p_counter IS NULL OR p_counter < 0
     OR p_xid IS NULL OR p_xid <> txid_current() OR p_nonce IS NULL THEN
    RAISE EXCEPTION 'invalid webauthn counter proof' USING ERRCODE='42501';
  END IF;
  payload:='karixo.auth.webauthn.credential_used.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_credential_id||'|'||p_counter::text;
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'invalid webauthn counter signature' USING ERRCODE='42501';
  END IF;
  UPDATE public.user_webauthn_credentials
     SET counter = p_counter, last_used_at = clock_timestamp(), updated_at = clock_timestamp()
   WHERE id = p_credential_id AND revoked_at IS NULL;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows = 1;
END $function$;--> statement-breakpoint

-- Pre-verification pending-account scaffolding (OTP request). The phone is
-- not verified yet at this point, so this does NOT enter an RLS identity —
-- it is a purpose-bound signed write of exactly one inert row (role client,
-- is_verified false), conflict-safe on the unique phone.
CREATE OR REPLACE FUNCTION public.karixo_auth_pending_account_create(p_id text, p_phone text, p_xid bigint, p_nonce uuid, p_signature text)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE
  payload text;
  v_rows bigint;
BEGIN
  IF p_id IS NULL OR p_id !~ '^pending_[0-9]{1,20}_[0-9]{1,8}$'
     OR p_phone IS NULL OR p_phone !~ '^09[0-9]{9}$'
     OR p_xid IS NULL OR p_xid <> txid_current() OR p_nonce IS NULL THEN
    RAISE EXCEPTION 'invalid pending account proof' USING ERRCODE='42501';
  END IF;
  payload:='karixo.auth.pending_account.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_id||'|'||p_phone;
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'invalid pending account signature' USING ERRCODE='42501';
  END IF;
  INSERT INTO public.users(id,phone,role,is_active,is_verified)
  VALUES(p_id,p_phone,'client',true,false)
  ON CONFLICT (phone) DO NOTHING;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows = 1;
END $function$;--> statement-breakpoint

-- Function grants: runtime only, mirroring the 0078 auth family. PUBLIC and
-- the NOLOGIN authenticated role are explicitly revoked.
DO $preauth_function_grants$
DECLARE
  fn record;
BEGIN
  FOR fn IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN ('karixo_auth_account_state','karixo_auth_account_state_by_id',
        'karixo_auth_webauthn_login_credential','karixo_auth_webauthn_issue',
        'karixo_auth_webauthn_consume','karixo_auth_webauthn_credential_used',
        'karixo_auth_pending_account_create')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, authenticated', fn.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO karixo_runtime', fn.sig);
  END LOOP;
END
$preauth_function_grants$;