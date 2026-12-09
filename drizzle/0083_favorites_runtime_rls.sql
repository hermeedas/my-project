-- Favorites are private user state. API filters are not the data boundary:
-- PostgreSQL limits reads, creation and removal to the signed-in owner.
--> statement-breakpoint
ALTER TABLE public.favorites ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_favorites_runtime_select ON public.favorites;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_favorites_runtime_insert ON public.favorites;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_favorites_runtime_delete ON public.favorites;--> statement-breakpoint
CREATE POLICY karixo_favorites_runtime_select ON public.favorites FOR SELECT TO karixo_runtime
  USING (user_id=public.karixo_rls_user_id());--> statement-breakpoint
CREATE POLICY karixo_favorites_runtime_insert ON public.favorites FOR INSERT TO karixo_runtime
  WITH CHECK (user_id=public.karixo_rls_user_id());--> statement-breakpoint
CREATE POLICY karixo_favorites_runtime_delete ON public.favorites FOR DELETE TO karixo_runtime
  USING (user_id=public.karixo_rls_user_id());--> statement-breakpoint
REVOKE ALL ON TABLE public.favorites FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
GRANT SELECT ON TABLE public.favorites TO karixo_runtime;--> statement-breakpoint
GRANT INSERT (user_id,specialist_id,created_at) ON TABLE public.favorites TO karixo_runtime;--> statement-breakpoint
GRANT DELETE ON TABLE public.favorites TO karixo_runtime;--> statement-breakpoint
DO $favorites_backend$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    REVOKE ALL ON TABLE public.favorites FROM karixo_backend_api;
    GRANT SELECT ON TABLE public.favorites TO karixo_backend_api;
    GRANT INSERT (user_id,specialist_id,created_at) ON TABLE public.favorites TO karixo_backend_api;
    GRANT DELETE ON TABLE public.favorites TO karixo_backend_api;
    EXECUTE 'CREATE POLICY karixo_favorites_backend_select ON public.favorites FOR SELECT TO karixo_backend_api USING (user_id=public.karixo_rls_user_id())';
    EXECUTE 'CREATE POLICY karixo_favorites_backend_insert ON public.favorites FOR INSERT TO karixo_backend_api WITH CHECK (user_id=public.karixo_rls_user_id())';
    EXECUTE 'CREATE POLICY karixo_favorites_backend_delete ON public.favorites FOR DELETE TO karixo_backend_api USING (user_id=public.karixo_rls_user_id())';
  END IF;
END
$favorites_backend$;
