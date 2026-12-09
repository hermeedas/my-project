-- Client profile PII is private by default. Runtime SQL receives only the
-- columns used by application workflows; sensitive identity and aggregate
-- financial columns are not readable. Row access is bound to the verified
-- transaction identity (owner, permitted staff session, or post-selection
-- specialist participant).
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_client_profile_visible(p_profile_id text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
  SELECT public.karixo_rls_active_staff() OR EXISTS (
    SELECT 1 FROM public.client_profiles cp
    WHERE cp.id=p_profile_id AND cp.user_id=public.karixo_rls_user_id()
  ) OR EXISTS (
    SELECT 1 FROM public.requests r
    JOIN public.specialist_profiles sp ON sp.id=r.selected_specialist_id
    WHERE r.client_id=p_profile_id AND sp.user_id=public.karixo_rls_user_id()
      AND r.status::text IN ('contact_unlocked','service_started','service_completed','customer_confirmed','waiting_settlement','settled','disputed')
  )
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_client_profile_visible(text) FROM PUBLIC,authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_client_profile_visible(text) TO karixo_runtime;--> statement-breakpoint
ALTER TABLE public.client_profiles ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_client_profiles_runtime_select ON public.client_profiles;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_client_profiles_runtime_insert ON public.client_profiles;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_client_profiles_runtime_update ON public.client_profiles;--> statement-breakpoint
CREATE POLICY karixo_client_profiles_runtime_select ON public.client_profiles FOR SELECT TO karixo_runtime
  USING (public.karixo_rls_client_profile_visible(id));--> statement-breakpoint
CREATE POLICY karixo_client_profiles_runtime_insert ON public.client_profiles FOR INSERT TO karixo_runtime
  WITH CHECK (user_id=public.karixo_rls_user_id());--> statement-breakpoint
CREATE POLICY karixo_client_profiles_runtime_update ON public.client_profiles FOR UPDATE TO karixo_runtime
  USING (user_id=public.karixo_rls_user_id()) WITH CHECK (user_id=public.karixo_rls_user_id());--> statement-breakpoint
REVOKE ALL ON TABLE public.client_profiles FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
GRANT SELECT(id,user_id,province_id,city_id,address,created_at,updated_at) ON public.client_profiles TO karixo_runtime;--> statement-breakpoint
GRANT INSERT(id,user_id,province_id,city_id,address,created_at,updated_at) ON public.client_profiles TO karixo_runtime;--> statement-breakpoint
GRANT UPDATE(province_id,city_id,address,updated_at,national_code,birth_date,postal_code) ON public.client_profiles TO karixo_runtime;--> statement-breakpoint
DO $client_profile_backend$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    REVOKE ALL ON TABLE public.client_profiles FROM karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_client_profile_visible(text) TO karixo_backend_api;
    GRANT SELECT(id,user_id,province_id,city_id,address,created_at,updated_at) ON public.client_profiles TO karixo_backend_api;
    GRANT INSERT(id,user_id,province_id,city_id,address,created_at,updated_at) ON public.client_profiles TO karixo_backend_api;
    GRANT UPDATE(province_id,city_id,address,updated_at,national_code,birth_date,postal_code) ON public.client_profiles TO karixo_backend_api;
    EXECUTE 'CREATE POLICY karixo_client_profiles_backend_select ON public.client_profiles FOR SELECT TO karixo_backend_api USING (public.karixo_rls_client_profile_visible(id))';
    EXECUTE 'CREATE POLICY karixo_client_profiles_backend_insert ON public.client_profiles FOR INSERT TO karixo_backend_api WITH CHECK (user_id=public.karixo_rls_user_id())';
    EXECUTE 'CREATE POLICY karixo_client_profiles_backend_update ON public.client_profiles FOR UPDATE TO karixo_backend_api USING (user_id=public.karixo_rls_user_id()) WITH CHECK (user_id=public.karixo_rls_user_id())';
  END IF;
END
$client_profile_backend$;--> statement-breakpoint
-- Runtime callers may clear stored identity values during account erasure, but
-- cannot set, replace, or restore national identity, birth-date, or postal data.
CREATE OR REPLACE FUNCTION public.karixo_guard_client_profile_identity_fields()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $function$
BEGIN
  IF (NEW.national_code IS DISTINCT FROM OLD.national_code AND NEW.national_code IS NOT NULL)
     OR (NEW.birth_date IS DISTINCT FROM OLD.birth_date AND NEW.birth_date IS NOT NULL)
     OR (NEW.postal_code IS DISTINCT FROM OLD.postal_code AND NEW.postal_code IS NOT NULL) THEN
    RAISE EXCEPTION 'client identity fields are immutable through runtime SQL' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_guard_client_profile_identity_fields() FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
DROP TRIGGER IF EXISTS karixo_guard_client_profile_identity_fields ON public.client_profiles;--> statement-breakpoint
CREATE TRIGGER karixo_guard_client_profile_identity_fields BEFORE UPDATE OF national_code,birth_date,postal_code
ON public.client_profiles FOR EACH ROW EXECUTE FUNCTION public.karixo_guard_client_profile_identity_fields();
