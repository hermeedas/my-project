-- Transactional nonce consumption for signed SECURITY DEFINER actions.
-- Duplicate proofs are rejected while the consumption row remains in the
-- transaction. COMMIT clears the rows; ROLLBACK (including to a SAVEPOINT before
-- consumption) also removes them, so the proof may be accepted again in that
-- still-live XID. A full transaction rollback ends that XID; a later transaction
-- rejects the old proof because its txid_current() differs.
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_consume_signed_proof(
  p_xid bigint, p_nonce uuid, p_signature text
)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  temp_owner oid;
  inserted_rows integer;
BEGIN
  IF p_xid IS NULL OR p_nonce IS NULL OR p_signature IS NULL
     OR p_signature !~ '^[0-9a-f]{64}$'
     OR p_xid IS DISTINCT FROM txid_current() THEN
    RETURN false;
  END IF;

  -- The per-backend temp table is emptied on commit. Its inserts are ordinary
  -- transactional writes, so rollback (including ROLLBACK TO SAVEPOINT) removes
  -- consumption performed after the rollback point. This is not a durable/global
  -- nonce ledger. The owner check prevents a caller-created shadow from disabling
  -- duplicate detection.
  IF to_regclass('pg_temp.karixo_rls_signed_nonce_use') IS NULL THEN
    EXECUTE 'CREATE TEMP TABLE pg_temp.karixo_rls_signed_nonce_use (' ||
      'transaction_id bigint NOT NULL, nonce uuid NOT NULL, ' ||
      'PRIMARY KEY (transaction_id, nonce)) ON COMMIT DELETE ROWS';
  END IF;

  SELECT c.relowner INTO temp_owner
    FROM pg_catalog.pg_class c
   WHERE c.oid = to_regclass('pg_temp.karixo_rls_signed_nonce_use')
     AND c.relkind = 'r';
  IF temp_owner IS DISTINCT FROM (SELECT oid FROM pg_catalog.pg_roles WHERE rolname=current_user) THEN
    RETURN false;
  END IF;

  INSERT INTO pg_temp.karixo_rls_signed_nonce_use(transaction_id,nonce)
  VALUES (p_xid,p_nonce)
  ON CONFLICT (transaction_id,nonce) DO NOTHING;
  GET DIAGNOSTICS inserted_rows = ROW_COUNT;
  RETURN inserted_rows = 1;
EXCEPTION WHEN OTHERS THEN
  RETURN false;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_consume_signed_proof(bigint,uuid,text) FROM PUBLIC;--> statement-breakpoint
DO $block$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['authenticated','karixo_runtime','karixo_backend_api','karixo_worker','karixo_identity_job'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname=role_name) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.karixo_rls_consume_signed_proof(bigint,uuid,text) FROM %I',role_name);
    END IF;
  END LOOP;
END
$block$;--> statement-breakpoint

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
  now_seconds bigint;
BEGIN
  now_seconds := extract(epoch FROM statement_timestamp())::bigint;
  IF p_subject IS NULL OR length(p_subject) < 1 OR length(p_subject) > 255
     OR p_subject ~ '[[:cntrl:]|]'
     OR p_issued_at IS NULL OR p_nonce IS NULL OR p_xid IS NULL
     OR p_xid IS DISTINCT FROM txid_current()
     OR p_issued_at < now_seconds - 30 OR p_issued_at > now_seconds + 30
     OR p_signature IS NULL OR p_signature !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'invalid or stale transaction-bound RLS identity' USING ERRCODE = '42501';
  END IF;
  signed_payload := p_subject || '|' || p_issued_at::text || '|' || p_nonce::text || '|' || p_xid::text;
  IF public.karixo_rls_verify_signature(signed_payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'invalid transaction-bound RLS identity signature' USING ERRCODE = '42501';
  END IF;
  PERFORM set_config('karixo.rls_identity', signed_payload || '|' || p_signature, true);
END
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.karixo_rls_create_notification(
  p_id uuid, p_user_id text, p_type public.notification_type, p_title text,
  p_body text, p_link text, p_metadata jsonb, p_operation text,
  p_nonce uuid, p_xid bigint, p_signature text
)
RETURNS SETOF public.notifications
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  actor_id text;
  signed_payload text;
BEGIN
  IF p_operation NOT IN ('chat_message','request_lifecycle','review_event','offer_event',
      'payment_event','withdrawal_event','ticket_event','ticket_routing_system','agent_matchmaking')
     OR p_id IS NULL OR p_user_id IS NULL OR p_user_id = '' OR p_title IS NULL
     OR p_nonce IS NULL OR p_xid IS NULL OR p_xid <> txid_current()
     OR p_signature IS NULL OR p_signature !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'invalid notification operation proof' USING ERRCODE='42501';
  END IF;
  actor_id := public.karixo_rls_user_id();
  IF actor_id IS NULL AND p_operation <> 'ticket_routing_system' THEN
    RAISE EXCEPTION 'notification operation requires a verified user or explicit ticket system operation' USING ERRCODE='42501';
  END IF;
  IF actor_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.users u WHERE u.id=actor_id AND u.is_active
      AND u.deleted_at IS NULL AND u.suspended_at IS NULL
  ) THEN
    RAISE EXCEPTION 'notification actor is not active' USING ERRCODE='42501';
  END IF;
  signed_payload := jsonb_build_array('karixo.notification.v1',p_xid::text,p_nonce::text,p_id::text,
    p_user_id,p_type::text,p_title,p_body,p_link,coalesce(p_metadata,'{}'::jsonb),p_operation)::text;
  IF public.karixo_rls_verify_signature(signed_payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'invalid notification operation signature' USING ERRCODE='42501';
  END IF;
  RETURN QUERY INSERT INTO public.notifications(id,user_id,type,title,body,link,metadata)
    VALUES (p_id,p_user_id,p_type,p_title,p_body,p_link,coalesce(p_metadata,'{}'::jsonb))
    RETURNING *;
END
$function$;--> statement-breakpoint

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
  IF public.karixo_rls_verify_signature(signed_payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'invalid financial audit signature' USING ERRCODE='42501';
  END IF;
  INSERT INTO public.financial_audit_logs(id,actor_id,actor_role,action,entity_type,entity_id,
    before_state,after_state,amount_minor,currency,reason,metadata)
  VALUES (p_id,p_actor_id,p_actor_role,p_action,p_entity_type,p_entity_id,p_before_state,p_after_state,
    p_amount_minor,p_currency,p_reason,coalesce(p_metadata,'{}'::jsonb));
  RETURN p_id;
END
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.karixo_rls_authorize_payment_mutation(
  p_payment_id text,p_operation text,p_xid bigint,p_nonce uuid,p_signature text
)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE payload text;
BEGIN
  IF p_payment_id IS NULL OR length(p_payment_id) NOT BETWEEN 1 AND 255 OR p_payment_id ~ '[|[:cntrl:]]'
     OR p_operation NOT IN ('provider_outcome','capture','refund_start','refund_finish')
     OR p_xid IS NULL OR p_xid <> txid_current() OR p_nonce IS NULL
     OR p_signature IS NULL OR p_signature !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'invalid payment mutation proof' USING ERRCODE='42501';
  END IF;
  payload := jsonb_build_array('karixo.payment.mutation.v1',p_xid::text,p_nonce::text,p_payment_id,p_operation)::text;
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'invalid payment mutation signature' USING ERRCODE='42501';
  END IF;
  IF p_operation IN ('refund_start','refund_finish') THEN
    IF NOT public.karixo_rls_finance_staff() THEN RAISE EXCEPTION 'finance staff required' USING ERRCODE='42501'; END IF;
  ELSIF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id=public.karixo_rls_user_id()
      AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL) THEN
    RAISE EXCEPTION 'active payment actor required' USING ERRCODE='42501';
  END IF;
  PERFORM set_config('karixo.payment_mutation',jsonb_build_array('karixo.payment.mutation.v1',p_xid::text,
    p_nonce::text,p_payment_id,p_operation,p_signature)::text,true);
END
$function$;--> statement-breakpoint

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
  IF public.karixo_rls_verify_signature(signed_payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN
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
  IF public.karixo_rls_verify_signature(signed_payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN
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
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'invalid staff lookup signature' USING ERRCODE='42501'; END IF;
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
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'invalid staff verifier signature' USING ERRCODE='42501'; END IF;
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
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'invalid staff failure signature' USING ERRCODE='42501'; END IF;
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
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'invalid staff success signature' USING ERRCODE='42501'; END IF;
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
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'invalid verifier update signature' USING ERRCODE='42501'; END IF;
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
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'invalid verifier retirement signature' USING ERRCODE='42501'; END IF;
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
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'invalid staff metadata signature' USING ERRCODE='42501'; END IF;
  RETURN QUERY SELECT c.user_id,c.password_updated_at,c.failed_login_attempts,c.locked_until FROM public.user_auth_credentials c
    JOIN public.users u ON u.id=c.user_id WHERE c.user_id=ANY(p_user_ids) AND u.role::text IN ('moderator','support_agent','financial_manager','admin','super_admin');
END $function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.karixo_auth_staff_unlock(p_user_id text,p_xid bigint,p_nonce uuid,p_signature text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE payload text;
BEGIN
  IF p_user_id IS NULL OR p_xid<>txid_current() OR p_nonce IS NULL THEN RAISE EXCEPTION 'invalid unlock proof' USING ERRCODE='42501'; END IF;
  payload:='karixo.auth.staff.unlock.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_user_id;
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'invalid unlock signature' USING ERRCODE='42501'; END IF;
  UPDATE public.user_auth_credentials c SET failed_login_attempts=0,locked_until=NULL,updated_at=statement_timestamp()
    FROM public.users u WHERE u.id=c.user_id AND c.user_id=p_user_id AND u.role::text IN ('moderator','support_agent','financial_manager','admin','super_admin');
  RETURN FOUND;
END $function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.karixo_auth_otp_issue(p_phone text,p_hash text,p_purpose text,p_xid bigint,p_nonce uuid,p_signature text)
RETURNS TABLE(id uuid,expires_at timestamptz) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE payload text; expiry timestamptz;
BEGIN
  IF p_phone IS NULL OR p_phone !~ '^09[0-9]{9}$' OR p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$'
     OR p_purpose !~ '^[a-z][a-z0-9_-]{0,29}$' OR p_xid<>txid_current() OR p_nonce IS NULL THEN RAISE EXCEPTION 'invalid otp issue proof' USING ERRCODE='42501'; END IF;
  payload:='karixo.auth.otp.issue.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_phone||'|'||p_purpose||'|'||p_hash;
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'invalid otp issue signature' USING ERRCODE='42501'; END IF;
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
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'invalid otp verify signature' USING ERRCODE='42501'; END IF;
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
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'invalid otp invalidation signature' USING ERRCODE='42501'; END IF;
  UPDATE public.otp_challenges SET consumed_at=statement_timestamp() WHERE phone=p_phone AND purpose=p_purpose AND consumed_at IS NULL;
  GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END $function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.karixo_auth_otp_record_identity_delivery(p_challenge_id uuid,p_xid bigint,p_nonce uuid,p_signature text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE payload text; n integer;
BEGIN
  IF p_challenge_id IS NULL OR p_xid<>txid_current() OR p_nonce IS NULL THEN RAISE EXCEPTION 'invalid delivery proof' USING ERRCODE='42501'; END IF;
  payload:='karixo.auth.otp.delivery.record.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_challenge_id::text;
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'invalid delivery signature' USING ERRCODE='42501'; END IF;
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
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'invalid delivery consume signature' USING ERRCODE='42501'; END IF;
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
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'invalid identity OTP proof signature' USING ERRCODE='42501'; END IF;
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

CREATE OR REPLACE FUNCTION public.karixo_auth_claim_recovery_code(p_user_id text,p_code_hash text,p_xid bigint,p_nonce uuid,p_signature text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE payload text;
BEGIN
  IF p_user_id IS NULL OR p_code_hash IS NULL OR p_code_hash !~ '^[a-f0-9]{64}$' OR p_xid<>txid_current() OR p_nonce IS NULL THEN RETURN false; END IF;
  payload:='karixo.auth.recovery.claim.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_user_id||'|'||p_code_hash;
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN RETURN false; END IF;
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
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'invalid recovery operation signature' USING ERRCODE='42501'; END IF;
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
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'invalid recovery operation signature' USING ERRCODE='42501'; END IF;
  SELECT count(*) INTO n FROM public.recovery_codes WHERE user_id=p_user_id AND used_at IS NULL AND revoked_at IS NULL; RETURN n;
END $function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.karixo_auth_recovery_revoke(p_user_id text,p_xid bigint,p_nonce uuid,p_signature text)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE payload text; n integer;
BEGIN
  IF p_user_id IS NULL OR p_xid<>txid_current() OR p_nonce IS NULL THEN RAISE EXCEPTION 'invalid recovery revoke proof' USING ERRCODE='42501'; END IF;
  payload:='karixo.auth.recovery.revoke.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_user_id;
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'invalid recovery operation signature' USING ERRCODE='42501'; END IF;
  UPDATE public.recovery_codes SET revoked_at=statement_timestamp() WHERE user_id=p_user_id AND used_at IS NULL AND revoked_at IS NULL;
  GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END $function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.karixo_auth_totp_state(p_user_id text,p_xid bigint,p_nonce uuid,p_signature text)
RETURNS TABLE(secret_encrypted text,enabled_at timestamptz,last_step_up_counter bigint)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE payload text;
BEGIN
  IF p_user_id IS NULL OR p_xid<>txid_current() OR p_nonce IS NULL THEN RAISE EXCEPTION 'invalid totp state proof' USING ERRCODE='42501'; END IF;
  payload:='karixo.auth.totp.state.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_user_id;
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'invalid totp state signature' USING ERRCODE='42501'; END IF;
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
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'invalid totp enrollment signature' USING ERRCODE='42501'; END IF;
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
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN RETURN false; END IF;
  IF public.karixo_rls_user_id() IS NOT NULL AND public.karixo_rls_user_id() IS DISTINCT FROM p_user_id THEN RETURN false; END IF;
  SELECT t.last_step_up_counter,t.enabled_at INTO current_counter,is_enabled FROM public.totp_secrets t JOIN public.users u ON u.id=t.user_id
    WHERE t.user_id=p_user_id AND u.role::text IN ('moderator','support_agent','financial_manager','admin','super_admin')
      AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL FOR UPDATE OF t;
  IF NOT FOUND OR (current_counter IS NOT NULL AND p_counter<=current_counter) OR (NOT p_activate AND is_enabled IS NULL) THEN RETURN false; END IF;
  UPDATE public.totp_secrets SET last_step_up_counter=p_counter,last_verified_at=statement_timestamp(),
    enabled_at=CASE WHEN p_activate THEN coalesce(enabled_at,statement_timestamp()) ELSE enabled_at END WHERE user_id=p_user_id;
  RETURN true;
END $function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.karixo_profile_create_specialist(p_user_id text,p_xid bigint,p_nonce uuid,p_signature text)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE payload text; profile_id text;
BEGIN
  IF p_user_id IS NULL OR length(p_user_id) NOT BETWEEN 1 AND 255 OR p_xid<>txid_current() OR p_nonce IS NULL THEN
    RAISE EXCEPTION 'invalid specialist profile creation proof' USING ERRCODE='42501'; END IF;
  payload:='karixo.profile.specialist.create.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_user_id;
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'invalid specialist profile creation signature' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.users u WHERE u.id=p_user_id AND u.role::text='specialist' AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL) THEN
    RAISE EXCEPTION 'active specialist required' USING ERRCODE='42501'; END IF;
  profile_id:='spc_'||left(p_user_id,251);
  INSERT INTO public.specialist_profiles(id,user_id) VALUES(profile_id,p_user_id) ON CONFLICT(user_id) DO NOTHING;
  SELECT id INTO profile_id FROM public.specialist_profiles WHERE user_id=p_user_id;
  INSERT INTO public.specialist_private_profiles(specialist_id) VALUES(profile_id) ON CONFLICT(specialist_id) DO NOTHING;
  RETURN profile_id;
END
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.karixo_profile_recompute_review_stats(p_specialist_id text,p_xid bigint,p_nonce uuid,p_signature text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE payload text; agg record;
BEGIN
  IF p_specialist_id IS NULL OR p_xid<>txid_current() OR p_nonce IS NULL OR public.karixo_rls_user_id() IS NULL THEN
    RAISE EXCEPTION 'invalid specialist review aggregate proof' USING ERRCODE='42501'; END IF;
  payload:='karixo.profile.review.aggregate.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_specialist_id||'|'||public.karixo_rls_user_id();
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'invalid specialist review aggregate signature' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.reviews r WHERE r.specialist_id=p_specialist_id AND r.reviewer_id=public.karixo_rls_user_id()) THEN RETURN false; END IF;
  SELECT coalesce(avg(r.rating),0)::numeric AS rating,count(*)::integer AS total INTO agg FROM public.reviews r WHERE r.specialist_id=p_specialist_id;
  UPDATE public.specialist_profiles sp SET rating=agg.rating,total_reviews=agg.total,
    trust_score=least(100,round(agg.rating*15+least(sp.completed_jobs,200)::numeric/2+least(agg.total,100)::numeric/2)::integer),updated_at=statement_timestamp()
    WHERE sp.id=p_specialist_id;
  RETURN FOUND;
END
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.karixo_profile_store_completion(p_specialist_id text,p_score integer,p_xid bigint,p_nonce uuid,p_signature text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE payload text;
BEGIN
  IF p_specialist_id IS NULL OR p_score NOT BETWEEN 0 AND 100 OR p_xid<>txid_current() OR p_nonce IS NULL THEN
    RAISE EXCEPTION 'invalid specialist completion proof' USING ERRCODE='42501'; END IF;
  payload:='karixo.profile.completion.store.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_specialist_id||'|'||p_score::text;
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'invalid specialist completion signature' USING ERRCODE='42501'; END IF;
  UPDATE public.specialist_private_profiles spp SET profile_completion_score=p_score,updated_at=statement_timestamp()
    WHERE spp.specialist_id=p_specialist_id AND EXISTS(
      SELECT 1 FROM public.specialist_profiles sp WHERE sp.id=spp.specialist_id
        AND (sp.user_id=public.karixo_rls_user_id() OR public.karixo_rls_active_staff())
    );
  RETURN FOUND;
END
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.karixo_profile_apply_identity_review(p_specialist_id text,p_status text,p_level text,p_reviewed_at timestamptz,p_xid bigint,p_nonce uuid,p_signature text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE payload text;
BEGIN
  IF p_specialist_id IS NULL OR p_status NOT IN ('pending','approved','rejected')
     OR p_level NOT IN ('BASIC','VERIFIED','PROFESSIONALLY_VERIFIED') OR p_xid<>txid_current() OR p_nonce IS NULL
     OR NOT public.karixo_rls_active_staff() THEN RAISE EXCEPTION 'invalid specialist identity review proof' USING ERRCODE='42501'; END IF;
  payload:='karixo.profile.identity.review.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_specialist_id||'|'||p_status||'|'||p_level||'|'||coalesce((extract(epoch FROM p_reviewed_at)*1000)::bigint::text,'');
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'invalid specialist identity review signature' USING ERRCODE='42501'; END IF;
  UPDATE public.specialist_profiles SET verification_status=p_status::public.verification_status,verification_level=p_level::public.verification_level,
    updated_at=statement_timestamp() WHERE id=p_specialist_id;
  UPDATE public.specialist_private_profiles SET verification_level_updated_at=statement_timestamp(),
    last_verification_at=p_reviewed_at,updated_at=statement_timestamp() WHERE specialist_id=p_specialist_id;
  RETURN FOUND;
END
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.karixo_rls_ticket_auto_assign(
  p_ticket_id uuid,p_agent_id text,p_xid bigint,p_nonce uuid,p_signature text
)
RETURNS TABLE(id uuid,assigned_to text,assigned_at timestamptz,status text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE actor text; payload text; t public.tickets%ROWTYPE; now_at timestamptz; previous_proof text;
BEGIN
  actor:=public.karixo_rls_user_id();
  IF actor IS NULL THEN RAISE EXCEPTION 'ticket routing identity required' USING ERRCODE='42501'; END IF;
  IF p_xid<>txid_current() THEN RAISE EXCEPTION 'ticket routing transaction mismatch' USING ERRCODE='42501'; END IF;
  payload:='karixo-ticket-auto-assign|'||p_ticket_id::text||'|'||coalesce(p_agent_id,'')||'|'||p_xid::text||'|'||p_nonce::text;
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'invalid ticket routing signature' USING ERRCODE='42501'; END IF;
  SELECT * INTO t FROM public.tickets WHERE tickets.id=p_ticket_id FOR UPDATE;
  IF NOT FOUND OR (t.user_id<>actor AND NOT public.karixo_rls_has_permission('support.tickets.manage'))
    OR t.assigned_to IS NOT NULL OR t.status::text NOT IN ('open','in_progress') THEN RETURN; END IF;
  IF p_agent_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.users u WHERE u.id=p_agent_id
    AND u.role::text IN ('support_agent','admin','super_admin') AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL) THEN
    RAISE EXCEPTION 'ticket routing target is not eligible' USING ERRCODE='42501';
  END IF;
  IF p_agent_id IS NULL THEN RETURN; END IF;
  now_at:=clock_timestamp();
  previous_proof:=current_setting('karixo.ticket_auto_assign',true);
  PERFORM set_config('karixo.ticket_auto_assign',payload||'|'||p_signature,true);
  UPDATE public.tickets SET assigned_to=p_agent_id,assigned_at=now_at,status='in_progress',updated_at=now_at WHERE tickets.id=p_ticket_id;
  PERFORM set_config('karixo.ticket_auto_assign',coalesce(previous_proof,''),true);
  INSERT INTO public.ticket_events(ticket_id,actor_id,actor_role,type,from_value,to_value,note,visibility,created_at)
    VALUES (p_ticket_id,NULL,NULL,'assigned',t.assigned_to,p_agent_id,'ارجاع خودکار بر اساس بار کاری کارشناسان','staff',now_at);
  RETURN QUERY SELECT tickets.id,tickets.assigned_to,tickets.assigned_at,tickets.status::text
    FROM public.tickets WHERE tickets.id=p_ticket_id;
END
$function$;--> statement-breakpoint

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
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN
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
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'invalid account state signature' USING ERRCODE='42501';
  END IF;
  RETURN QUERY SELECT u.id,u.phone::text,u.first_name::text,u.last_name::text,u.role::text,u.is_active,u.is_verified,
    u.deleted_at,u.suspended_at,u.accepted_terms,u.terms_version::text
  FROM public.users u WHERE u.id=p_user_id;
END $function$;--> statement-breakpoint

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
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'invalid webauthn credential signature' USING ERRCODE='42501';
  END IF;
  RETURN QUERY SELECT c.id,c.user_id,c.public_key::text,c.counter,c.transports,c.device_type,c.backed_up,c.name,
    c.revoked_at,c.last_used_at,c.created_at,c.updated_at
  FROM public.user_webauthn_credentials c WHERE c.id=p_credential_id AND c.revoked_at IS NULL;
END $function$;--> statement-breakpoint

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
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN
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
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN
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
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'invalid webauthn counter signature' USING ERRCODE='42501';
  END IF;
  UPDATE public.user_webauthn_credentials
     SET counter = p_counter, last_used_at = clock_timestamp(), updated_at = clock_timestamp()
   WHERE id = p_credential_id AND revoked_at IS NULL;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows = 1;
END $function$;--> statement-breakpoint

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
  IF public.karixo_rls_verify_signature(payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'invalid pending account signature' USING ERRCODE='42501';
  END IF;
  INSERT INTO public.users(id,phone,role,is_active,is_verified)
  VALUES(p_id,p_phone,'client',true,false)
  ON CONFLICT (phone) DO NOTHING;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows = 1;
END $function$;--> statement-breakpoint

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
  IF public.karixo_rls_verify_signature(signed_payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'invalid session revocation signature' USING ERRCODE='42501';
  END IF;
  UPDATE public.sessions SET revoked_at=statement_timestamp()
   WHERE user_id=p_user_id AND revoked_at IS NULL;
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  RETURN v_rows;
END
$function$;--> statement-breakpoint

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
  IF public.karixo_rls_verify_signature(signed_payload,p_signature) IS DISTINCT FROM TRUE OR
     public.karixo_rls_consume_signed_proof(p_xid,p_nonce,p_signature) IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'invalid activity log signature' USING ERRCODE='42501';
  END IF;
  INSERT INTO public.user_activity_logs(user_id,action,entity_type,entity_id,metadata)
  VALUES(p_user_id,p_action,p_entity_type,p_entity_id,coalesce(p_metadata,'{}'::jsonb))
  RETURNING id INTO v_id;
  RETURN v_id;
END
$function$;--> statement-breakpoint
