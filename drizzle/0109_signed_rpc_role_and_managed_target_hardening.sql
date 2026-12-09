-- Forward-only hardening for shared HMAC verification, identity-job locking,
-- and the managed-target ACL contract. Do not amend already-applied migrations.
--> statement-breakpoint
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
  -- PostgreSQL boolean expressions are three-valued. A NULL payload used to
  -- make hmac()/the comparison NULL, allowing callers' IF NOT checks to fall
  -- through. This verifier now returns a total, strict boolean for all inputs.
  IF p_payload IS NULL OR p_signature IS NULL OR p_signature !~ '^[0-9a-f]{64}$' THEN
    RETURN false;
  END IF;
  SELECT secret INTO secret_value
    FROM karixo_private.rls_signing_key
   WHERE singleton = true;
  IF secret_value IS NULL OR octet_length(secret_value) <> 32 THEN
    RETURN false;
  END IF;

  expected_mac := public.hmac(convert_to(p_payload, 'UTF8'), secret_value, 'sha256');
  supplied_mac := decode(p_signature, 'hex');
  IF expected_mac IS NULL OR supplied_mac IS NULL
     OR octet_length(expected_mac) <> 32 OR octet_length(supplied_mac) <> 32 THEN
    RETURN false;
  END IF;

  -- Fixed 32-byte loop avoids a prefix timing oracle.
  FOR position IN 0..31 LOOP
    difference := difference | (get_byte(expected_mac, position) # get_byte(supplied_mac, position));
  END LOOP;
  RETURN COALESCE(difference = 0, false);
EXCEPTION WHEN OTHERS THEN
  RETURN false;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_verify_signature(text,text) FROM PUBLIC, authenticated, karixo_runtime;--> statement-breakpoint

-- Restate the setter with explicit NULL-safe guards as well as the now-strict
-- verifier. The migration owner remains the only function owner; the runtime
-- receives only the reviewed setter capability.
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
  IF public.karixo_rls_verify_signature(signed_payload, p_signature) IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'invalid transaction-bound RLS identity signature' USING ERRCODE = '42501';
  END IF;
  PERFORM set_config('karixo.rls_identity', signed_payload || '|' || p_signature, true);
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_set_user_identity(text,bigint,uuid,bigint,text) FROM PUBLIC, authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_set_user_identity(text,bigint,uuid,bigint,text) TO karixo_runtime;--> statement-breakpoint

-- Identity billing needs a stable row lock but must not be able to update a
-- user's primary key. The RPC is fixed-purpose: it locks only an active,
-- verified specialist whose live session/profile match the processing invoice.
CREATE OR REPLACE FUNCTION public.karixo_identity_job_lock_subject(
  p_invoice_id uuid,
  p_user_id text,
  p_session_id text,
  p_subject_role_epoch integer,
  p_profile_version integer
)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_locked boolean;
  v_profile_version integer;
  v_profile_state text;
BEGIN
  IF p_invoice_id IS NULL OR p_user_id IS NULL OR p_user_id !~ '^[A-Za-z0-9_.:-]{1,64}$'
     OR p_session_id IS NULL OR p_subject_role_epoch IS NULL OR p_profile_version IS NULL
     OR p_profile_version < 1 THEN
    RETURN false;
  END IF;

  -- Lock the subject first. A new identity-pilot account may not have a
  -- profile row yet; profile creation then happens under this same subject
  -- lock, with the initial version defined as one.
  SELECT true INTO v_locked
    FROM public.identity_invoices i
    JOIN public.users u ON u.id = i.user_id
    JOIN public.sessions s ON s.id = i.session_id AND s.user_id = u.id
   WHERE i.id = p_invoice_id
     AND i.user_id = p_user_id
     AND i.session_id = p_session_id
     AND i.status = 'PROCESSING'
     AND i.paid_at IS NOT NULL
     AND i.expires_at > clock_timestamp()
     AND i.profile_version = p_profile_version
     AND s.revoked_at IS NULL
     AND s.expires_at > clock_timestamp()
     AND u.is_active AND u.is_verified
     AND u.deleted_at IS NULL AND u.suspended_at IS NULL
     AND u.role::text = 'specialist'
     AND u.identity_role_epoch = p_subject_role_epoch
   FOR UPDATE OF u;

  IF NOT COALESCE(v_locked, false) THEN
    RETURN false;
  END IF;

  SELECT p.version,p.state INTO v_profile_version,v_profile_state
    FROM public.identity_profiles p
   WHERE p.user_id = p_user_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN p_profile_version = 1;
  END IF;
  RETURN v_profile_version = p_profile_version AND v_profile_state <> 'CHANGE_REVIEW';
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_identity_job_lock_subject(uuid,text,text,integer,integer) FROM PUBLIC;--> statement-breakpoint
DO $identity_job_lock_grants$
DECLARE
  r text;
  column_row record;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated','karixo_runtime','karixo_backend_api','karixo_worker'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname=r) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.karixo_identity_job_lock_subject(uuid,text,text,integer,integer) FROM %I',r);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_identity_job') THEN
    GRANT EXECUTE ON FUNCTION public.karixo_identity_job_lock_subject(uuid,text,text,integer,integer) TO karixo_identity_job;
    REVOKE UPDATE ON TABLE public.users FROM karixo_identity_job;
    FOR column_row IN SELECT attname FROM pg_catalog.pg_attribute
      WHERE attrelid='public.users'::regclass AND attnum>0 AND NOT attisdropped LOOP
      EXECUTE format('REVOKE UPDATE (%I) ON TABLE public.users FROM karixo_identity_job',column_row.attname);
    END LOOP;
    DROP POLICY IF EXISTS karixo_users_identity_job_update ON public.users;
    DROP POLICY IF EXISTS karixo_users_identity_job_select ON public.users;
    CREATE POLICY karixo_users_identity_job_select ON public.users FOR SELECT TO karixo_identity_job USING (true);
  END IF;
END
$identity_job_lock_grants$;--> statement-breakpoint

-- Normalize the marker's pre-existing ACL, if any, before granting its narrow
-- read lanes. Only the migration owner may retain write/ownership privileges.
DO $managed_target_acl$
DECLARE
  acl_grantee record;
  column_row record;
  principal text;
  schema_oid oid;
  schema_owner oid;
  marker_oid oid;
  marker_owner oid;
  singleton_att smallint;
BEGIN
  SELECT oid, nspowner INTO schema_oid, schema_owner
    FROM pg_catalog.pg_namespace WHERE nspname='karixo_ops';
  SELECT c.oid, c.relowner INTO marker_oid, marker_owner
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='karixo_ops' AND c.relname='managed_target' AND c.relkind='r';

  IF schema_oid IS NULL OR schema_owner <> (SELECT oid FROM pg_catalog.pg_roles WHERE rolname=current_user)
     OR marker_oid IS NULL OR marker_owner <> (SELECT oid FROM pg_catalog.pg_roles WHERE rolname=current_user) THEN
    RAISE EXCEPTION 'MANAGED_TARGET_OWNER_MISMATCH';
  END IF;

  SELECT attnum INTO singleton_att FROM pg_catalog.pg_attribute
   WHERE attrelid=marker_oid AND attname='singleton' AND NOT attisdropped;
  IF (SELECT count(*) FROM pg_catalog.pg_attribute WHERE attrelid=marker_oid AND attnum>0 AND NOT attisdropped) <> 3
     OR singleton_att IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid=marker_oid AND attname='singleton' AND atttypid='boolean'::regtype AND attnotnull AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid=marker_oid AND attname='target_id' AND atttypid='uuid'::regtype AND attnotnull AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid=marker_oid AND attname='database_oid' AND atttypid='oid'::regtype AND attnotnull AND NOT attisdropped)
     OR (SELECT count(*) FROM pg_catalog.pg_constraint WHERE conrelid=marker_oid AND contype IN ('p','c')) <> 2
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid=marker_oid AND contype='p' AND conkey=ARRAY[singleton_att]::smallint[] AND convalidated)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid=marker_oid AND contype='c' AND pg_get_constraintdef(oid,true)='CHECK (singleton)' AND convalidated)
     OR (SELECT count(*) FROM pg_catalog.pg_index WHERE indrelid=marker_oid) <> 1
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid=marker_oid AND NOT tgisinternal)
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_policy WHERE polrelid=marker_oid)
     OR (SELECT relrowsecurity OR relforcerowsecurity FROM pg_catalog.pg_class WHERE oid=marker_oid)
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_attrdef WHERE adrelid=marker_oid AND adnum<>singleton_att)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attrdef d WHERE d.adrelid=marker_oid AND d.adnum=singleton_att AND pg_get_expr(d.adbin,d.adrelid)='true') THEN
    RAISE EXCEPTION 'MANAGED_TARGET_TABLE_CONTRACT_MISMATCH';
  END IF;

  -- Remove every pre-existing non-owner schema/table/column grant, including
  -- grants to custom roles not known to this migration. CASCADE also removes
  -- any delegated privileges based on the old grant option.
  FOR acl_grantee IN
    SELECT DISTINCT a.grantee
      FROM pg_catalog.pg_namespace n
      CROSS JOIN LATERAL pg_catalog.aclexplode(coalesce(n.nspacl,pg_catalog.acldefault('n',n.nspowner))) a
     WHERE n.oid=schema_oid AND a.grantee<>schema_owner
    UNION
    SELECT DISTINCT a.grantee
      FROM pg_catalog.pg_class c
      CROSS JOIN LATERAL pg_catalog.aclexplode(coalesce(c.relacl,pg_catalog.acldefault('r',c.relowner))) a
     WHERE c.oid=marker_oid AND a.grantee<>marker_owner
    UNION
    SELECT DISTINCT a.grantee
      FROM pg_catalog.pg_attribute att
      CROSS JOIN LATERAL pg_catalog.aclexplode(att.attacl) a
     WHERE att.attrelid=marker_oid AND att.attnum>0 AND NOT att.attisdropped AND a.grantee<>marker_owner
  LOOP
    IF acl_grantee.grantee=0 THEN
      principal := 'PUBLIC';
    ELSE
      SELECT quote_ident(rolname) INTO principal FROM pg_catalog.pg_roles WHERE oid=acl_grantee.grantee;
      IF principal IS NULL THEN CONTINUE; END IF;
    END IF;
    EXECUTE format('REVOKE ALL PRIVILEGES ON SCHEMA karixo_ops FROM %s CASCADE',principal);
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE karixo_ops.managed_target FROM %s CASCADE',principal);
    FOR column_row IN SELECT attname FROM pg_catalog.pg_attribute WHERE attrelid=marker_oid AND attnum>0 AND NOT attisdropped LOOP
      EXECUTE format('REVOKE SELECT (%I) ON TABLE karixo_ops.managed_target FROM %s CASCADE',column_row.attname,principal);
      EXECUTE format('REVOKE INSERT (%I) ON TABLE karixo_ops.managed_target FROM %s CASCADE',column_row.attname,principal);
      EXECUTE format('REVOKE UPDATE (%I) ON TABLE karixo_ops.managed_target FROM %s CASCADE',column_row.attname,principal);
      EXECUTE format('REVOKE REFERENCES (%I) ON TABLE karixo_ops.managed_target FROM %s CASCADE',column_row.attname,principal);
    END LOOP;
  END LOOP;

  REVOKE ALL ON SCHEMA karixo_ops FROM PUBLIC;
  REVOKE ALL ON TABLE karixo_ops.managed_target FROM PUBLIC;
  GRANT USAGE ON SCHEMA karixo_ops TO karixo_runtime;
  GRANT SELECT (singleton,target_id,database_oid) ON TABLE karixo_ops.managed_target TO karixo_runtime;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_worker') THEN
    GRANT USAGE ON SCHEMA karixo_ops TO karixo_worker;
    GRANT SELECT (singleton,target_id,database_oid) ON TABLE karixo_ops.managed_target TO karixo_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_identity_job') THEN
    GRANT USAGE ON SCHEMA karixo_ops TO karixo_identity_job;
    GRANT SELECT (singleton,target_id,database_oid) ON TABLE karixo_ops.managed_target TO karixo_identity_job;
  END IF;
END
$managed_target_acl$;
