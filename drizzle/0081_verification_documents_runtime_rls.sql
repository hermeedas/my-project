-- Verification documents contain private file URLs, rejection reasons and
-- identity evidence. Restrict every direct Runtime read/write to the verified
-- owner or an actor with the same review permission as the API guard.
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_has_permission(p_permission text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
  SELECT EXISTS (
    SELECT 1
      FROM public.users u
     WHERE u.id = public.karixo_rls_user_id()
       AND u.is_active
       AND u.deleted_at IS NULL
       AND u.suspended_at IS NULL
       AND u.role::text IN ('moderator','support_agent','financial_manager','admin','super_admin')
       AND (
         u.role::text IN ('admin','super_admin')
         OR (u.role::text='moderator' AND p_permission='admin.specialists.verify')
         OR EXISTS (
           SELECT 1
             FROM public.user_roles ur
             JOIN public.roles r ON r.id=ur.role_id AND r.is_active
             JOIN public.role_permissions rp ON rp.role_id=r.id
             JOIN public.permissions p ON p.id=rp.permission_id
            WHERE ur.user_id=u.id AND p.key IN (p_permission,'*')
         )
       )
  )
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_has_permission(text) FROM PUBLIC,authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_has_permission(text) TO karixo_runtime;--> statement-breakpoint
ALTER TABLE public.verification_documents ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_verification_documents_runtime_select ON public.verification_documents;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_verification_documents_runtime_insert ON public.verification_documents;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_verification_documents_runtime_update ON public.verification_documents;--> statement-breakpoint
CREATE POLICY karixo_verification_documents_runtime_select ON public.verification_documents FOR SELECT TO karixo_runtime
  USING (
    EXISTS (SELECT 1 FROM public.specialist_profiles sp
      WHERE sp.id=specialist_id AND sp.user_id=public.karixo_rls_user_id())
    OR public.karixo_rls_has_permission('admin.specialists.verify')
  );--> statement-breakpoint
CREATE POLICY karixo_verification_documents_runtime_insert ON public.verification_documents FOR INSERT TO karixo_runtime
  WITH CHECK (
    EXISTS (SELECT 1 FROM public.specialist_profiles sp
      WHERE sp.id=specialist_id AND sp.user_id=public.karixo_rls_user_id())
    AND status::text='pending' AND reviewed_by IS NULL AND reviewed_at IS NULL
    AND review_note IS NULL AND rejection_reason IS NULL
  );--> statement-breakpoint
CREATE POLICY karixo_verification_documents_runtime_update ON public.verification_documents FOR UPDATE TO karixo_runtime
  USING (public.karixo_rls_has_permission('admin.specialists.verify'))
  WITH CHECK (public.karixo_rls_has_permission('admin.specialists.verify'));--> statement-breakpoint
REVOKE ALL ON TABLE public.verification_documents FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
GRANT SELECT ON TABLE public.verification_documents TO karixo_runtime;--> statement-breakpoint
GRANT INSERT (specialist_id,document_type,file_url,status) ON TABLE public.verification_documents TO karixo_runtime;--> statement-breakpoint
GRANT UPDATE (status,reviewed_by,review_note,reviewed_at,rejection_reason) ON TABLE public.verification_documents TO karixo_runtime;--> statement-breakpoint
DO $verification_documents_backend$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    REVOKE ALL ON TABLE public.verification_documents FROM karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_has_permission(text) TO karixo_backend_api;
    GRANT SELECT ON TABLE public.verification_documents TO karixo_backend_api;
    GRANT INSERT (specialist_id,document_type,file_url,status) ON TABLE public.verification_documents TO karixo_backend_api;
    GRANT UPDATE (status,reviewed_by,review_note,reviewed_at,rejection_reason) ON TABLE public.verification_documents TO karixo_backend_api;
    EXECUTE 'CREATE POLICY karixo_verification_documents_backend_select ON public.verification_documents FOR SELECT TO karixo_backend_api USING (EXISTS (SELECT 1 FROM public.specialist_profiles sp WHERE sp.id=specialist_id AND sp.user_id=public.karixo_rls_user_id()) OR public.karixo_rls_has_permission(''admin.specialists.verify''))';
    EXECUTE 'CREATE POLICY karixo_verification_documents_backend_insert ON public.verification_documents FOR INSERT TO karixo_backend_api WITH CHECK (EXISTS (SELECT 1 FROM public.specialist_profiles sp WHERE sp.id=specialist_id AND sp.user_id=public.karixo_rls_user_id()) AND status::text=''pending'' AND reviewed_by IS NULL AND reviewed_at IS NULL AND review_note IS NULL AND rejection_reason IS NULL)';
    EXECUTE 'CREATE POLICY karixo_verification_documents_backend_update ON public.verification_documents FOR UPDATE TO karixo_backend_api USING (public.karixo_rls_has_permission(''admin.specialists.verify'')) WITH CHECK (public.karixo_rls_has_permission(''admin.specialists.verify''))';
  END IF;
END
$verification_documents_backend$;--> statement-breakpoint
-- Anonymous marketplace surfaces may learn only whether an approved
-- certification exists. They never receive a document identifier, private
-- file URL, document number, metadata, or review notes.
CREATE OR REPLACE FUNCTION public.karixo_profile_public_certificate_count(p_specialist_id text)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
  SELECT CASE WHEN p_specialist_id IS NULL OR length(p_specialist_id) NOT BETWEEN 1 AND 255 THEN 0
    ELSE (SELECT count(*)::integer FROM public.verification_documents d
      WHERE d.specialist_id=p_specialist_id AND d.status::text='approved'
        AND d.document_type IN ('certificate','license')) END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_profile_public_certificate_count(text) FROM PUBLIC,authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_profile_public_certificate_count(text) TO karixo_runtime;--> statement-breakpoint
DO $verification_documents_backend_count$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    GRANT EXECUTE ON FUNCTION public.karixo_profile_public_certificate_count(text) TO karixo_backend_api;
  END IF;
END
$verification_documents_backend_count$;
