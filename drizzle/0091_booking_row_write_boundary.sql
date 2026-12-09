-- Tighten the main booking relation after 0088 established participant RLS.
-- In particular, signed actors cannot use table DML to mint payment state or
-- skip the event/risk ledger, and public calendars receive only occupied slots.
--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.karixo_rls_booking_insert_allowed(p_booking public.bookings)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE actor_role text; expected_price numeric;
BEGIN
  IF p_booking.user_id IS DISTINCT FROM public.karixo_rls_user_id() THEN RETURN false; END IF;
  SELECT u.role::text INTO actor_role FROM public.users u WHERE u.id=p_booking.user_id
    AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL;
  IF actor_role IS NULL OR actor_role NOT IN ('client','admin','super_admin') THEN RETURN false; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.client_profiles cp WHERE cp.id=p_booking.client_id AND cp.user_id=p_booking.user_id)
     OR NOT public.karixo_rls_specialist_marketplace_visible(p_booking.specialist_id)
     OR NOT EXISTS(SELECT 1 FROM public.booking_settings bs WHERE bs.specialist_id=p_booking.specialist_id AND bs.is_booking_enabled)
     OR p_booking.booking_date<current_date
     OR p_booking.status::text NOT IN ('pending','confirmed')
     OR p_booking.booking_type::text NOT IN ('direct','approval_required')
     OR p_booking.booking_mode::text IN ('disabled')
     OR p_booking.risk_level NOT IN ('LOW','MEDIUM')
     OR p_booking.risk_score NOT BETWEEN 0 AND 100
     OR jsonb_typeof(p_booking.risk_reasons) IS DISTINCT FROM 'array'
     OR p_booking.price<0 OR p_booking.deposit_amount<0 OR p_booking.deposit_amount>p_booking.price
     OR p_booking.remaining_amount<>p_booking.price-p_booking.deposit_amount
     OR (NOT p_booking.is_deposit_required AND p_booking.deposit_amount<>0)
     OR p_booking.commission_amount<>0 OR p_booking.settlement_amount<>0
     OR p_booking.is_paid OR p_booking.deposit_paid OR p_booking.deposit_paid_at IS NOT NULL
     OR p_booking.payment_id IS NOT NULL OR p_booking.transaction_id IS NOT NULL OR p_booking.escrow_id IS NOT NULL
     OR p_booking.confirmation_deadline IS NOT NULL OR p_booking.auto_release_at IS NOT NULL
     OR p_booking.customer_confirmed_at IS NOT NULL OR p_booking.check_in_at IS NOT NULL
     OR p_booking.check_in_location IS NOT NULL OR p_booking.qr_code IS NOT NULL
     OR p_booking.confirmed_at IS NOT NULL OR p_booking.completed_at IS NOT NULL OR p_booking.cancelled_at IS NOT NULL THEN
    RETURN false;
  END IF;

  SELECT coalesce(sbc.price_override,s.min_price,0) INTO expected_price
  FROM public.services s
  LEFT JOIN public.service_booking_configs sbc
    ON sbc.specialist_id=p_booking.specialist_id AND sbc.service_id=p_booking.service_id AND sbc.is_active
  WHERE s.id=p_booking.service_id AND s.is_active;
  RETURN FOUND AND p_booking.price=expected_price;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_booking_insert_allowed(public.bookings) FROM PUBLIC,authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_booking_insert_allowed(public.bookings) TO karixo_runtime;--> statement-breakpoint
DO $booking_insert_helper_backend$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    GRANT EXECUTE ON FUNCTION public.karixo_rls_booking_insert_allowed(public.bookings) TO karixo_backend_api;
  END IF;
END
$booking_insert_helper_backend$;--> statement-breakpoint

DROP POLICY IF EXISTS karixo_bookings_runtime_insert ON public.bookings;--> statement-breakpoint
CREATE POLICY karixo_bookings_runtime_insert ON public.bookings FOR INSERT TO karixo_runtime
  WITH CHECK (public.karixo_rls_booking_insert_allowed(bookings));--> statement-breakpoint
REVOKE INSERT ON public.bookings FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
GRANT INSERT(id,specialist_id,client_id,user_id,service_id,booking_date,start_time,end_time,status,booking_type,
  price,client_notes,service_category,booking_mode,deposit_amount,remaining_amount,is_deposit_required,
  risk_level,risk_score,risk_reasons) ON public.bookings TO karixo_runtime;--> statement-breakpoint

DO $booking_insert_backend_policy$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    DROP POLICY IF EXISTS karixo_bookings_backend_insert ON public.bookings;
    CREATE POLICY karixo_bookings_backend_insert ON public.bookings FOR INSERT TO karixo_backend_api
      WITH CHECK (public.karixo_rls_booking_insert_allowed(bookings));
    REVOKE INSERT ON public.bookings FROM karixo_backend_api;
    GRANT INSERT(id,specialist_id,client_id,user_id,service_id,booking_date,start_time,end_time,status,booking_type,
      price,client_notes,service_category,booking_mode,deposit_amount,remaining_amount,is_deposit_required,
      risk_level,risk_score,risk_reasons) ON public.bookings TO karixo_backend_api;
  END IF;
END
$booking_insert_backend_policy$;--> statement-breakpoint

-- These fields are changed only by money-moving workflows outside the booking
-- state machine. No current bookings API/worker mutates them directly.
REVOKE UPDATE ON public.bookings FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
GRANT UPDATE(status,cancellation_reason,confirmation_deadline,auto_release_at,customer_confirmed_at,
  check_in_at,check_in_location,qr_code,confirmed_at,completed_at,cancelled_at,updated_at)
  ON public.bookings TO karixo_runtime;--> statement-breakpoint
DO $booking_update_backend_grants$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    REVOKE UPDATE ON public.bookings FROM karixo_backend_api;
    GRANT UPDATE(status,cancellation_reason,confirmation_deadline,auto_release_at,customer_confirmed_at,
      check_in_at,check_in_location,qr_code,confirmed_at,completed_at,cancelled_at,updated_at)
      ON public.bookings TO karixo_backend_api;
  END IF;
END
$booking_update_backend_grants$;--> statement-breakpoint

-- A direct, public availability caller must not depend on participant visibility
-- to bookings. Return only slot coordinates for non-terminal bookings, and only
-- for an approved, enabled marketplace calendar in the requested short range.
CREATE OR REPLACE FUNCTION public.karixo_rls_booked_slot_availability(
  p_specialist_id text,p_from date,p_to date
) RETURNS TABLE(booking_date date,start_time varchar(5),end_time varchar(5))
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
  SELECT b.booking_date,b.start_time,b.end_time
  FROM public.bookings b
  WHERE p_from IS NOT NULL AND p_to IS NOT NULL AND p_to>=p_from AND p_to-p_from<=31
    AND p_from>=current_date
    AND b.specialist_id=p_specialist_id AND b.booking_date BETWEEN p_from AND p_to
    AND b.status::text NOT IN ('cancelled','rejected','expired')
    AND EXISTS(SELECT 1 FROM public.booking_settings bs WHERE bs.specialist_id=p_specialist_id
      AND bs.is_booking_enabled AND p_to<=current_date+bs.max_advance_days)
    AND public.karixo_rls_specialist_marketplace_visible(p_specialist_id)
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_booked_slot_availability(text,date,date) FROM PUBLIC,authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_booked_slot_availability(text,date,date) TO karixo_runtime;--> statement-breakpoint
DO $booking_slots_backend_grant$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    GRANT EXECUTE ON FUNCTION public.karixo_rls_booked_slot_availability(text,date,date) TO karixo_backend_api;
  END IF;
END
$booking_slots_backend_grant$;--> statement-breakpoint

-- Status and audit writes must be indivisible. Existing RLS verifies the actor
-- and transition at event INSERT; this deferred constraint requires a matching
-- event and its derived-stat receipt before the booking transaction may commit.
CREATE OR REPLACE FUNCTION public.karixo_rls_enforce_booking_write_ledger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE effective_role text; privileged boolean:=false; v_actor_id text; matched boolean:=false;
  v_old_status public.booking_status; v_new_status public.booking_status;
BEGIN
  effective_role:=nullif(current_setting('role',true),'none');
  IF effective_role IS NULL OR effective_role='' THEN effective_role:=session_user; END IF;

  -- Table owners/superusers are outside the application-role threat boundary;
  -- all production runtime/backend/worker calls take the explicit checks below.
  IF effective_role NOT IN ('karixo_runtime','karixo_backend_api','karixo_worker') THEN
    SELECT r.rolsuper OR r.rolbypassrls INTO privileged FROM pg_catalog.pg_roles r WHERE r.rolname=effective_role;
    IF privileged THEN RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END; END IF;
    RAISE EXCEPTION 'booking write role is not authorized' USING ERRCODE='42501';
  END IF;

  IF TG_OP='DELETE' THEN
    RAISE EXCEPTION 'booking rows cannot be deleted by application roles' USING ERRCODE='42501';
  END IF;

  IF TG_OP='UPDATE' THEN
    -- The booking state machine is the only current writer. Financial fields,
    -- ownership, pricing, and identity references are immutable in this lane.
    IF (to_jsonb(NEW)-ARRAY['status','cancellation_reason','confirmation_deadline','auto_release_at',
        'customer_confirmed_at','check_in_at','check_in_location','qr_code','confirmed_at','completed_at',
        'cancelled_at','updated_at']) IS DISTINCT FROM
       (to_jsonb(OLD)-ARRAY['status','cancellation_reason','confirmation_deadline','auto_release_at',
        'customer_confirmed_at','check_in_at','check_in_location','qr_code','confirmed_at','completed_at',
        'cancelled_at','updated_at']) THEN
      RAISE EXCEPTION 'immutable booking fields cannot be changed' USING ERRCODE='42501';
    END IF;
  END IF;

  IF effective_role='karixo_worker' THEN
    IF TG_OP<>'UPDATE' OR OLD.status::text<>'waiting_confirmation' OR NEW.status::text<>'customer_confirmed'
       OR OLD.auto_release_at IS NULL OR OLD.auto_release_at>statement_timestamp()
       OR NEW.auto_release_at IS NOT NULL OR NEW.customer_confirmed_at IS NULL THEN
      RAISE EXCEPTION 'worker booking write is not an eligible auto-release' USING ERRCODE='42501';
    END IF;
    v_old_status:=OLD.status; v_new_status:=NEW.status;
    SELECT EXISTS(SELECT 1 FROM public.booking_events e JOIN public.booking_stats_event_receipts r ON r.event_id=e.id
      WHERE e.booking_id=NEW.id AND e.actor_id IS NULL AND e.actor_role='system' AND e.action='auto_release'
        AND e.from_status=v_old_status AND e.to_status=v_new_status
        AND e.created_at>=transaction_timestamp() AND r.processed_at>=transaction_timestamp()) INTO matched;
  ELSE
    v_actor_id:=public.karixo_rls_user_id();
    IF v_actor_id IS NULL OR NOT public.karixo_rls_booking_visible(NEW.user_id,NEW.specialist_id) THEN
      RAISE EXCEPTION 'booking write requires a verified participant identity' USING ERRCODE='42501';
    END IF;
    IF TG_OP='INSERT' THEN
      v_old_status:=NULL; v_new_status:=NEW.status;
      SELECT EXISTS(SELECT 1 FROM public.booking_events e JOIN public.booking_stats_event_receipts r ON r.event_id=e.id
        WHERE e.booking_id=NEW.id AND e.actor_id=v_actor_id AND e.action='request'
          AND e.from_status IS NULL AND e.to_status=v_new_status
          AND e.created_at>=transaction_timestamp() AND r.processed_at>=transaction_timestamp()
          AND public.karixo_rls_booking_event_allowed(e.booking_id,e.actor_id,e.actor_role,e.from_status,e.to_status,e.action))
        AND EXISTS(SELECT 1 FROM public.booking_risk_assessments risk WHERE risk.booking_id=NEW.id) INTO matched;
    ELSE
      v_old_status:=OLD.status; v_new_status:=NEW.status;
      SELECT EXISTS(SELECT 1 FROM public.booking_events e JOIN public.booking_stats_event_receipts r ON r.event_id=e.id
        WHERE e.booking_id=NEW.id AND e.from_status IS NOT DISTINCT FROM v_old_status AND e.to_status=v_new_status
          AND e.created_at>=transaction_timestamp() AND r.processed_at>=transaction_timestamp()
          AND ((e.actor_id=v_actor_id
            AND public.karixo_rls_booking_event_allowed(e.booking_id,e.actor_id,e.actor_role,e.from_status,e.to_status,e.action))
            OR (e.actor_id IS NULL AND e.actor_role='system' AND e.action='auto_release'
              AND OLD.status::text='waiting_confirmation' AND OLD.auto_release_at<=statement_timestamp()
              AND NEW.status::text='customer_confirmed' AND NEW.auto_release_at IS NULL
              AND NEW.customer_confirmed_at IS NOT NULL
              AND public.karixo_rls_booking_event_allowed(e.booking_id,e.actor_id,e.actor_role,e.from_status,e.to_status,e.action))))
        INTO matched;
    END IF;
  END IF;

  IF NOT matched THEN RAISE EXCEPTION 'booking write requires a valid same-transaction event and stats receipt'
    USING ERRCODE='23514'; END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_enforce_booking_write_ledger() FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
DROP TRIGGER IF EXISTS karixo_booking_write_ledger_guard ON public.bookings;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER karixo_booking_write_ledger_guard
AFTER INSERT OR UPDATE ON public.bookings
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
EXECUTE FUNCTION public.karixo_rls_enforce_booking_write_ledger();--> statement-breakpoint

-- The worker sees due rows plus the minimal post-transition marker required
-- by PostgreSQL UPDATE's SELECT-policy recheck. Its column grants remain limited
-- to id/status/auto_release_at and cannot expose customer, price, or payment data.
DO $booking_worker_select_policy$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_worker') THEN
    DROP POLICY IF EXISTS karixo_bookings_worker_select ON public.bookings;
    EXECUTE 'CREATE POLICY karixo_bookings_worker_select ON public.bookings FOR SELECT TO karixo_worker
      USING ((status::text=''waiting_confirmation'' AND auto_release_at<=statement_timestamp())
        OR (status::text=''customer_confirmed'' AND auto_release_at IS NULL))';
  END IF;
END
$booking_worker_select_policy$;
