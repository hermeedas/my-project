-- Abuse reports and evidence are confidential to the reporter and authorized
-- reviewers. API guards are repeated in PostgreSQL, including review writes.
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_has_permission(p_permission text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
  SELECT EXISTS (SELECT 1 FROM public.users u
    WHERE u.id=public.karixo_rls_user_id() AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL
      AND u.role::text IN ('moderator','support_agent','financial_manager','admin','super_admin')
      AND (u.role::text IN ('admin','super_admin')
        OR (u.role::text='moderator' AND p_permission IN ('admin.specialists.verify','reports.manage'))
        OR EXISTS (SELECT 1 FROM public.user_roles ur JOIN public.roles r ON r.id=ur.role_id AND r.is_active
          JOIN public.role_permissions rp ON rp.role_id=r.id JOIN public.permissions p ON p.id=rp.permission_id
          WHERE ur.user_id=u.id AND p.key IN (p_permission,'*'))))
$function$;--> statement-breakpoint
ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_reports_runtime_select ON public.reports;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_reports_runtime_insert ON public.reports;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_reports_runtime_update ON public.reports;--> statement-breakpoint
CREATE POLICY karixo_reports_runtime_select ON public.reports FOR SELECT TO karixo_runtime
  USING (reporter_id=public.karixo_rls_user_id() OR public.karixo_rls_has_permission('reports.manage'));--> statement-breakpoint
CREATE POLICY karixo_reports_runtime_insert ON public.reports FOR INSERT TO karixo_runtime
  WITH CHECK (reporter_id=public.karixo_rls_user_id() AND reporter_id IS DISTINCT FROM reported_user_id
    AND entity_type IN ('user','message','review','offer')
    AND category IN ('fraud','inappropriate_content','impersonation','spam','violation','other')
    AND status::text='pending' AND reviewed_by IS NULL AND review_note IS NULL AND reviewed_at IS NULL);--> statement-breakpoint
CREATE POLICY karixo_reports_runtime_update ON public.reports FOR UPDATE TO karixo_runtime
  USING (public.karixo_rls_has_permission('reports.manage'))
  WITH CHECK (public.karixo_rls_has_permission('reports.manage'));--> statement-breakpoint
REVOKE ALL ON TABLE public.reports FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
GRANT SELECT ON TABLE public.reports TO karixo_runtime;--> statement-breakpoint
GRANT INSERT (reporter_id,entity_type,entity_id,reported_user_id,category,description,evidence,status)
  ON TABLE public.reports TO karixo_runtime;--> statement-breakpoint
GRANT UPDATE (status,reviewed_by,review_note,reviewed_at) ON TABLE public.reports TO karixo_runtime;--> statement-breakpoint
DO $reports_backend$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    REVOKE ALL ON TABLE public.reports FROM karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_has_permission(text) TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_user_id() TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_set_user_identity(text,bigint,uuid,bigint,text) TO karixo_backend_api;
    GRANT SELECT ON TABLE public.reports TO karixo_backend_api;
    GRANT INSERT (reporter_id,entity_type,entity_id,reported_user_id,category,description,evidence,status)
      ON TABLE public.reports TO karixo_backend_api;
    GRANT UPDATE (status,reviewed_by,review_note,reviewed_at) ON TABLE public.reports TO karixo_backend_api;
    EXECUTE 'CREATE POLICY karixo_reports_backend_select ON public.reports FOR SELECT TO karixo_backend_api USING (reporter_id=public.karixo_rls_user_id() OR public.karixo_rls_has_permission(''reports.manage''))';
    EXECUTE 'CREATE POLICY karixo_reports_backend_insert ON public.reports FOR INSERT TO karixo_backend_api WITH CHECK (reporter_id=public.karixo_rls_user_id() AND reporter_id IS DISTINCT FROM reported_user_id AND entity_type IN (''user'',''message'',''review'',''offer'') AND category IN (''fraud'',''inappropriate_content'',''impersonation'',''spam'',''violation'',''other'') AND status::text=''pending'' AND reviewed_by IS NULL AND review_note IS NULL AND reviewed_at IS NULL)';
    EXECUTE 'CREATE POLICY karixo_reports_backend_update ON public.reports FOR UPDATE TO karixo_backend_api USING (public.karixo_rls_has_permission(''reports.manage'')) WITH CHECK (public.karixo_rls_has_permission(''reports.manage''))';
  END IF;
END
$reports_backend$;
