-- Calendar configuration and specialist service claims were outside the
-- Request/Booking row policies in 0088. Keep anonymous marketplace reads
-- available where the application exposes them, but make every private or
-- disabled row owner-only and bind all writes to the signed specialist actor.
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_specialist_marketplace_visible(p_specialist_id text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.specialist_profiles sp
    JOIN public.users u ON u.id=sp.user_id
    WHERE sp.id=p_specialist_id
      AND sp.verification_status::text IN ('approved','verified')
      AND sp.is_available
      AND u.role::text='specialist'
      AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL
  )
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_specialist_marketplace_visible(text) FROM PUBLIC,authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_specialist_marketplace_visible(text) TO karixo_runtime;--> statement-breakpoint
DO $booking_config_helper_backend$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    GRANT EXECUTE ON FUNCTION public.karixo_rls_specialist_marketplace_visible(text) TO karixo_backend_api;
  END IF;
END
$booking_config_helper_backend$;--> statement-breakpoint

ALTER TABLE public.booking_settings ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.availability_rules ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.availability_exceptions ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.service_booking_configs ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.specialist_services ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS karixo_booking_settings_runtime_select ON public.booking_settings;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_booking_settings_runtime_insert ON public.booking_settings;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_booking_settings_runtime_update ON public.booking_settings;--> statement-breakpoint
CREATE POLICY karixo_booking_settings_runtime_select ON public.booking_settings FOR SELECT TO karixo_runtime
  USING (public.karixo_rls_specialist_profile_owner(specialist_id)
    OR (is_booking_enabled AND public.karixo_rls_specialist_marketplace_visible(specialist_id)));--> statement-breakpoint
CREATE POLICY karixo_booking_settings_runtime_insert ON public.booking_settings FOR INSERT TO karixo_runtime
  WITH CHECK (public.karixo_rls_specialist_profile_owner(specialist_id));--> statement-breakpoint
CREATE POLICY karixo_booking_settings_runtime_update ON public.booking_settings FOR UPDATE TO karixo_runtime
  USING (public.karixo_rls_specialist_profile_owner(specialist_id))
  WITH CHECK (public.karixo_rls_specialist_profile_owner(specialist_id));--> statement-breakpoint

DROP POLICY IF EXISTS karixo_availability_rules_runtime_select ON public.availability_rules;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_availability_rules_runtime_insert ON public.availability_rules;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_availability_rules_runtime_update ON public.availability_rules;--> statement-breakpoint
CREATE POLICY karixo_availability_rules_runtime_select ON public.availability_rules FOR SELECT TO karixo_runtime
  USING (public.karixo_rls_specialist_profile_owner(specialist_id)
    OR (EXISTS(SELECT 1 FROM public.booking_settings bs WHERE bs.specialist_id=availability_rules.specialist_id AND bs.is_booking_enabled)
      AND public.karixo_rls_specialist_marketplace_visible(specialist_id)));--> statement-breakpoint
CREATE POLICY karixo_availability_rules_runtime_insert ON public.availability_rules FOR INSERT TO karixo_runtime
  WITH CHECK (public.karixo_rls_specialist_profile_owner(specialist_id));--> statement-breakpoint
CREATE POLICY karixo_availability_rules_runtime_update ON public.availability_rules FOR UPDATE TO karixo_runtime
  USING (public.karixo_rls_specialist_profile_owner(specialist_id))
  WITH CHECK (public.karixo_rls_specialist_profile_owner(specialist_id));--> statement-breakpoint

DROP POLICY IF EXISTS karixo_availability_exceptions_runtime_select ON public.availability_exceptions;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_availability_exceptions_runtime_insert ON public.availability_exceptions;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_availability_exceptions_runtime_update ON public.availability_exceptions;--> statement-breakpoint
CREATE POLICY karixo_availability_exceptions_runtime_select ON public.availability_exceptions FOR SELECT TO karixo_runtime
  USING (public.karixo_rls_specialist_profile_owner(specialist_id)
    OR (EXISTS(SELECT 1 FROM public.booking_settings bs WHERE bs.specialist_id=availability_exceptions.specialist_id AND bs.is_booking_enabled)
      AND public.karixo_rls_specialist_marketplace_visible(specialist_id)));--> statement-breakpoint
CREATE POLICY karixo_availability_exceptions_runtime_insert ON public.availability_exceptions FOR INSERT TO karixo_runtime
  WITH CHECK (public.karixo_rls_specialist_profile_owner(specialist_id));--> statement-breakpoint
CREATE POLICY karixo_availability_exceptions_runtime_update ON public.availability_exceptions FOR UPDATE TO karixo_runtime
  USING (public.karixo_rls_specialist_profile_owner(specialist_id))
  WITH CHECK (public.karixo_rls_specialist_profile_owner(specialist_id));--> statement-breakpoint

DROP POLICY IF EXISTS karixo_service_booking_configs_runtime_select ON public.service_booking_configs;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_service_booking_configs_runtime_insert ON public.service_booking_configs;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_service_booking_configs_runtime_update ON public.service_booking_configs;--> statement-breakpoint
CREATE POLICY karixo_service_booking_configs_runtime_select ON public.service_booking_configs FOR SELECT TO karixo_runtime
  USING (public.karixo_rls_specialist_profile_owner(specialist_id)
    OR (is_active AND public.karixo_rls_specialist_marketplace_visible(specialist_id)));--> statement-breakpoint
CREATE POLICY karixo_service_booking_configs_runtime_insert ON public.service_booking_configs FOR INSERT TO karixo_runtime
  WITH CHECK (public.karixo_rls_specialist_profile_owner(specialist_id));--> statement-breakpoint
CREATE POLICY karixo_service_booking_configs_runtime_update ON public.service_booking_configs FOR UPDATE TO karixo_runtime
  USING (public.karixo_rls_specialist_profile_owner(specialist_id))
  WITH CHECK (public.karixo_rls_specialist_profile_owner(specialist_id));--> statement-breakpoint

DROP POLICY IF EXISTS karixo_specialist_services_runtime_select ON public.specialist_services;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_specialist_services_runtime_insert ON public.specialist_services;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_specialist_services_runtime_update ON public.specialist_services;--> statement-breakpoint
CREATE POLICY karixo_specialist_services_runtime_select ON public.specialist_services FOR SELECT TO karixo_runtime
  USING (public.karixo_rls_specialist_profile_owner(specialist_id)
    OR (is_active AND public.karixo_rls_specialist_marketplace_visible(specialist_id)));--> statement-breakpoint
CREATE POLICY karixo_specialist_services_runtime_insert ON public.specialist_services FOR INSERT TO karixo_runtime
  WITH CHECK (public.karixo_rls_specialist_profile_owner(specialist_id));--> statement-breakpoint
CREATE POLICY karixo_specialist_services_runtime_update ON public.specialist_services FOR UPDATE TO karixo_runtime
  USING (public.karixo_rls_specialist_profile_owner(specialist_id))
  WITH CHECK (public.karixo_rls_specialist_profile_owner(specialist_id));--> statement-breakpoint

REVOKE ALL ON public.booking_settings,public.availability_rules,public.availability_exceptions,
  public.service_booking_configs,public.specialist_services FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
GRANT SELECT ON public.booking_settings,public.availability_rules,public.availability_exceptions,
  public.service_booking_configs,public.specialist_services TO karixo_runtime;--> statement-breakpoint
GRANT INSERT(specialist_id,is_booking_enabled,working_days,start_time,end_time,slot_duration_minutes,break_duration_minutes,buffer_minutes,
  daily_capacity,min_advance_hours,max_advance_days,timezone,updated_at) ON public.booking_settings TO karixo_runtime;--> statement-breakpoint
GRANT UPDATE(is_booking_enabled,working_days,start_time,end_time,slot_duration_minutes,break_duration_minutes,buffer_minutes,
  daily_capacity,min_advance_hours,max_advance_days,timezone,updated_at) ON public.booking_settings TO karixo_runtime;--> statement-breakpoint
GRANT INSERT(specialist_id,day_of_week,start_time,end_time,is_active) ON public.availability_rules TO karixo_runtime;--> statement-breakpoint
GRANT UPDATE(day_of_week,start_time,end_time,is_active) ON public.availability_rules TO karixo_runtime;--> statement-breakpoint
GRANT INSERT(specialist_id,exception_date,is_closed,custom_start,custom_end,reason) ON public.availability_exceptions TO karixo_runtime;--> statement-breakpoint
GRANT UPDATE(exception_date,is_closed,custom_start,custom_end,reason) ON public.availability_exceptions TO karixo_runtime;--> statement-breakpoint
GRANT INSERT(specialist_id,service_id,booking_type,service_category,booking_mode,is_deposit_required,deposit_percentage,deposit_amount,
  duration_minutes,price_override,is_active,delivery_modes,requires_visit,requires_scheduling,accepts_urgent,service_area_city_ids,
  service_radius_km,allows_outside_area,customer_prerequisites,accepts_milestone_work,updated_at)
  ON public.service_booking_configs TO karixo_runtime;--> statement-breakpoint
GRANT UPDATE(service_id,booking_type,service_category,booking_mode,is_deposit_required,deposit_percentage,deposit_amount,
  duration_minutes,price_override,is_active,delivery_modes,requires_visit,requires_scheduling,accepts_urgent,service_area_city_ids,
  service_radius_km,allows_outside_area,customer_prerequisites,accepts_milestone_work,updated_at)
  ON public.service_booking_configs TO karixo_runtime;--> statement-breakpoint
GRANT INSERT(specialist_id,service_id,price,is_active) ON public.specialist_services TO karixo_runtime;--> statement-breakpoint
GRANT UPDATE(service_id,price,is_active) ON public.specialist_services TO karixo_runtime;--> statement-breakpoint

DO $booking_config_backend$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    REVOKE ALL ON public.booking_settings,public.availability_rules,public.availability_exceptions,
      public.service_booking_configs,public.specialist_services FROM karixo_backend_api;
    ALTER TABLE public.booking_settings ENABLE ROW LEVEL SECURITY;
    CREATE POLICY karixo_booking_settings_backend_select ON public.booking_settings FOR SELECT TO karixo_backend_api
      USING (public.karixo_rls_specialist_profile_owner(specialist_id)
        OR (is_booking_enabled AND public.karixo_rls_specialist_marketplace_visible(specialist_id)));
    CREATE POLICY karixo_booking_settings_backend_insert ON public.booking_settings FOR INSERT TO karixo_backend_api
      WITH CHECK (public.karixo_rls_specialist_profile_owner(specialist_id));
    CREATE POLICY karixo_booking_settings_backend_update ON public.booking_settings FOR UPDATE TO karixo_backend_api
      USING (public.karixo_rls_specialist_profile_owner(specialist_id)) WITH CHECK (public.karixo_rls_specialist_profile_owner(specialist_id));
    CREATE POLICY karixo_availability_rules_backend_select ON public.availability_rules FOR SELECT TO karixo_backend_api
      USING (public.karixo_rls_specialist_profile_owner(specialist_id) OR
        (EXISTS(SELECT 1 FROM public.booking_settings bs WHERE bs.specialist_id=availability_rules.specialist_id AND bs.is_booking_enabled)
          AND public.karixo_rls_specialist_marketplace_visible(specialist_id)));
    CREATE POLICY karixo_availability_rules_backend_insert ON public.availability_rules FOR INSERT TO karixo_backend_api
      WITH CHECK (public.karixo_rls_specialist_profile_owner(specialist_id));
    CREATE POLICY karixo_availability_rules_backend_update ON public.availability_rules FOR UPDATE TO karixo_backend_api
      USING (public.karixo_rls_specialist_profile_owner(specialist_id)) WITH CHECK (public.karixo_rls_specialist_profile_owner(specialist_id));
    CREATE POLICY karixo_availability_exceptions_backend_select ON public.availability_exceptions FOR SELECT TO karixo_backend_api
      USING (public.karixo_rls_specialist_profile_owner(specialist_id) OR
        (EXISTS(SELECT 1 FROM public.booking_settings bs WHERE bs.specialist_id=availability_exceptions.specialist_id AND bs.is_booking_enabled)
          AND public.karixo_rls_specialist_marketplace_visible(specialist_id)));
    CREATE POLICY karixo_availability_exceptions_backend_insert ON public.availability_exceptions FOR INSERT TO karixo_backend_api
      WITH CHECK (public.karixo_rls_specialist_profile_owner(specialist_id));
    CREATE POLICY karixo_availability_exceptions_backend_update ON public.availability_exceptions FOR UPDATE TO karixo_backend_api
      USING (public.karixo_rls_specialist_profile_owner(specialist_id)) WITH CHECK (public.karixo_rls_specialist_profile_owner(specialist_id));
    CREATE POLICY karixo_service_booking_configs_backend_select ON public.service_booking_configs FOR SELECT TO karixo_backend_api
      USING (public.karixo_rls_specialist_profile_owner(specialist_id) OR (is_active AND public.karixo_rls_specialist_marketplace_visible(specialist_id)));
    CREATE POLICY karixo_service_booking_configs_backend_insert ON public.service_booking_configs FOR INSERT TO karixo_backend_api
      WITH CHECK (public.karixo_rls_specialist_profile_owner(specialist_id));
    CREATE POLICY karixo_service_booking_configs_backend_update ON public.service_booking_configs FOR UPDATE TO karixo_backend_api
      USING (public.karixo_rls_specialist_profile_owner(specialist_id)) WITH CHECK (public.karixo_rls_specialist_profile_owner(specialist_id));
    CREATE POLICY karixo_specialist_services_backend_select ON public.specialist_services FOR SELECT TO karixo_backend_api
      USING (public.karixo_rls_specialist_profile_owner(specialist_id) OR (is_active AND public.karixo_rls_specialist_marketplace_visible(specialist_id)));
    CREATE POLICY karixo_specialist_services_backend_insert ON public.specialist_services FOR INSERT TO karixo_backend_api
      WITH CHECK (public.karixo_rls_specialist_profile_owner(specialist_id));
    CREATE POLICY karixo_specialist_services_backend_update ON public.specialist_services FOR UPDATE TO karixo_backend_api
      USING (public.karixo_rls_specialist_profile_owner(specialist_id)) WITH CHECK (public.karixo_rls_specialist_profile_owner(specialist_id));

    GRANT SELECT ON public.booking_settings,public.availability_rules,public.availability_exceptions,
      public.service_booking_configs,public.specialist_services TO karixo_backend_api;
    GRANT INSERT(specialist_id,is_booking_enabled,working_days,start_time,end_time,slot_duration_minutes,break_duration_minutes,buffer_minutes,
      daily_capacity,min_advance_hours,max_advance_days,timezone,updated_at) ON public.booking_settings TO karixo_backend_api;
    GRANT UPDATE(is_booking_enabled,working_days,start_time,end_time,slot_duration_minutes,break_duration_minutes,buffer_minutes,
      daily_capacity,min_advance_hours,max_advance_days,timezone,updated_at) ON public.booking_settings TO karixo_backend_api;
    GRANT INSERT(specialist_id,day_of_week,start_time,end_time,is_active) ON public.availability_rules TO karixo_backend_api;
    GRANT UPDATE(day_of_week,start_time,end_time,is_active) ON public.availability_rules TO karixo_backend_api;
    GRANT INSERT(specialist_id,exception_date,is_closed,custom_start,custom_end,reason) ON public.availability_exceptions TO karixo_backend_api;
    GRANT UPDATE(exception_date,is_closed,custom_start,custom_end,reason) ON public.availability_exceptions TO karixo_backend_api;
    GRANT INSERT(specialist_id,service_id,booking_type,service_category,booking_mode,is_deposit_required,deposit_percentage,deposit_amount,
      duration_minutes,price_override,is_active,delivery_modes,requires_visit,requires_scheduling,accepts_urgent,service_area_city_ids,
      service_radius_km,allows_outside_area,customer_prerequisites,accepts_milestone_work,updated_at)
      ON public.service_booking_configs TO karixo_backend_api;
    GRANT UPDATE(service_id,booking_type,service_category,booking_mode,is_deposit_required,deposit_percentage,deposit_amount,
      duration_minutes,price_override,is_active,delivery_modes,requires_visit,requires_scheduling,accepts_urgent,service_area_city_ids,
      service_radius_km,allows_outside_area,customer_prerequisites,accepts_milestone_work,updated_at)
      ON public.service_booking_configs TO karixo_backend_api;
    GRANT INSERT(specialist_id,service_id,price,is_active) ON public.specialist_services TO karixo_backend_api;
    GRANT UPDATE(service_id,price,is_active) ON public.specialist_services TO karixo_backend_api;
  END IF;
END
$booking_config_backend$;--> statement-breakpoint
DO $booking_config_admin$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_migrator') THEN
    GRANT SELECT,INSERT,UPDATE,DELETE ON public.booking_settings,public.availability_rules,public.availability_exceptions,
      public.service_booking_configs,public.specialist_services TO karixo_migrator;
  END IF;
END
$booking_config_admin$;
