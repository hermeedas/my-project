-- Transaction-bound, server-signed identity primitive for PostgreSQL RLS.
-- This migration intentionally does NOT enable policies on application tables:
-- each table needs an independently reviewed ownership/participant predicate,
-- and broad RLS activation before all handlers/jobs use the transaction API
-- would break existing workflows or invite unsafe bypass policies.

--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;--> statement-breakpoint
CREATE SCHEMA IF NOT EXISTS karixo_private;--> statement-breakpoint
REVOKE ALL ON SCHEMA karixo_private FROM PUBLIC, karixo_runtime;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS karixo_private.rls_signing_key (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  secret bytea NOT NULL CHECK (octet_length(secret) = 32),
  updated_at timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
REVOKE ALL ON TABLE karixo_private.rls_signing_key FROM PUBLIC, karixo_runtime;--> statement-breakpoint
DO $$
BEGIN
  IF to_regprocedure('public.hmac(bytea,bytea,text)') IS NULL THEN
    RAISE EXCEPTION 'pgcrypto public.hmac(bytea,bytea,text) is required for transaction-bound RLS identity';
  END IF;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_verify_signature(p_payload text, p_signature text)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  secret_value bytea;
  expected_mac bytea;
  supplied_mac bytea;
  difference integer := 0;
  position integer;
BEGIN
  IF p_signature IS NULL OR p_signature !~ '^[0-9a-f]{64}$' THEN RETURN false; END IF;
  SELECT secret INTO secret_value FROM karixo_private.rls_signing_key WHERE singleton = true;
  IF secret_value IS NULL THEN RETURN false; END IF;
  expected_mac := public.hmac(convert_to(p_payload, 'UTF8'), secret_value, 'sha256');
  supplied_mac := decode(p_signature, 'hex');
  IF octet_length(expected_mac) <> 32 OR octet_length(supplied_mac) <> 32 THEN RETURN false; END IF;
  -- Fixed 32-byte loop avoids a prefix timing oracle from text/bytea equality.
  FOR position IN 0..31 LOOP
    difference := difference | (get_byte(expected_mac, position) # get_byte(supplied_mac, position));
  END LOOP;
  RETURN difference = 0;
EXCEPTION WHEN OTHERS THEN
  RETURN false;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_verify_signature(text,text) FROM PUBLIC, karixo_runtime;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_context_ready()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
  SELECT EXISTS (SELECT 1 FROM karixo_private.rls_signing_key WHERE singleton = true AND octet_length(secret) = 32)
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_context_ready() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_context_ready() TO karixo_runtime;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_user_id()
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  proof text[];
  subject text;
  issued_at bigint;
  nonce text;
  proof_xid bigint;
  signature text;
  signed_payload text;
BEGIN
  proof := string_to_array(nullif(current_setting('karixo.rls_identity', true), ''), '|');
  IF proof IS NULL OR cardinality(proof) <> 5 THEN RETURN NULL; END IF;
  subject := proof[1];
  IF subject IS NULL OR length(subject) < 1 OR length(subject) > 255 OR subject ~ '[[:cntrl:]|]' THEN RETURN NULL; END IF;
  IF proof[2] !~ '^[0-9]{1,12}$' OR proof[4] !~ '^[0-9]{1,20}$' OR proof[5] !~ '^[0-9a-f]{64}$' THEN RETURN NULL; END IF;
  issued_at := proof[2]::bigint;
  nonce := proof[3];
  proof_xid := proof[4]::bigint;
  signature := proof[5];
  IF nonce !~ '^[0-9a-fA-F-]{36}$' OR proof_xid <> txid_current() THEN RETURN NULL; END IF;
  -- Freshness is enforced once by the setter. The transaction ID binding
  -- makes replay in another transaction impossible; do not expire a valid
  -- long-running business transaction halfway through its unit of work.
  signed_payload := subject || '|' || issued_at::text || '|' || nonce || '|' || proof_xid::text;
  IF NOT public.karixo_rls_verify_signature(signed_payload, signature) THEN RETURN NULL; END IF;
  RETURN subject;
EXCEPTION WHEN OTHERS THEN
  -- Malformed or unconfigured context must deny access, never become an error
  -- that accidentally encourages callers to retry through an unscoped path.
  RETURN NULL;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_set_user_identity(
  p_subject text, p_issued_at bigint, p_nonce uuid, p_xid bigint, p_signature text
)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  signed_payload text;
BEGIN
  IF p_subject IS NULL OR length(p_subject) < 1 OR length(p_subject) > 255 OR p_subject ~ '[[:cntrl:]|]'
     OR p_nonce IS NULL OR p_xid <> txid_current()
     OR abs(extract(epoch FROM statement_timestamp())::bigint - p_issued_at) > 30
     OR p_signature !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'invalid or stale transaction-bound RLS identity' USING ERRCODE = '42501';
  END IF;
  signed_payload := p_subject || '|' || p_issued_at::text || '|' || p_nonce::text || '|' || p_xid::text;
  IF NOT public.karixo_rls_verify_signature(signed_payload, p_signature) THEN
    RAISE EXCEPTION 'invalid transaction-bound RLS identity signature' USING ERRCODE = '42501';
  END IF;
  PERFORM set_config('karixo.rls_identity', signed_payload || '|' || p_signature, true);
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_user_id() FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_set_user_identity(text,bigint,uuid,bigint,text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_user_id() TO karixo_runtime;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_set_user_identity(text,bigint,uuid,bigint,text) TO karixo_runtime;
