-- Move identity/contact, financial policy, and internal operational fields out
-- of the marketplace-readable specialist profile. Runtime grants are column
-- scoped; private rows are owner-only and sensitive identity values can only be
-- cleared (account erasure), never changed or restored by Runtime.
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.specialist_private_profiles (
  specialist_id text PRIMARY KEY REFERENCES public.specialist_profiles(id) ON DELETE CASCADE,
  national_code varchar(10), birth_date timestamptz, address text,
  commission_rate numeric(5,2), trust_factors jsonb DEFAULT '{}'::jsonb,
  verification_level_updated_at timestamptz,
  profile_completion_score integer NOT NULL DEFAULT 0,
  onboarding_state jsonb NOT NULL DEFAULT '{}'::jsonb,
  account_age_days integer NOT NULL DEFAULT 0,
  last_verification_at timestamptz,
  trust_level public.trust_level NOT NULL DEFAULT 'NEW',
  trust_score_updated_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
INSERT INTO public.specialist_private_profiles(specialist_id,national_code,birth_date,address,commission_rate,trust_factors,
  verification_level_updated_at,profile_completion_score,onboarding_state,account_age_days,last_verification_at,trust_level,trust_score_updated_at,updated_at)
SELECT id,national_code,birth_date,address,commission_rate,trust_factors,verification_level_updated_at,profile_completion_score,
  onboarding_state,account_age_days,last_verification_at,trust_level,trust_score_updated_at,updated_at FROM public.specialist_profiles
ON CONFLICT(specialist_id) DO NOTHING;--> statement-breakpoint
ALTER TABLE public.specialist_profiles DROP COLUMN national_code,DROP COLUMN birth_date,DROP COLUMN address,DROP COLUMN commission_rate,
  DROP COLUMN trust_factors,DROP COLUMN verification_level_updated_at,DROP COLUMN profile_completion_score,DROP COLUMN onboarding_state,
  DROP COLUMN account_age_days,DROP COLUMN last_verification_at,DROP COLUMN trust_level,DROP COLUMN trust_score_updated_at;--> statement-breakpoint
ALTER TABLE public.specialist_private_profiles ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.specialist_private_profiles FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
CREATE POLICY karixo_specialist_private_owner_select ON public.specialist_private_profiles FOR SELECT TO karixo_runtime
  USING (EXISTS(SELECT 1 FROM public.specialist_profiles sp WHERE sp.id=specialist_id AND sp.user_id=public.karixo_rls_user_id()));--> statement-breakpoint
CREATE POLICY karixo_specialist_private_owner_insert ON public.specialist_private_profiles FOR INSERT TO karixo_runtime
  WITH CHECK (EXISTS(SELECT 1 FROM public.specialist_profiles sp WHERE sp.id=specialist_id AND sp.user_id=public.karixo_rls_user_id()));--> statement-breakpoint
CREATE POLICY karixo_specialist_private_owner_update ON public.specialist_private_profiles FOR UPDATE TO karixo_runtime
  USING (EXISTS(SELECT 1 FROM public.specialist_profiles sp WHERE sp.id=specialist_id AND sp.user_id=public.karixo_rls_user_id()))
  WITH CHECK (EXISTS(SELECT 1 FROM public.specialist_profiles sp WHERE sp.id=specialist_id AND sp.user_id=public.karixo_rls_user_id()));--> statement-breakpoint
GRANT SELECT(specialist_id,address,onboarding_state,profile_completion_score,last_verification_at) ON public.specialist_private_profiles TO karixo_runtime;--> statement-breakpoint
GRANT INSERT(specialist_id,address,onboarding_state) ON public.specialist_private_profiles TO karixo_runtime;--> statement-breakpoint
GRANT UPDATE(address,national_code,birth_date,onboarding_state,updated_at) ON public.specialist_private_profiles TO karixo_runtime;--> statement-breakpoint
DO $specialist_private_backend$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    REVOKE ALL ON public.specialist_private_profiles FROM karixo_backend_api;
    GRANT SELECT(specialist_id,address,onboarding_state,profile_completion_score,last_verification_at) ON public.specialist_private_profiles TO karixo_backend_api;
    GRANT INSERT(specialist_id,address,onboarding_state) ON public.specialist_private_profiles TO karixo_backend_api;
    GRANT UPDATE(address,national_code,birth_date,onboarding_state,updated_at) ON public.specialist_private_profiles TO karixo_backend_api;
    EXECUTE 'CREATE POLICY karixo_specialist_private_backend_select ON public.specialist_private_profiles FOR SELECT TO karixo_backend_api USING (EXISTS(SELECT 1 FROM public.specialist_profiles sp WHERE sp.id=specialist_id AND sp.user_id=public.karixo_rls_user_id()))';
    EXECUTE 'CREATE POLICY karixo_specialist_private_backend_insert ON public.specialist_private_profiles FOR INSERT TO karixo_backend_api WITH CHECK (EXISTS(SELECT 1 FROM public.specialist_profiles sp WHERE sp.id=specialist_id AND sp.user_id=public.karixo_rls_user_id()))';
    EXECUTE 'CREATE POLICY karixo_specialist_private_backend_update ON public.specialist_private_profiles FOR UPDATE TO karixo_backend_api USING (EXISTS(SELECT 1 FROM public.specialist_profiles sp WHERE sp.id=specialist_id AND sp.user_id=public.karixo_rls_user_id())) WITH CHECK (EXISTS(SELECT 1 FROM public.specialist_profiles sp WHERE sp.id=specialist_id AND sp.user_id=public.karixo_rls_user_id()))';
  END IF;
END
$specialist_private_backend$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_guard_specialist_private_identity()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $function$
BEGIN
  IF (NEW.national_code IS DISTINCT FROM OLD.national_code AND NEW.national_code IS NOT NULL)
     OR (NEW.birth_date IS DISTINCT FROM OLD.birth_date AND NEW.birth_date IS NOT NULL) THEN
    RAISE EXCEPTION 'specialist identity fields are immutable through runtime SQL' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_guard_specialist_private_identity() FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
CREATE TRIGGER karixo_guard_specialist_private_identity BEFORE UPDATE OF national_code,birth_date
ON public.specialist_private_profiles FOR EACH ROW EXECUTE FUNCTION public.karixo_guard_specialist_private_identity();--> statement-breakpoint
-- Public specialist rows remain readable for marketplace joins, but Runtime
-- loses whole-table access and cannot read/alter removed private/internal data.
ALTER TABLE public.specialist_profiles ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_specialist_profiles_runtime_select ON public.specialist_profiles;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_specialist_profiles_runtime_update ON public.specialist_profiles;--> statement-breakpoint
CREATE POLICY karixo_specialist_profiles_runtime_select ON public.specialist_profiles FOR SELECT TO karixo_runtime USING (true);--> statement-breakpoint
CREATE POLICY karixo_specialist_profiles_runtime_update ON public.specialist_profiles FOR UPDATE TO karixo_runtime
  USING (user_id=public.karixo_rls_user_id() OR public.karixo_rls_active_staff())
  WITH CHECK (user_id=public.karixo_rls_user_id() OR public.karixo_rls_active_staff());--> statement-breakpoint
REVOKE ALL ON public.specialist_profiles FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
GRANT SELECT(id,user_id,province_id,city_id,bio,experience_years,skills,verification_status,rating,total_reviews,completed_jobs,cancelled_jobs,
  response_time_minutes,is_available,max_travel_distance,min_project_price,hourly_rate,work_hours,work_history,trust_score,verification_level,
  created_at,updated_at) ON public.specialist_profiles TO karixo_runtime;--> statement-breakpoint
GRANT UPDATE(province_id,city_id,bio,experience_years,skills,is_available,max_travel_distance,min_project_price,hourly_rate,
  work_hours,work_history,updated_at) ON public.specialist_profiles TO karixo_runtime;--> statement-breakpoint
DO $specialist_profile_backend$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    REVOKE ALL ON public.specialist_profiles FROM karixo_backend_api;
    GRANT SELECT(id,user_id,province_id,city_id,bio,experience_years,skills,verification_status,rating,total_reviews,completed_jobs,cancelled_jobs,
      response_time_minutes,is_available,max_travel_distance,min_project_price,hourly_rate,work_hours,work_history,trust_score,verification_level,
      created_at,updated_at) ON public.specialist_profiles TO karixo_backend_api;
    GRANT UPDATE(province_id,city_id,bio,experience_years,skills,is_available,max_travel_distance,min_project_price,hourly_rate,
      work_hours,work_history,updated_at) ON public.specialist_profiles TO karixo_backend_api;
    EXECUTE 'CREATE POLICY karixo_specialist_profiles_backend_select ON public.specialist_profiles FOR SELECT TO karixo_backend_api USING (true)';
    EXECUTE 'CREATE POLICY karixo_specialist_profiles_backend_update ON public.specialist_profiles FOR UPDATE TO karixo_backend_api USING (user_id=public.karixo_rls_user_id() OR public.karixo_rls_active_staff()) WITH CHECK (user_id=public.karixo_rls_user_id() OR public.karixo_rls_active_staff())';
  END IF;
END
$specialist_profile_backend$;--> statement-breakpoint
REVOKE INSERT,DELETE ON public.specialist_profiles FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
DO $specialist_profile_insert_backend$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN REVOKE INSERT,DELETE ON public.specialist_profiles FROM karixo_backend_api; END IF;
END
$specialist_profile_insert_backend$;--> statement-breakpoint
-- Profile creation is a single, signed operation so pre-session OTP registration
-- and role promotion retain their workflow without granting direct INSERT.
CREATE OR REPLACE FUNCTION public.karixo_profile_create_specialist(p_user_id text,p_xid bigint,p_nonce uuid,p_signature text)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE payload text; profile_id text;
BEGIN
  IF p_user_id IS NULL OR length(p_user_id) NOT BETWEEN 1 AND 255 OR p_xid<>txid_current() OR p_nonce IS NULL THEN
    RAISE EXCEPTION 'invalid specialist profile creation proof' USING ERRCODE='42501'; END IF;
  payload:='karixo.profile.specialist.create.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_user_id;
  IF NOT public.karixo_rls_verify_signature(payload,p_signature) THEN RAISE EXCEPTION 'invalid specialist profile creation signature' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.users u WHERE u.id=p_user_id AND u.role::text='specialist' AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL) THEN
    RAISE EXCEPTION 'active specialist required' USING ERRCODE='42501'; END IF;
  profile_id:='spc_'||left(p_user_id,251);
  INSERT INTO public.specialist_profiles(id,user_id) VALUES(profile_id,p_user_id) ON CONFLICT(user_id) DO NOTHING;
  SELECT id INTO profile_id FROM public.specialist_profiles WHERE user_id=p_user_id;
  INSERT INTO public.specialist_private_profiles(specialist_id) VALUES(profile_id) ON CONFLICT(specialist_id) DO NOTHING;
  RETURN profile_id;
END
$function$;--> statement-breakpoint
-- Review aggregation is exact to one authenticated reviewer and one specialist.
-- No caller-supplied aggregates or generic update facility are accepted.
CREATE OR REPLACE FUNCTION public.karixo_profile_recompute_review_stats(p_specialist_id text,p_xid bigint,p_nonce uuid,p_signature text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE payload text; agg record;
BEGIN
  IF p_specialist_id IS NULL OR p_xid<>txid_current() OR p_nonce IS NULL OR public.karixo_rls_user_id() IS NULL THEN
    RAISE EXCEPTION 'invalid specialist review aggregate proof' USING ERRCODE='42501'; END IF;
  payload:='karixo.profile.review.aggregate.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_specialist_id||'|'||public.karixo_rls_user_id();
  IF NOT public.karixo_rls_verify_signature(payload,p_signature) THEN RAISE EXCEPTION 'invalid specialist review aggregate signature' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.reviews r WHERE r.specialist_id=p_specialist_id AND r.reviewer_id=public.karixo_rls_user_id()) THEN RETURN false; END IF;
  SELECT coalesce(avg(r.rating),0)::numeric AS rating,count(*)::integer AS total INTO agg FROM public.reviews r WHERE r.specialist_id=p_specialist_id;
  UPDATE public.specialist_profiles sp SET rating=agg.rating,total_reviews=agg.total,
    trust_score=least(100,round(agg.rating*15+least(sp.completed_jobs,200)::numeric/2+least(agg.total,100)::numeric/2)::integer),updated_at=statement_timestamp()
    WHERE sp.id=p_specialist_id;
  RETURN FOUND;
END
$function$;--> statement-breakpoint
-- Completion state is a single-purpose bounded update, based on server-computed
-- inputs; no caller can write other internal profile fields through this path.
CREATE OR REPLACE FUNCTION public.karixo_profile_store_completion(p_specialist_id text,p_score integer,p_xid bigint,p_nonce uuid,p_signature text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE payload text;
BEGIN
  IF p_specialist_id IS NULL OR p_score NOT BETWEEN 0 AND 100 OR p_xid<>txid_current() OR p_nonce IS NULL THEN
    RAISE EXCEPTION 'invalid specialist completion proof' USING ERRCODE='42501'; END IF;
  payload:='karixo.profile.completion.store.v1|'||p_xid::text||'|'||p_nonce::text||'|'||p_specialist_id||'|'||p_score::text;
  IF NOT public.karixo_rls_verify_signature(payload,p_signature) THEN RAISE EXCEPTION 'invalid specialist completion signature' USING ERRCODE='42501'; END IF;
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
  IF NOT public.karixo_rls_verify_signature(payload,p_signature) THEN RAISE EXCEPTION 'invalid specialist identity review signature' USING ERRCODE='42501'; END IF;
  UPDATE public.specialist_profiles SET verification_status=p_status::public.verification_status,verification_level=p_level::public.verification_level,
    updated_at=statement_timestamp() WHERE id=p_specialist_id;
  UPDATE public.specialist_private_profiles SET verification_level_updated_at=statement_timestamp(),
    last_verification_at=p_reviewed_at,updated_at=statement_timestamp() WHERE specialist_id=p_specialist_id;
  RETURN FOUND;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_profile_create_specialist(text,bigint,uuid,text) FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_profile_recompute_review_stats(text,bigint,uuid,text) FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_profile_store_completion(text,integer,bigint,uuid,text) FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_profile_apply_identity_review(text,text,text,timestamptz,bigint,uuid,text) FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_profile_create_specialist(text,bigint,uuid,text) TO karixo_runtime;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_profile_recompute_review_stats(text,bigint,uuid,text) TO karixo_runtime;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_profile_store_completion(text,integer,bigint,uuid,text) TO karixo_runtime;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_profile_apply_identity_review(text,text,text,timestamptz,bigint,uuid,text) TO karixo_runtime;--> statement-breakpoint
DO $specialist_profile_functions_backend$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    GRANT EXECUTE ON FUNCTION public.karixo_profile_create_specialist(text,bigint,uuid,text) TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_profile_recompute_review_stats(text,bigint,uuid,text) TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_profile_store_completion(text,integer,bigint,uuid,text) TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_profile_apply_identity_review(text,text,text,timestamptz,bigint,uuid,text) TO karixo_backend_api;
  END IF;
END
$specialist_profile_functions_backend$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_guard_specialist_server_fields()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $function$
BEGIN
  IF (NEW.verification_status IS DISTINCT FROM OLD.verification_status OR NEW.verification_level IS DISTINCT FROM OLD.verification_level)
     AND NOT public.karixo_rls_active_staff() THEN
    RAISE EXCEPTION 'specialist verification requires authorized staff' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_guard_specialist_server_fields() FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
CREATE TRIGGER karixo_guard_specialist_server_fields BEFORE UPDATE OF verification_status,verification_level
ON public.specialist_profiles FOR EACH ROW EXECUTE FUNCTION public.karixo_guard_specialist_server_fields();
