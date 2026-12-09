-- Appeals can contain account restrictions, identity context, and private
-- evidence. Keep reads owner/admin scoped and make submissions an atomic,
-- owner-bound, append-only operation at the database boundary.
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_appeal_target_visible(
  p_related_type text,p_related_id text,p_user_id text
)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
  SELECT p_user_id=public.karixo_rls_user_id()
    AND EXISTS(SELECT 1 FROM public.users u WHERE u.id=p_user_id AND u.is_active
      AND u.deleted_at IS NULL AND u.suspended_at IS NULL AND u.role::text IN ('client','specialist'))
    AND CASE lower(replace(coalesce(p_related_type,''),'_',''))
      WHEN 'booking' THEN EXISTS(
        SELECT 1 FROM public.bookings b WHERE b.id::text=p_related_id
          AND (b.user_id=p_user_id OR EXISTS(SELECT 1 FROM public.specialist_profiles sp
            WHERE sp.id=b.specialist_id AND sp.user_id=p_user_id))
      )
      WHEN 'bookingid' THEN EXISTS(
        SELECT 1 FROM public.bookings b WHERE b.id::text=p_related_id
          AND (b.user_id=p_user_id OR EXISTS(SELECT 1 FROM public.specialist_profiles sp
            WHERE sp.id=b.specialist_id AND sp.user_id=p_user_id))
      )
      WHEN 'verification' THEN EXISTS(
        SELECT 1 FROM public.verification_documents d JOIN public.specialist_profiles sp ON sp.id=d.specialist_id
        WHERE d.id::text=p_related_id AND sp.user_id=p_user_id
      )
      WHEN 'verificationid' THEN EXISTS(
        SELECT 1 FROM public.verification_documents d JOIN public.specialist_profiles sp ON sp.id=d.specialist_id
        WHERE d.id::text=p_related_id AND sp.user_id=p_user_id
      )
      WHEN 'restriction' THEN p_related_id=p_user_id
      WHEN 'accountrestriction' THEN p_related_id=p_user_id
      ELSE false
    END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_appeal_target_visible(text,text,text) FROM PUBLIC,authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_appeal_target_visible(text,text,text) TO karixo_runtime;--> statement-breakpoint
DO $appeal_target_backend$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    GRANT EXECUTE ON FUNCTION public.karixo_rls_appeal_target_visible(text,text,text) TO karixo_backend_api;
  END IF;
END
$appeal_target_backend$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.karixo_rls_appeal_write_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE actor text; actor_role text; lock_key bigint; effective_role text;
BEGIN
  effective_role:=nullif(current_setting('role',true),'none');
  IF effective_role IS NULL OR effective_role='' THEN effective_role:=session_user; END IF;
  IF effective_role NOT IN ('karixo_runtime','karixo_backend_api') THEN
    RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'appeals are append-only through the application roles' USING ERRCODE='42501'; END IF;
  actor:=public.karixo_rls_user_id();
  IF actor IS NULL OR NEW.user_id IS DISTINCT FROM actor THEN
    RAISE EXCEPTION 'appeal owner must be the verified caller' USING ERRCODE='42501';
  END IF;
  SELECT u.role::text INTO actor_role FROM public.users u
    WHERE u.id=actor AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL
      AND u.role::text IN ('client','specialist');
  IF actor_role IS NULL THEN RAISE EXCEPTION 'active customer or specialist required' USING ERRCODE='42501'; END IF;
  IF NEW.status::text<>'PENDING' OR NEW.specialist_id IS NOT NULL OR NEW.client_id IS NOT NULL
    OR NEW.reviewed_by IS NOT NULL OR NEW.reviewed_at IS NOT NULL OR NEW.resolution IS NOT NULL
    OR NEW.resolution_reason IS NOT NULL THEN
    RAISE EXCEPTION 'invalid initial appeal state' USING ERRCODE='42501';
  END IF;
  IF NEW.related_id IS NULL OR length(NEW.related_id) NOT BETWEEN 1 AND 255
    OR NEW.related_type IS NULL OR length(btrim(NEW.related_type)) NOT BETWEEN 1 AND 50
    OR NEW.reason IS NULL OR length(btrim(NEW.reason)) NOT BETWEEN 10 AND 5000 THEN
    RAISE EXCEPTION 'appeal details are outside supported bounds' USING ERRCODE='23514';
  END IF;
  IF jsonb_typeof(NEW.evidence) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'appeal evidence must be a JSON array' USING ERRCODE='23514';
  END IF;
  IF jsonb_array_length(NEW.evidence)>10 OR EXISTS(
    SELECT 1 FROM jsonb_array_elements(NEW.evidence) AS evidence_item(value)
    WHERE jsonb_typeof(evidence_item.value)<>'string'
      OR length(btrim(evidence_item.value #>> '{}')) NOT BETWEEN 1 AND 1000
  ) THEN
    RAISE EXCEPTION 'appeal evidence items are outside supported bounds' USING ERRCODE='23514';
  END IF;
  IF NOT public.karixo_rls_appeal_target_visible(NEW.related_type,NEW.related_id,actor) THEN
    RAISE EXCEPTION 'appeal target is outside caller scope' USING ERRCODE='42501';
  END IF;

  -- Serialize submissions for this owner/target so the pending check remains
  -- correct even when two requests race. Another user cannot reserve the key.
  lock_key:=hashtextextended(actor||E'\x1f'||lower(NEW.related_type)||E'\x1f'||NEW.related_id,0);
  PERFORM pg_advisory_xact_lock(lock_key);
  IF EXISTS(SELECT 1 FROM public.appeals a WHERE a.user_id=actor
    AND a.related_id=NEW.related_id AND lower(a.related_type)=lower(NEW.related_type)
    AND a.status::text IN ('PENDING','UNDER_REVIEW')) THEN
    RAISE EXCEPTION 'pending appeal already exists for this owner and target' USING ERRCODE='23505';
  END IF;
  NEW.created_at:=clock_timestamp();
  NEW.updated_at:=NEW.created_at;
  RETURN NEW;
END
$function$;--> statement-breakpoint
DROP TRIGGER IF EXISTS karixo_appeal_write_guard ON public.appeals;--> statement-breakpoint
CREATE TRIGGER karixo_appeal_write_guard BEFORE INSERT OR UPDATE OR DELETE ON public.appeals
FOR EACH ROW EXECUTE FUNCTION public.karixo_rls_appeal_write_guard();--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_appeal_write_guard() FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint

ALTER TABLE public.appeals ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_appeals_runtime_select ON public.appeals;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_appeals_runtime_insert ON public.appeals;--> statement-breakpoint
CREATE POLICY karixo_appeals_runtime_select ON public.appeals FOR SELECT TO karixo_runtime
  USING (user_id=public.karixo_rls_user_id() OR EXISTS(SELECT 1 FROM public.users u
    WHERE u.id=public.karixo_rls_user_id() AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL
      AND u.role::text IN ('admin','super_admin')));--> statement-breakpoint
CREATE POLICY karixo_appeals_runtime_insert ON public.appeals FOR INSERT TO karixo_runtime
  WITH CHECK (user_id=public.karixo_rls_user_id()
    AND public.karixo_rls_appeal_target_visible(related_type,related_id,public.karixo_rls_user_id()));--> statement-breakpoint
REVOKE ALL ON public.appeals FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
GRANT SELECT ON public.appeals TO karixo_runtime;--> statement-breakpoint
-- Drizzle emits DEFAULT for nullable/review columns that are omitted in the
-- application values object, so its INSERT references those columns too. The
-- trigger above rejects any non-initial review state from application roles.
GRANT INSERT (id,user_id,specialist_id,client_id,related_id,related_type,reason,evidence,status,
  reviewed_by,resolution,resolution_reason,created_at,reviewed_at,updated_at)
  ON public.appeals TO karixo_runtime;--> statement-breakpoint
DO $appeals_backend_boundary$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    DROP POLICY IF EXISTS karixo_appeals_backend_select ON public.appeals;
    DROP POLICY IF EXISTS karixo_appeals_backend_insert ON public.appeals;
    REVOKE ALL ON public.appeals FROM karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_appeal_target_visible(text,text,text) TO karixo_backend_api;
    GRANT SELECT ON public.appeals TO karixo_backend_api;
    GRANT INSERT (id,user_id,specialist_id,client_id,related_id,related_type,reason,evidence,status,
      reviewed_by,resolution,resolution_reason,created_at,reviewed_at,updated_at)
      ON public.appeals TO karixo_backend_api;
    EXECUTE 'CREATE POLICY karixo_appeals_backend_select ON public.appeals FOR SELECT TO karixo_backend_api USING (user_id=public.karixo_rls_user_id() OR EXISTS(SELECT 1 FROM public.users u WHERE u.id=public.karixo_rls_user_id() AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL AND u.role::text IN (''admin'',''super_admin'')))';
    EXECUTE 'CREATE POLICY karixo_appeals_backend_insert ON public.appeals FOR INSERT TO karixo_backend_api WITH CHECK (user_id=public.karixo_rls_user_id() AND public.karixo_rls_appeal_target_visible(related_type,related_id,public.karixo_rls_user_id()))';
  END IF;
END
$appeals_backend_boundary$;
--> statement-breakpoint
