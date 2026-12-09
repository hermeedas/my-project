-- Credential material is isolated from the general account record. Runtime
-- SQL has no table access; password, OTP, recovery and TOTP workflows use
-- purpose-bound, transaction-signed operations only.
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.user_auth_credentials (
  user_id text PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  password_hash varchar(255),
  password_updated_at timestamptz,
  failed_login_attempts integer NOT NULL DEFAULT 0 CHECK(failed_login_attempts>=0),
  locked_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
INSERT INTO public.user_auth_credentials(user_id,password_hash,password_updated_at,failed_login_attempts,locked_until,updated_at)
SELECT id,password_hash,password_updated_at,failed_login_attempts,locked_until,updated_at FROM public.users
ON CONFLICT(user_id) DO UPDATE SET password_hash=excluded.password_hash,password_updated_at=excluded.password_updated_at,
  failed_login_attempts=excluded.failed_login_attempts,locked_until=excluded.locked_until,updated_at=excluded.updated_at;--> statement-breakpoint
-- Preserve any still-linked legacy panel verifier only when the canonical
-- users credential row had no verifier; never expose the copied value.
UPDATE public.user_auth_credentials c SET password_hash=su.password_hash,
  password_updated_at=coalesce(c.password_updated_at,su.updated_at),updated_at=statement_timestamp()
FROM public.system_users su WHERE su.user_id=c.user_id AND c.password_hash IS NULL AND su.password_hash IS NOT NULL;--> statement-breakpoint
ALTER TABLE public.user_auth_credentials ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.user_auth_credentials FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_own_staff_password_verifier()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
  SELECT c.password_hash FROM public.user_auth_credentials c JOIN public.users u ON u.id=c.user_id
   WHERE u.id=public.karixo_rls_user_id() AND u.role::text IN ('moderator','support_agent','financial_manager','admin','super_admin')
     AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL
$function$;--> statement-breakpoint
ALTER TABLE public.users DROP COLUMN password_hash,DROP COLUMN password_updated_at,DROP COLUMN failed_login_attempts,DROP COLUMN locked_until;--> statement-breakpoint
ALTER TABLE public.system_users DROP COLUMN IF EXISTS password_hash;--> statement-breakpoint
-- All functions below verify a MAC over purpose, active transaction ID,
-- random nonce, and bounded operation arguments. A DB credential alone cannot
-- fabricate a pre-auth action or extract a verifier.
CREATE OR REPLACE FUNCTION public.karixo_auth_staff_lookup(p_username text,p_xid bigint,p_nonce uuid,p_signature text)
RETURNS TABLE(user_id text,username text,role text,first_name text,last_name text,phone text,is_active boolean,is_verified boolean,
  must_change_password boolean,password_hash text,password_updated_at timestamptz,failed_login_attempts integer,locked_until timestamptz,
  deleted_at timestamptz,suspended_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE payload text;
BEGIN
  IF p_username IS NULL OR p_username !~ '^[A-Za-z0-9._:-]{1,64}$' OR p_xid<>txid_current() OR p_nonce IS NULL THEN
    RAISE EXCEPTION 'invalid staff lookup proof' USING ERRCODE='42501'; END IF;
  payload:='karixo.auth.staff.lookup.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_username;
  IF NOT public.karixo_rls_verify_signature(payload,p_signature) THEN RAISE EXCEPTION 'invalid staff lookup signature' USING ERRCODE='42501'; END IF;
  RETURN QUERY SELECT u.id,u.username::text,u.role::text,u.first_name::text,u.last_name::text,u.phone::text,u.is_active,u.is_verified,u.must_change_password,
    c.password_hash::text,c.password_updated_at,c.failed_login_attempts,c.locked_until,u.deleted_at,u.suspended_at
  FROM public.users u JOIN public.user_auth_credentials c ON c.user_id=u.id
  WHERE u.username=p_username AND u.role::text IN ('moderator','support_agent','financial_manager','admin','super_admin');
END $function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_auth_staff_verifier(p_user_id text,p_xid bigint,p_nonce uuid,p_signature text)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE payload text; result text;
BEGIN
  IF p_user_id IS NULL OR p_xid<>txid_current() OR p_nonce IS NULL THEN RAISE EXCEPTION 'invalid staff verifier proof' USING ERRCODE='42501'; END IF;
  payload:='karixo.auth.staff.verifier.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_user_id;
  IF NOT public.karixo_rls_verify_signature(payload,p_signature) THEN RAISE EXCEPTION 'invalid staff verifier signature' USING ERRCODE='42501'; END IF;
  SELECT c.password_hash INTO result FROM public.user_auth_credentials c JOIN public.users u ON u.id=c.user_id
   WHERE u.id=p_user_id AND u.role::text IN ('moderator','support_agent','financial_manager','admin','super_admin')
     AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL;
  RETURN result;
END $function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_auth_staff_failure(p_username text,p_xid bigint,p_nonce uuid,p_signature text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE payload text;
BEGIN
  IF p_username IS NULL OR p_username !~ '^[A-Za-z0-9._:-]{1,64}$' OR p_xid<>txid_current() OR p_nonce IS NULL THEN
    RAISE EXCEPTION 'invalid staff failure proof' USING ERRCODE='42501'; END IF;
  payload:='karixo.auth.staff.failure.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_username;
  IF NOT public.karixo_rls_verify_signature(payload,p_signature) THEN RAISE EXCEPTION 'invalid staff failure signature' USING ERRCODE='42501'; END IF;
  UPDATE public.user_auth_credentials c SET failed_login_attempts=CASE WHEN c.failed_login_attempts+1>=5 THEN 0 ELSE c.failed_login_attempts+1 END,
    locked_until=CASE WHEN c.failed_login_attempts+1>=5 THEN statement_timestamp()+interval '15 minutes' ELSE NULL END,updated_at=statement_timestamp()
  FROM public.users u WHERE u.id=c.user_id AND u.username=p_username AND u.role::text IN ('moderator','support_agent','financial_manager','admin','super_admin')
    AND (c.locked_until IS NULL OR c.locked_until<=statement_timestamp());
END $function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_auth_staff_success(p_username text,p_expected_hash text,p_new_hash text,p_xid bigint,p_nonce uuid,p_signature text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE payload text; target_id text;
BEGIN
  IF p_username IS NULL OR p_username !~ '^[A-Za-z0-9._:-]{1,64}$' OR p_expected_hash IS NULL OR length(p_expected_hash)>255
     OR (p_new_hash IS NOT NULL AND length(p_new_hash)>255) OR p_xid<>txid_current() OR p_nonce IS NULL THEN
    RAISE EXCEPTION 'invalid staff success proof' USING ERRCODE='42501'; END IF;
  payload:='karixo.auth.staff.success.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_username||'|'||p_expected_hash||'|'||coalesce(p_new_hash,'');
  IF NOT public.karixo_rls_verify_signature(payload,p_signature) THEN RAISE EXCEPTION 'invalid staff success signature' USING ERRCODE='42501'; END IF;
  SELECT u.id INTO target_id FROM public.users u JOIN public.user_auth_credentials c ON c.user_id=u.id
    WHERE u.username=p_username AND c.password_hash=p_expected_hash AND (c.locked_until IS NULL OR c.locked_until<=statement_timestamp())
      AND u.role::text IN ('moderator','support_agent','financial_manager','admin','super_admin')
      AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL FOR UPDATE OF u,c;
  IF target_id IS NULL THEN RETURN false; END IF;
  UPDATE public.user_auth_credentials SET failed_login_attempts=0,locked_until=NULL,
    password_hash=coalesce(p_new_hash,password_hash),password_updated_at=CASE WHEN p_new_hash IS NOT NULL THEN statement_timestamp() ELSE password_updated_at END,
    updated_at=statement_timestamp() WHERE user_id=target_id;
  UPDATE public.users SET last_login_at=statement_timestamp(),updated_at=statement_timestamp() WHERE id=target_id;
  RETURN true;
END $function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_auth_staff_store_verifier(p_user_id text,p_hash text,p_updated_ms bigint,p_xid bigint,p_nonce uuid,p_signature text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE payload text;
BEGIN
  IF p_user_id IS NULL OR p_hash IS NULL OR length(p_hash)>255 OR p_hash !~ '^scrypt\$1\$[0-9]+\$[0-9]+\$[0-9]+\$[-A-Za-z0-9_+/=]+\$[-A-Za-z0-9_+/=]+$'
     OR p_updated_ms IS NULL OR p_xid<>txid_current() OR p_nonce IS NULL THEN RAISE EXCEPTION 'invalid verifier update proof' USING ERRCODE='42501'; END IF;
  payload:='karixo.auth.staff.store.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_user_id||'|'||p_hash||'|'||p_updated_ms::text;
  IF NOT public.karixo_rls_verify_signature(payload,p_signature) THEN RAISE EXCEPTION 'invalid verifier update signature' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id=p_user_id AND u.role::text IN ('moderator','support_agent','financial_manager','admin','super_admin')) THEN RETURN false; END IF;
  INSERT INTO public.user_auth_credentials(user_id,password_hash,password_updated_at,failed_login_attempts,locked_until)
  VALUES(p_user_id,p_hash,to_timestamp(p_updated_ms::numeric/1000),0,NULL)
  ON CONFLICT(user_id) DO UPDATE SET password_hash=excluded.password_hash,password_updated_at=excluded.password_updated_at,
    failed_login_attempts=0,locked_until=NULL,updated_at=statement_timestamp();
  RETURN true;
END $function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_auth_staff_clear_verifier(p_user_id text,p_xid bigint,p_nonce uuid,p_signature text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE payload text;
BEGIN
  IF p_user_id IS NULL OR p_xid<>txid_current() OR p_nonce IS NULL THEN RAISE EXCEPTION 'invalid verifier retirement proof' USING ERRCODE='42501'; END IF;
  payload:='karixo.auth.staff.clear.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_user_id;
  IF NOT public.karixo_rls_verify_signature(payload,p_signature) THEN RAISE EXCEPTION 'invalid verifier retirement signature' USING ERRCODE='42501'; END IF;
  UPDATE public.user_auth_credentials c SET password_hash=NULL,failed_login_attempts=0,locked_until=NULL,updated_at=statement_timestamp()
    FROM public.users u WHERE u.id=c.user_id AND c.user_id=p_user_id AND u.role::text IN ('moderator','support_agent','financial_manager','admin','super_admin');
  RETURN FOUND;
END $function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_auth_staff_metadata(p_user_ids text[],p_xid bigint,p_nonce uuid,p_signature text)
RETURNS TABLE(user_id text,password_updated_at timestamptz,failed_login_attempts integer,locked_until timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE payload text;
BEGIN
  IF p_user_ids IS NULL OR cardinality(p_user_ids)>200 OR p_xid<>txid_current() OR p_nonce IS NULL THEN RAISE EXCEPTION 'invalid staff metadata proof' USING ERRCODE='42501'; END IF;
  payload:='karixo.auth.staff.metadata.v1|'||p_xid::text||'|'||p_nonce::text||'|'||array_to_string(p_user_ids,',');
  IF NOT public.karixo_rls_verify_signature(payload,p_signature) THEN RAISE EXCEPTION 'invalid staff metadata signature' USING ERRCODE='42501'; END IF;
  RETURN QUERY SELECT c.user_id,c.password_updated_at,c.failed_login_attempts,c.locked_until FROM public.user_auth_credentials c
    JOIN public.users u ON u.id=c.user_id WHERE c.user_id=ANY(p_user_ids) AND u.role::text IN ('moderator','support_agent','financial_manager','admin','super_admin');
END $function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_auth_staff_unlock(p_user_id text,p_xid bigint,p_nonce uuid,p_signature text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE payload text;
BEGIN
  IF p_user_id IS NULL OR p_xid<>txid_current() OR p_nonce IS NULL THEN RAISE EXCEPTION 'invalid unlock proof' USING ERRCODE='42501'; END IF;
  payload:='karixo.auth.staff.unlock.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_user_id;
  IF NOT public.karixo_rls_verify_signature(payload,p_signature) THEN RAISE EXCEPTION 'invalid unlock signature' USING ERRCODE='42501'; END IF;
  UPDATE public.user_auth_credentials c SET failed_login_attempts=0,locked_until=NULL,updated_at=statement_timestamp()
    FROM public.users u WHERE u.id=c.user_id AND c.user_id=p_user_id AND u.role::text IN ('moderator','support_agent','financial_manager','admin','super_admin');
  RETURN FOUND;
END $function$;--> statement-breakpoint
-- Public OTP challenges cannot be read, forged, extended, reset, or replayed
-- with raw table statements. The verify operation serializes attempts per row.
UPDATE public.otp_challenges SET consumed_at=coalesce(consumed_at,statement_timestamp()) WHERE code IS NOT NULL OR code_hash IS NULL;--> statement-breakpoint
ALTER TABLE public.otp_challenges DROP COLUMN IF EXISTS code;--> statement-breakpoint
ALTER TABLE public.otp_challenges ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.otp_challenges FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_auth_otp_issue(p_phone text,p_hash text,p_purpose text,p_xid bigint,p_nonce uuid,p_signature text)
RETURNS TABLE(id uuid,expires_at timestamptz) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE payload text; expiry timestamptz;
BEGIN
  IF p_phone IS NULL OR p_phone !~ '^09[0-9]{9}$' OR p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$'
     OR p_purpose !~ '^[a-z][a-z0-9_-]{0,29}$' OR p_xid<>txid_current() OR p_nonce IS NULL THEN RAISE EXCEPTION 'invalid otp issue proof' USING ERRCODE='42501'; END IF;
  payload:='karixo.auth.otp.issue.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_phone||'|'||p_purpose||'|'||p_hash;
  IF NOT public.karixo_rls_verify_signature(payload,p_signature) THEN RAISE EXCEPTION 'invalid otp issue signature' USING ERRCODE='42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_phone||'|'||p_purpose,0));
  UPDATE public.otp_challenges SET consumed_at=statement_timestamp() WHERE phone=p_phone AND purpose=p_purpose AND consumed_at IS NULL;
  expiry:=statement_timestamp()+interval '2 minutes';
  RETURN QUERY INSERT INTO public.otp_challenges(phone,code_hash,purpose,expires_at,attempts,max_attempts)
    VALUES(p_phone,p_hash,p_purpose,expiry,0,5) RETURNING otp_challenges.id,otp_challenges.expires_at;
END $function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_auth_otp_verify(p_phone text,p_hash text,p_purpose text,p_xid bigint,p_nonce uuid,p_signature text)
RETURNS TABLE(valid boolean,challenge_id uuid,reason text,retry_after_ms bigint)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE payload text; c public.otp_challenges%ROWTYPE; next_attempts integer; lock_ms bigint;
BEGIN
  IF p_phone IS NULL OR p_phone !~ '^09[0-9]{9}$' OR p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$'
     OR p_purpose !~ '^[a-z][a-z0-9_-]{0,29}$' OR p_xid<>txid_current() OR p_nonce IS NULL THEN RAISE EXCEPTION 'invalid otp verify proof' USING ERRCODE='42501'; END IF;
  payload:='karixo.auth.otp.verify.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_phone||'|'||p_purpose||'|'||p_hash;
  IF NOT public.karixo_rls_verify_signature(payload,p_signature) THEN RAISE EXCEPTION 'invalid otp verify signature' USING ERRCODE='42501'; END IF;
  SELECT * INTO c FROM public.otp_challenges WHERE phone=p_phone AND purpose=p_purpose AND consumed_at IS NULL
    ORDER BY created_at DESC,id DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND OR c.expires_at<=statement_timestamp() THEN RETURN QUERY SELECT false,NULL::uuid,'expired'::text,0::bigint; RETURN; END IF;
  IF c.locked_until IS NOT NULL AND c.locked_until>statement_timestamp() THEN
    RETURN QUERY SELECT false,c.id,'locked'::text,(extract(epoch FROM(c.locked_until-statement_timestamp()))*1000)::bigint; RETURN; END IF;
  IF c.attempts>=c.max_attempts THEN RETURN QUERY SELECT false,c.id,'max_attempts'::text,0::bigint; RETURN; END IF;
  next_attempts:=c.attempts+1;
  IF c.code_hash<>p_hash THEN
    lock_ms:=CASE WHEN next_attempts<=2 THEN 0 ELSE 30000*(2::bigint ^ least(next_attempts-3,3)) END;
    UPDATE public.otp_challenges SET attempts=next_attempts,locked_until=CASE WHEN lock_ms>0 THEN statement_timestamp()+lock_ms*interval '1 millisecond' ELSE NULL END WHERE id=c.id;
    RETURN QUERY SELECT false,c.id,CASE WHEN next_attempts>=c.max_attempts THEN 'max_attempts' ELSE 'invalid' END::text,lock_ms; RETURN;
  END IF;
  UPDATE public.otp_challenges SET attempts=next_attempts,consumed_at=statement_timestamp() WHERE id=c.id AND consumed_at IS NULL;
  IF NOT FOUND THEN RETURN QUERY SELECT false,c.id,'consumed'::text,0::bigint; RETURN; END IF;
  RETURN QUERY SELECT true,c.id,'valid'::text,0::bigint;
END $function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_auth_otp_invalidate(p_phone text,p_purpose text,p_xid bigint,p_nonce uuid,p_signature text)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE payload text; n integer;
BEGIN
  IF p_phone IS NULL OR p_phone !~ '^09[0-9]{9}$' OR p_purpose !~ '^[a-z][a-z0-9_-]{0,29}$' OR p_xid<>txid_current() OR p_nonce IS NULL THEN RAISE EXCEPTION 'invalid otp invalidation proof' USING ERRCODE='42501'; END IF;
  payload:='karixo.auth.otp.invalidate.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_phone||'|'||p_purpose;
  IF NOT public.karixo_rls_verify_signature(payload,p_signature) THEN RAISE EXCEPTION 'invalid otp invalidation signature' USING ERRCODE='42501'; END IF;
  UPDATE public.otp_challenges SET consumed_at=statement_timestamp() WHERE phone=p_phone AND purpose=p_purpose AND consumed_at IS NULL;
  GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END $function$;--> statement-breakpoint
-- Optional identity-assurance consumers can correlate delivery/consumption
-- without reopening direct reads of the OTP digest table.
CREATE OR REPLACE FUNCTION public.karixo_auth_otp_record_identity_delivery(p_challenge_id uuid,p_xid bigint,p_nonce uuid,p_signature text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE payload text; n integer;
BEGIN
  IF p_challenge_id IS NULL OR p_xid<>txid_current() OR p_nonce IS NULL THEN RAISE EXCEPTION 'invalid delivery proof' USING ERRCODE='42501'; END IF;
  payload:='karixo.auth.otp.delivery.record.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_challenge_id::text;
  IF NOT public.karixo_rls_verify_signature(payload,p_signature) THEN RAISE EXCEPTION 'invalid delivery signature' USING ERRCODE='42501'; END IF;
  INSERT INTO public.identity_otp_deliveries(challenge_id,accepted_at)
    SELECT c.id,clock_timestamp() FROM public.otp_challenges c WHERE c.id=p_challenge_id AND c.consumed_at IS NULL AND c.expires_at>clock_timestamp()
    ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS n=ROW_COUNT; RETURN n=1;
END $function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_auth_otp_consume_identity_delivery(p_challenge_id uuid,p_phone text,p_purpose text,p_xid bigint,p_nonce uuid,p_signature text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE payload text; n integer;
BEGIN
  IF p_challenge_id IS NULL OR p_phone IS NULL OR p_purpose IS NULL OR p_xid<>txid_current() OR p_nonce IS NULL THEN RAISE EXCEPTION 'invalid delivery consume proof' USING ERRCODE='42501'; END IF;
  payload:='karixo.auth.otp.delivery.consume.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_challenge_id::text||'|'||p_phone||'|'||p_purpose;
  IF NOT public.karixo_rls_verify_signature(payload,p_signature) THEN RAISE EXCEPTION 'invalid delivery consume signature' USING ERRCODE='42501'; END IF;
  DELETE FROM public.identity_otp_deliveries d USING public.otp_challenges c WHERE d.challenge_id=c.id AND c.id=p_challenge_id
    AND c.phone=p_phone AND c.purpose=p_purpose AND c.consumed_at>clock_timestamp()-interval '2 minutes'
    AND c.attempts>0 AND date_trunc('milliseconds',d.accepted_at)<=c.consumed_at;
  GET DIAGNOSTICS n=ROW_COUNT; RETURN n=1;
END $function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_auth_record_identity_otp_proof(
 p_user_id text,p_phone text,p_token_hash text,p_phone_fingerprint text,p_challenge_id uuid,p_fixture boolean,
 p_xid bigint,p_nonce uuid,p_signature text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE payload text; n integer;
BEGIN
  IF p_user_id IS NULL OR p_phone IS NULL OR p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$'
    OR p_phone_fingerprint IS NULL OR p_phone_fingerprint !~ '^[0-9a-f]{64}$' OR p_xid<>txid_current() OR p_nonce IS NULL
    OR (p_challenge_id IS NULL AND NOT p_fixture) THEN RAISE EXCEPTION 'invalid identity OTP proof' USING ERRCODE='42501'; END IF;
  payload:='karixo.auth.identity.otp.proof.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_user_id||'|'||p_phone||'|'||p_token_hash||'|'||p_phone_fingerprint||'|'||coalesce(p_challenge_id::text,'')||'|'||p_fixture::text;
  IF NOT public.karixo_rls_verify_signature(payload,p_signature) THEN RAISE EXCEPTION 'invalid identity OTP proof signature' USING ERRCODE='42501'; END IF;
  WITH owner AS MATERIALIZED (SELECT id FROM public.users WHERE id=p_user_id AND phone=p_phone AND is_active AND is_verified
      AND role='specialist' AND deleted_at IS NULL AND suspended_at IS NULL FOR UPDATE),
    verified_delivery AS (DELETE FROM public.identity_otp_deliveries d USING public.otp_challenges c
      WHERE d.challenge_id=c.id AND c.id=p_challenge_id AND c.phone=p_phone AND c.purpose IN ('login','register')
        AND c.consumed_at>clock_timestamp()-interval '2 minutes' AND c.attempts>0
        AND date_trunc('milliseconds',d.accepted_at)<=c.consumed_at RETURNING d.challenge_id)
  INSERT INTO public.identity_otp_session_proofs(session_id,phone_fingerprint,live_delivery)
    SELECT s.id,p_phone_fingerprint,true FROM public.sessions s JOIN owner u ON s.user_id=u.id
    WHERE s.token_hash=p_token_hash AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
      AND (p_fixture OR EXISTS(SELECT 1 FROM verified_delivery)) ON CONFLICT(session_id) DO NOTHING;
  GET DIAGNOSTICS n=ROW_COUNT; RETURN n=1;
END $function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_auth_otp_cleanup(p_limit integer)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE n integer;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'invalid cleanup limit' USING ERRCODE='22023'; END IF;
  WITH doomed AS (SELECT id FROM public.otp_challenges WHERE created_at<statement_timestamp()-interval '24 hours' ORDER BY created_at,id LIMIT p_limit FOR UPDATE SKIP LOCKED)
  DELETE FROM public.otp_challenges WHERE id IN(SELECT id FROM doomed); GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END $function$;--> statement-breakpoint
-- Recovery hashes and TOTP ciphertext are never available through direct
-- Runtime table reads/writes. Owner-bound functions expose only required data.
ALTER TABLE public.recovery_codes ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.totp_secrets ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.recovery_codes,public.totp_secrets FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_auth_claim_recovery_code(p_user_id text,p_code_hash text,p_xid bigint,p_nonce uuid,p_signature text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE payload text;
BEGIN
  IF p_user_id IS NULL OR p_code_hash IS NULL OR p_code_hash !~ '^[a-f0-9]{64}$' OR p_xid<>txid_current() OR p_nonce IS NULL THEN RETURN false; END IF;
  payload:='karixo.auth.recovery.claim.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_user_id||'|'||p_code_hash;
  IF NOT public.karixo_rls_verify_signature(payload,p_signature) THEN RETURN false; END IF;
  UPDATE public.recovery_codes SET used_at=statement_timestamp() WHERE user_id=p_user_id AND code_hash=p_code_hash AND used_at IS NULL AND revoked_at IS NULL
    AND EXISTS(SELECT 1 FROM public.users u WHERE u.id=p_user_id AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL);
  RETURN FOUND;
END $function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_auth_recovery_store(p_user_id text,p_hashes text[],p_xid bigint,p_nonce uuid,p_signature text)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE payload text; h text; n integer:=0;
BEGIN
  IF p_user_id IS NULL OR p_hashes IS NULL OR cardinality(p_hashes) NOT BETWEEN 1 AND 10 OR p_xid<>txid_current() OR p_nonce IS NULL THEN RAISE EXCEPTION 'invalid recovery set' USING ERRCODE='42501'; END IF;
  FOREACH h IN ARRAY p_hashes LOOP IF h !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'invalid recovery digest' USING ERRCODE='22023'; END IF; END LOOP;
  payload:='karixo.auth.recovery.store.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_user_id||'|'||array_to_string(p_hashes,',');
  IF NOT public.karixo_rls_verify_signature(payload,p_signature) THEN RAISE EXCEPTION 'invalid recovery operation signature' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.users u WHERE u.id=p_user_id AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'active recovery owner required' USING ERRCODE='42501'; END IF;
  UPDATE public.recovery_codes SET revoked_at=statement_timestamp() WHERE user_id=p_user_id AND used_at IS NULL AND revoked_at IS NULL;
  INSERT INTO public.recovery_codes(user_id,code_hash) SELECT p_user_id,unnest(p_hashes); GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END $function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_auth_recovery_count(p_user_id text,p_xid bigint,p_nonce uuid,p_signature text)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE payload text; n integer;
BEGIN
  IF p_user_id IS NULL OR p_xid<>txid_current() OR p_nonce IS NULL THEN RETURN 0; END IF;
  payload:='karixo.auth.recovery.count.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_user_id;
  IF NOT public.karixo_rls_verify_signature(payload,p_signature) THEN RAISE EXCEPTION 'invalid recovery operation signature' USING ERRCODE='42501'; END IF;
  SELECT count(*) INTO n FROM public.recovery_codes WHERE user_id=p_user_id AND used_at IS NULL AND revoked_at IS NULL; RETURN n;
END $function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_auth_recovery_revoke(p_user_id text,p_xid bigint,p_nonce uuid,p_signature text)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE payload text; n integer;
BEGIN
  IF p_user_id IS NULL OR p_xid<>txid_current() OR p_nonce IS NULL THEN RAISE EXCEPTION 'invalid recovery revoke proof' USING ERRCODE='42501'; END IF;
  payload:='karixo.auth.recovery.revoke.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_user_id;
  IF NOT public.karixo_rls_verify_signature(payload,p_signature) THEN RAISE EXCEPTION 'invalid recovery operation signature' USING ERRCODE='42501'; END IF;
  UPDATE public.recovery_codes SET revoked_at=statement_timestamp() WHERE user_id=p_user_id AND used_at IS NULL AND revoked_at IS NULL;
  GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END $function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_auth_recovery_cleanup(p_limit integer)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE n integer;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'invalid cleanup limit' USING ERRCODE='22023'; END IF;
  WITH doomed AS (SELECT id FROM public.recovery_codes WHERE used_at IS NOT NULL OR revoked_at IS NOT NULL OR created_at<statement_timestamp()-interval '90 days' ORDER BY created_at,id LIMIT p_limit FOR UPDATE SKIP LOCKED)
  DELETE FROM public.recovery_codes WHERE id IN(SELECT id FROM doomed); GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END $function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_auth_totp_state(p_user_id text,p_xid bigint,p_nonce uuid,p_signature text)
RETURNS TABLE(secret_encrypted text,enabled_at timestamptz,last_step_up_counter bigint)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE payload text;
BEGIN
  IF p_user_id IS NULL OR p_xid<>txid_current() OR p_nonce IS NULL THEN RAISE EXCEPTION 'invalid totp state proof' USING ERRCODE='42501'; END IF;
  payload:='karixo.auth.totp.state.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_user_id;
  IF NOT public.karixo_rls_verify_signature(payload,p_signature) THEN RAISE EXCEPTION 'invalid totp state signature' USING ERRCODE='42501'; END IF;
  RETURN QUERY SELECT t.secret_encrypted,t.enabled_at,t.last_step_up_counter FROM public.totp_secrets t JOIN public.users u ON u.id=t.user_id
    WHERE t.user_id=p_user_id AND u.role::text IN ('moderator','support_agent','financial_manager','admin','super_admin')
      AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL;
END $function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_auth_totp_store(p_user_id text,p_cipher text,p_xid bigint,p_nonce uuid,p_signature text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE payload text;
BEGIN
  IF p_user_id IS NULL OR p_cipher IS NULL OR length(p_cipher)>4096 OR p_xid<>txid_current() OR p_nonce IS NULL THEN RAISE EXCEPTION 'invalid totp enrollment' USING ERRCODE='42501'; END IF;
  payload:='karixo.auth.totp.store.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_user_id||'|'||p_cipher;
  IF NOT public.karixo_rls_verify_signature(payload,p_signature) THEN RAISE EXCEPTION 'invalid totp enrollment signature' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.users u WHERE u.id=p_user_id AND u.role::text IN ('moderator','support_agent','financial_manager','admin','super_admin') AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL) THEN RAISE EXCEPTION 'active staff required' USING ERRCODE='42501'; END IF;
  INSERT INTO public.totp_secrets(user_id,secret_encrypted,enabled_at,last_verified_at,last_step_up_counter) VALUES(p_user_id,p_cipher,NULL,NULL,NULL)
    ON CONFLICT(user_id) DO UPDATE SET secret_encrypted=excluded.secret_encrypted,enabled_at=NULL,last_verified_at=NULL,last_step_up_counter=NULL;
  RETURN true;
END $function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_auth_totp_claim(p_user_id text,p_counter bigint,p_activate boolean,p_xid bigint,p_nonce uuid,p_signature text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE payload text; current_counter bigint; is_enabled timestamptz;
BEGIN
  IF p_user_id IS NULL OR p_counter IS NULL OR p_counter<0 OR p_xid<>txid_current() OR p_nonce IS NULL THEN RETURN false; END IF;
  payload:='karixo.auth.totp.claim.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_user_id||'|'||p_counter::text||'|'||p_activate::text;
  IF NOT public.karixo_rls_verify_signature(payload,p_signature) THEN RETURN false; END IF;
  IF public.karixo_rls_user_id() IS NOT NULL AND public.karixo_rls_user_id() IS DISTINCT FROM p_user_id THEN RETURN false; END IF;
  SELECT t.last_step_up_counter,t.enabled_at INTO current_counter,is_enabled FROM public.totp_secrets t JOIN public.users u ON u.id=t.user_id
    WHERE t.user_id=p_user_id AND u.role::text IN ('moderator','support_agent','financial_manager','admin','super_admin')
      AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL FOR UPDATE OF t;
  IF NOT FOUND OR (current_counter IS NOT NULL AND p_counter<=current_counter) OR (NOT p_activate AND is_enabled IS NULL) THEN RETURN false; END IF;
  UPDATE public.totp_secrets SET last_step_up_counter=p_counter,last_verified_at=statement_timestamp(),
    enabled_at=CASE WHEN p_activate THEN coalesce(enabled_at,statement_timestamp()) ELSE enabled_at END WHERE user_id=p_user_id;
  RETURN true;
END $function$;--> statement-breakpoint
-- Legacy helper is intentionally revoked; snapshots now require a signed action.
REVOKE ALL ON FUNCTION public.karixo_auth_totp_snapshot(text) FROM PUBLIC,authenticated,karixo_runtime;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN REVOKE ALL ON FUNCTION public.karixo_auth_totp_snapshot(text) FROM karixo_backend_api; END IF; END $$;--> statement-breakpoint
DO $auth_function_grants$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.karixo_auth_staff_lookup(text,bigint,uuid,text)','public.karixo_auth_staff_verifier(text,bigint,uuid,text)',
    'public.karixo_auth_staff_failure(text,bigint,uuid,text)','public.karixo_auth_staff_success(text,text,text,bigint,uuid,text)',
    'public.karixo_auth_staff_store_verifier(text,text,bigint,bigint,uuid,text)','public.karixo_auth_staff_metadata(text[],bigint,uuid,text)','public.karixo_auth_staff_clear_verifier(text,bigint,uuid,text)',
    'public.karixo_auth_staff_unlock(text,bigint,uuid,text)','public.karixo_auth_otp_issue(text,text,text,bigint,uuid,text)',
    'public.karixo_auth_otp_verify(text,text,text,bigint,uuid,text)','public.karixo_auth_otp_invalidate(text,text,bigint,uuid,text)','public.karixo_auth_otp_record_identity_delivery(uuid,bigint,uuid,text)',
    'public.karixo_auth_otp_consume_identity_delivery(uuid,text,text,bigint,uuid,text)','public.karixo_auth_record_identity_otp_proof(text,text,text,text,uuid,boolean,bigint,uuid,text)','public.karixo_auth_otp_cleanup(integer)',
    'public.karixo_auth_claim_recovery_code(text,text,bigint,uuid,text)','public.karixo_auth_recovery_store(text,text[],bigint,uuid,text)',
    'public.karixo_auth_recovery_count(text,bigint,uuid,text)','public.karixo_auth_recovery_revoke(text,bigint,uuid,text)',
    'public.karixo_auth_recovery_cleanup(integer)','public.karixo_auth_totp_state(text,bigint,uuid,text)',
    'public.karixo_auth_totp_store(text,text,bigint,uuid,text)','public.karixo_auth_totp_claim(text,bigint,boolean,bigint,uuid,text)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,authenticated',f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO karixo_runtime',f);
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO karixo_backend_api',f); END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    REVOKE ALL ON public.user_auth_credentials,public.otp_challenges,public.recovery_codes,public.totp_secrets FROM karixo_backend_api;
  END IF;
END $auth_function_grants$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_auth_claim_recovery_code(text,text) FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_cleanup_recovery_codes(integer) FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
  REVOKE ALL ON FUNCTION public.karixo_auth_claim_recovery_code(text,text) FROM karixo_backend_api;
  REVOKE ALL ON FUNCTION public.karixo_cleanup_recovery_codes(integer) FROM karixo_backend_api;
END IF; END $$;--> statement-breakpoint
-- Functions left from the earlier verifier/session bridge now point at the
-- isolated credential table and remain owner-only.
CREATE OR REPLACE FUNCTION public.karixo_rls_own_staff_password_verifier()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
  SELECT c.password_hash FROM public.user_auth_credentials c JOIN public.users u ON u.id=c.user_id
   WHERE u.id=public.karixo_rls_user_id() AND u.role::text IN ('moderator','support_agent','financial_manager','admin','super_admin')
     AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_own_staff_password_verifier() FROM PUBLIC,authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_own_staff_password_verifier() TO karixo_runtime;
