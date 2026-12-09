-- Protect the object catalog independently of API checks. Private storage
-- paths are visible only to the owner, an entitled marketplace participant,
-- or a staff identity with the document-review permission. Public rows are
-- limited to the media types and logical folders accepted by upload/access routes.
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_stored_file_visible(
  p_id uuid,p_owner_user_id text,p_bucket text,p_folder text,p_content_type text,p_visibility text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
  SELECT CASE
    WHEN p_id IS NULL OR p_owner_user_id IS NULL THEN false
    WHEN p_visibility='public' THEN (
      (p_bucket='avatars' AND lower(p_folder) IN ('avatar','avatars','profile') AND p_content_type LIKE 'image/%')
      OR (p_bucket='portfolios' AND lower(p_folder) IN ('portfolio','portfolios') AND p_content_type LIKE 'image/%')
      OR (p_bucket='attachments' AND lower(p_folder) IN ('general','attachments','attachment','request','requests')
        AND p_content_type IN ('image/jpeg','image/png','image/webp','image/gif','application/pdf'))
    )
    WHEN p_visibility<>'private' THEN false
    WHEN p_owner_user_id=public.karixo_rls_user_id() THEN true
    WHEN lower(p_folder)='chat' THEN false
    WHEN p_bucket='attachments' AND EXISTS (
      SELECT 1 FROM public.specialist_profiles sp
      JOIN public.requests r ON r.user_id=p_owner_user_id
      LEFT JOIN public.offers o ON o.request_id=r.id AND o.specialist_id=sp.id
      WHERE sp.user_id=public.karixo_rls_user_id()
        AND r.attachments @> jsonb_build_array('/api/files/'||p_id::text)
        AND (r.status::text IN ('waiting_for_offers','offers_received')
          OR r.selected_specialist_id=sp.id OR o.id IS NOT NULL)
    ) THEN true
    WHEN p_bucket='documents' AND lower(p_folder) IN ('verification','documents','document','files')
      AND public.karixo_rls_has_permission('admin.specialists.verify')
      AND EXISTS (
        SELECT 1 FROM public.verification_documents d
        JOIN public.specialist_profiles sp ON sp.id=d.specialist_id
        WHERE d.file_url='/api/files/'||p_id::text AND sp.user_id=p_owner_user_id
      ) THEN true
    ELSE false
  END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_stored_file_visible(uuid,text,text,text,text,text) FROM PUBLIC,authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_stored_file_visible(uuid,text,text,text,text,text) TO karixo_runtime;--> statement-breakpoint
ALTER TABLE public.stored_files ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_stored_files_runtime_select ON public.stored_files;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_stored_files_runtime_insert ON public.stored_files;--> statement-breakpoint
CREATE POLICY karixo_stored_files_runtime_select ON public.stored_files FOR SELECT TO karixo_runtime
  USING (public.karixo_rls_stored_file_visible(id,owner_user_id,bucket,folder,content_type,visibility));--> statement-breakpoint
CREATE POLICY karixo_stored_files_runtime_insert ON public.stored_files FOR INSERT TO karixo_runtime
  WITH CHECK (
    owner_user_id=public.karixo_rls_user_id() AND byte_size BETWEEN 0 AND 52428800
    AND (
      (visibility='private' AND (
        (bucket='documents' AND lower(folder) IN ('chat','verification','documents','document','files'))
        OR (bucket='attachments' AND lower(folder) IN ('request','requests','attachments','attachment','general'))
      ))
      OR (visibility='public' AND (
        (bucket='avatars' AND lower(folder) IN ('avatar','avatars','profile') AND content_type LIKE 'image/%')
        OR (bucket='portfolios' AND lower(folder) IN ('portfolio','portfolios') AND content_type LIKE 'image/%')
        OR (bucket='attachments' AND lower(folder) IN ('general','attachments','attachment','request','requests')
          AND content_type IN ('image/jpeg','image/png','image/webp','image/gif','application/pdf'))
      ))
    )
  );--> statement-breakpoint
REVOKE ALL ON TABLE public.stored_files FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
GRANT SELECT ON TABLE public.stored_files TO karixo_runtime;--> statement-breakpoint
GRANT INSERT (id,owner_user_id,bucket,object_key,folder,content_type,byte_size,visibility,created_at)
  ON TABLE public.stored_files TO karixo_runtime;--> statement-breakpoint
DO $stored_files_backend$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    REVOKE ALL ON TABLE public.stored_files FROM karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_stored_file_visible(uuid,text,text,text,text,text) TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_user_id() TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_set_user_identity(text,bigint,uuid,bigint,text) TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_has_permission(text) TO karixo_backend_api;
    GRANT SELECT ON TABLE public.stored_files TO karixo_backend_api;
    GRANT INSERT (id,owner_user_id,bucket,object_key,folder,content_type,byte_size,visibility,created_at)
      ON TABLE public.stored_files TO karixo_backend_api;
    EXECUTE 'CREATE POLICY karixo_stored_files_backend_select ON public.stored_files FOR SELECT TO karixo_backend_api USING (public.karixo_rls_stored_file_visible(id,owner_user_id,bucket,folder,content_type,visibility))';
    EXECUTE 'CREATE POLICY karixo_stored_files_backend_insert ON public.stored_files FOR INSERT TO karixo_backend_api WITH CHECK (owner_user_id=public.karixo_rls_user_id() AND byte_size BETWEEN 0 AND 52428800 AND ((visibility=''private'' AND ((bucket=''documents'' AND lower(folder) IN (''chat'',''verification'',''documents'',''document'',''files'')) OR (bucket=''attachments'' AND lower(folder) IN (''request'',''requests'',''attachments'',''attachment'',''general'')))) OR (visibility=''public'' AND ((bucket=''avatars'' AND lower(folder) IN (''avatar'',''avatars'',''profile'') AND content_type LIKE ''image/%'') OR (bucket=''portfolios'' AND lower(folder) IN (''portfolio'',''portfolios'') AND content_type LIKE ''image/%'') OR (bucket=''attachments'' AND lower(folder) IN (''general'',''attachments'',''attachment'',''request'',''requests'') AND content_type IN (''image/jpeg'',''image/png'',''image/webp'',''image/gif'',''application/pdf''))))))';
  END IF;
END
$stored_files_backend$;
