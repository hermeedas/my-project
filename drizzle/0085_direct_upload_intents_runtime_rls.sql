-- Staged direct uploads carry private object keys, hashes and provider state.
-- Bind intent lookup/updates to the verified owner; permit only lifecycle fields.
--> statement-breakpoint
ALTER TABLE public.direct_upload_intents ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_direct_upload_intents_runtime_select ON public.direct_upload_intents;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_direct_upload_intents_runtime_insert ON public.direct_upload_intents;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_direct_upload_intents_runtime_update ON public.direct_upload_intents;--> statement-breakpoint
CREATE POLICY karixo_direct_upload_intents_runtime_select ON public.direct_upload_intents FOR SELECT TO karixo_runtime
  USING (owner_user_id=public.karixo_rls_user_id());--> statement-breakpoint
CREATE POLICY karixo_direct_upload_intents_runtime_insert ON public.direct_upload_intents FOR INSERT TO karixo_runtime
  WITH CHECK (owner_user_id=public.karixo_rls_user_id());--> statement-breakpoint
CREATE POLICY karixo_direct_upload_intents_runtime_update ON public.direct_upload_intents FOR UPDATE TO karixo_runtime
  USING (owner_user_id=public.karixo_rls_user_id()) WITH CHECK (owner_user_id=public.karixo_rls_user_id());--> statement-breakpoint
REVOKE ALL ON TABLE public.direct_upload_intents FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
GRANT SELECT ON TABLE public.direct_upload_intents TO karixo_runtime;--> statement-breakpoint
GRANT INSERT (owner_user_id,folder,object_key,content_type,byte_size,sha256,expires_at)
  ON TABLE public.direct_upload_intents TO karixo_runtime;--> statement-breakpoint
GRANT UPDATE (status,stored_file_id) ON TABLE public.direct_upload_intents TO karixo_runtime;--> statement-breakpoint
DO $direct_upload_backend$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    REVOKE ALL ON TABLE public.direct_upload_intents FROM karixo_backend_api;
    GRANT SELECT ON TABLE public.direct_upload_intents TO karixo_backend_api;
    GRANT INSERT (owner_user_id,folder,object_key,content_type,byte_size,sha256,expires_at)
      ON TABLE public.direct_upload_intents TO karixo_backend_api;
    GRANT UPDATE (status,stored_file_id) ON TABLE public.direct_upload_intents TO karixo_backend_api;
    EXECUTE 'CREATE POLICY karixo_direct_upload_intents_backend_select ON public.direct_upload_intents FOR SELECT TO karixo_backend_api USING (owner_user_id=public.karixo_rls_user_id())';
    EXECUTE 'CREATE POLICY karixo_direct_upload_intents_backend_insert ON public.direct_upload_intents FOR INSERT TO karixo_backend_api WITH CHECK (owner_user_id=public.karixo_rls_user_id())';
    EXECUTE 'CREATE POLICY karixo_direct_upload_intents_backend_update ON public.direct_upload_intents FOR UPDATE TO karixo_backend_api USING (owner_user_id=public.karixo_rls_user_id()) WITH CHECK (owner_user_id=public.karixo_rls_user_id())';
  END IF;
END
$direct_upload_backend$;
