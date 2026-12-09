-- Protect booking ledgers, derived specialist trust counters, risk records,
-- and temporary slot leases. Application actors are transaction-bound users;
-- cleanup is a bounded worker capability, never direct worker table access.
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_active_booking_client()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
  SELECT EXISTS(SELECT 1 FROM public.users u WHERE u.id=public.karixo_rls_user_id()
    AND u.role::text='client' AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL)
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_active_booking_client() FROM PUBLIC,authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_active_booking_client() TO karixo_runtime;--> statement-breakpoint
DO $booking_client_helper_backend$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    GRANT EXECUTE ON FUNCTION public.karixo_rls_active_booking_client() TO karixo_backend_api;
  END IF;
END
$booking_client_helper_backend$;--> statement-breakpoint

-- The event row must describe the already-committed-in-transaction booking
-- state, the real actor role, and an allowed state-machine edge. This prevents
-- participants from appending arbitrary audit history or acting as another role.
CREATE OR REPLACE FUNCTION public.karixo_rls_booking_event_allowed(
  p_booking_id text,p_actor_id text,p_actor_role text,p_from public.booking_status,
  p_to public.booking_status,p_action text
) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE b record; actor record; specialist_user_id text; participant boolean; edge_ok boolean:=false; role_ok boolean:=false;
BEGIN
  SELECT * INTO b FROM public.bookings WHERE id=p_booking_id;
  IF NOT FOUND OR b.status IS DISTINCT FROM p_to THEN RETURN false; END IF;
  IF p_actor_id IS NULL THEN
    RETURN p_action='auto_release' AND p_actor_role='system'
      AND p_from::text='waiting_confirmation' AND p_to::text='customer_confirmed'
      AND b.auto_release_at IS NULL AND b.status::text='customer_confirmed'
      AND (current_setting('role',true)='karixo_worker' OR public.karixo_rls_has_permission('bookings.automate'));
  END IF;
  IF p_actor_id IS DISTINCT FROM public.karixo_rls_user_id() THEN RETURN false; END IF;
  SELECT id,role::text AS role,is_active,deleted_at,suspended_at INTO actor
    FROM public.users WHERE id=p_actor_id;
  IF NOT FOUND OR NOT actor.is_active OR actor.deleted_at IS NOT NULL OR actor.suspended_at IS NOT NULL
     OR p_actor_role IS DISTINCT FROM actor.role THEN RETURN false; END IF;
  SELECT user_id INTO specialist_user_id FROM public.specialist_profiles WHERE id=b.specialist_id;
  participant:=b.user_id=p_actor_id OR specialist_user_id=p_actor_id;

  edge_ok:=CASE p_action
    WHEN 'request' THEN p_from IS NULL AND p_to::text IN ('pending','confirmed') AND b.user_id=p_actor_id
    WHEN 'approve' THEN p_from::text='pending' AND p_to::text='confirmed'
    WHEN 'reject' THEN p_from::text='pending' AND p_to::text='rejected'
    WHEN 'request_payment' THEN p_from::text IN ('pending','confirmed') AND p_to::text='payment_pending'
    WHEN 'confirm_payment' THEN p_from::text='payment_pending' AND p_to::text='paid'
    WHEN 'check_in' THEN p_from=p_to AND p_to::text IN ('confirmed','paid') AND b.check_in_at IS NOT NULL
    WHEN 'start_service' THEN p_from::text IN ('confirmed','paid') AND p_to::text='in_progress'
    WHEN 'complete_service' THEN p_from::text='in_progress' AND p_to::text='waiting_confirmation'
    WHEN 'customer_confirm' THEN p_from::text IN ('waiting_confirmation','completed') AND p_to::text='customer_confirmed'
    WHEN 'confirm_completion' THEN p_from::text IN ('waiting_confirmation','completed') AND p_to::text='customer_confirmed'
    WHEN 'auto_release' THEN p_from::text='waiting_confirmation' AND p_to::text='customer_confirmed'
    WHEN 'request_settlement' THEN p_from::text='customer_confirmed' AND p_to::text='waiting_settlement'
    WHEN 'settle' THEN p_from::text IN ('waiting_settlement','customer_confirmed') AND p_to::text='settled'
    WHEN 'cancel_by_client' THEN p_from::text IN ('pending','confirmed','payment_pending','paid','waiting_confirmation') AND p_to::text='cancelled'
    WHEN 'cancel_by_specialist' THEN p_from::text IN ('pending','confirmed','payment_pending','paid','waiting_confirmation') AND p_to::text='cancelled'
    WHEN 'expire' THEN p_from::text IN ('pending','confirmed','payment_pending') AND p_to::text='expired'
    WHEN 'open_dispute' THEN p_from::text IN ('paid','in_progress','waiting_confirmation','completed','customer_confirmed') AND p_to::text='disputed'
    WHEN 'mark_no_show' THEN p_from::text IN ('confirmed','paid','in_progress','waiting_confirmation') AND p_to::text='no_show'
    ELSE false END;
  IF NOT edge_ok THEN RETURN false; END IF;

  role_ok:=CASE p_action
    WHEN 'request' THEN actor.role IN ('client','admin','super_admin') AND b.user_id=p_actor_id
    WHEN 'approve' THEN specialist_user_id=p_actor_id OR public.karixo_rls_has_permission('requests.view')
    WHEN 'reject' THEN specialist_user_id=p_actor_id OR public.karixo_rls_has_permission('requests.view')
    WHEN 'request_payment' THEN b.user_id=p_actor_id OR public.karixo_rls_has_permission('requests.view')
    WHEN 'confirm_payment' THEN b.user_id=p_actor_id OR public.karixo_rls_has_permission('finance.transactions.view')
    WHEN 'check_in' THEN participant OR public.karixo_rls_has_permission('requests.view')
    WHEN 'start_service' THEN specialist_user_id=p_actor_id OR public.karixo_rls_has_permission('requests.view')
    WHEN 'complete_service' THEN specialist_user_id=p_actor_id OR public.karixo_rls_has_permission('requests.view')
    WHEN 'customer_confirm' THEN b.user_id=p_actor_id OR public.karixo_rls_has_permission('requests.view')
    WHEN 'confirm_completion' THEN b.user_id=p_actor_id OR public.karixo_rls_has_permission('requests.view')
    WHEN 'auto_release' THEN public.karixo_rls_has_permission('bookings.automate')
    WHEN 'request_settlement' THEN specialist_user_id=p_actor_id OR public.karixo_rls_has_permission('finance.settlement.manage')
    WHEN 'settle' THEN public.karixo_rls_has_permission('finance.settlement.manage')
    WHEN 'cancel_by_client' THEN b.user_id=p_actor_id OR public.karixo_rls_has_permission('requests.view')
    WHEN 'cancel_by_specialist' THEN specialist_user_id=p_actor_id OR public.karixo_rls_has_permission('requests.view')
    WHEN 'expire' THEN public.karixo_rls_has_permission('requests.view')
    WHEN 'open_dispute' THEN participant OR public.karixo_rls_has_permission('disputes.manage')
    WHEN 'mark_no_show' THEN specialist_user_id=p_actor_id OR public.karixo_rls_has_permission('requests.view')
    ELSE false END;
  RETURN role_ok;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_booking_event_allowed(text,text,text,public.booking_status,public.booking_status,text) FROM PUBLIC,authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_booking_event_allowed(text,text,text,public.booking_status,public.booking_status,text) TO karixo_runtime;--> statement-breakpoint
DO $booking_event_helper_backend$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    GRANT EXECUTE ON FUNCTION public.karixo_rls_booking_event_allowed(text,text,text,public.booking_status,public.booking_status,text) TO karixo_backend_api;
  END IF;
END
$booking_event_helper_backend$;--> statement-breakpoint

DROP POLICY IF EXISTS karixo_booking_events_runtime_insert ON public.booking_events;--> statement-breakpoint
CREATE POLICY karixo_booking_events_runtime_insert ON public.booking_events FOR INSERT TO karixo_runtime
  WITH CHECK (public.karixo_rls_booking_event_allowed(booking_id,actor_id,actor_role,from_status,to_status,action));--> statement-breakpoint
DO $booking_event_backend_policy$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    DROP POLICY IF EXISTS karixo_booking_events_backend_insert ON public.booking_events;
    CREATE POLICY karixo_booking_events_backend_insert ON public.booking_events FOR INSERT TO karixo_backend_api
      WITH CHECK (public.karixo_rls_booking_event_allowed(booking_id,actor_id,actor_role,from_status,to_status,action));
  END IF;
END
$booking_event_backend_policy$;--> statement-breakpoint

-- Specialist stats are derived state, not user-editable profile content. The
-- signed owner may initialize an empty row; only the private event consumer
-- below can increment or derive trust/limitation fields.
ALTER TABLE public.specialist_booking_stats ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_specialist_booking_stats_runtime_select ON public.specialist_booking_stats;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_specialist_booking_stats_runtime_insert ON public.specialist_booking_stats;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_specialist_booking_stats_runtime_update ON public.specialist_booking_stats;--> statement-breakpoint
CREATE POLICY karixo_specialist_booking_stats_runtime_select ON public.specialist_booking_stats FOR SELECT TO karixo_runtime
  USING (public.karixo_rls_specialist_profile_owner(specialist_id)
    OR public.karixo_rls_has_permission('requests.view')
    OR (public.karixo_rls_active_booking_client() AND public.karixo_rls_specialist_marketplace_visible(specialist_id)));--> statement-breakpoint
CREATE POLICY karixo_specialist_booking_stats_runtime_insert ON public.specialist_booking_stats FOR INSERT TO karixo_runtime
  WITH CHECK (id=specialist_id AND total_bookings=0 AND public.karixo_rls_specialist_profile_owner(specialist_id));--> statement-breakpoint
REVOKE ALL ON public.specialist_booking_stats FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
GRANT SELECT ON public.specialist_booking_stats TO karixo_runtime;--> statement-breakpoint
GRANT INSERT(id,specialist_id,total_bookings) ON public.specialist_booking_stats TO karixo_runtime;--> statement-breakpoint

DO $booking_stats_backend_policy$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    REVOKE ALL ON public.specialist_booking_stats FROM karixo_backend_api;
    CREATE POLICY karixo_specialist_booking_stats_backend_select ON public.specialist_booking_stats FOR SELECT TO karixo_backend_api
      USING (public.karixo_rls_specialist_profile_owner(specialist_id)
        OR public.karixo_rls_has_permission('requests.view')
        OR (public.karixo_rls_active_booking_client() AND public.karixo_rls_specialist_marketplace_visible(specialist_id)));
    CREATE POLICY karixo_specialist_booking_stats_backend_insert ON public.specialist_booking_stats FOR INSERT TO karixo_backend_api
      WITH CHECK (id=specialist_id AND total_bookings=0 AND public.karixo_rls_specialist_profile_owner(specialist_id));
    GRANT SELECT ON public.specialist_booking_stats TO karixo_backend_api;
    GRANT INSERT(id,specialist_id,total_bookings) ON public.specialist_booking_stats TO karixo_backend_api;
  END IF;
END
$booking_stats_backend_policy$;--> statement-breakpoint

-- Risk rows are immutable and linked to the exact booking/client/specialist.
-- Runtime has no read/update/delete grant: scores remain internal risk data.
ALTER TABLE public.booking_risk_assessments ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_booking_risk_assessments_runtime_insert ON public.booking_risk_assessments;--> statement-breakpoint
CREATE POLICY karixo_booking_risk_assessments_runtime_insert ON public.booking_risk_assessments FOR INSERT TO karixo_runtime
  WITH CHECK (EXISTS(SELECT 1 FROM public.bookings b WHERE b.id=booking_id AND b.user_id=public.karixo_rls_user_id()
    AND b.specialist_id=booking_risk_assessments.specialist_id AND b.client_id=booking_risk_assessments.client_id)
    AND customer_risk_score BETWEEN 0 AND 100 AND specialist_risk_score BETWEEN 0 AND 100
    AND overall_risk_level IN ('LOW','MEDIUM','HIGH')
    AND action_taken IN ('allow','require_approval','require_deposit','limit','block'));
REVOKE ALL ON public.booking_risk_assessments FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
GRANT INSERT(booking_id,specialist_id,client_id,customer_risk_score,specialist_risk_score,overall_risk_level,
  customer_reasons,specialist_reasons,action_taken) ON public.booking_risk_assessments TO karixo_runtime;--> statement-breakpoint
DO $booking_risk_backend$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    REVOKE ALL ON public.booking_risk_assessments FROM karixo_backend_api;
    CREATE POLICY karixo_booking_risk_assessments_backend_insert ON public.booking_risk_assessments FOR INSERT TO karixo_backend_api
      WITH CHECK (EXISTS(SELECT 1 FROM public.bookings b WHERE b.id=booking_id AND b.user_id=public.karixo_rls_user_id()
        AND b.specialist_id=booking_risk_assessments.specialist_id AND b.client_id=booking_risk_assessments.client_id)
        AND customer_risk_score BETWEEN 0 AND 100 AND specialist_risk_score BETWEEN 0 AND 100
        AND overall_risk_level IN ('LOW','MEDIUM','HIGH')
        AND action_taken IN ('allow','require_approval','require_deposit','limit','block'));
    GRANT INSERT(booking_id,specialist_id,client_id,customer_risk_score,specialist_risk_score,overall_risk_level,
      customer_reasons,specialist_reasons,action_taken) ON public.booking_risk_assessments TO karixo_backend_api;
  END IF;
END
$booking_risk_backend$;--> statement-breakpoint

-- The only routine allowed to mutate specialist reliability counters consumes
-- one verified booking event at most once. The ungranted receipt table makes
-- retries idempotent and the function derives deltas from the immutable event.
CREATE TABLE IF NOT EXISTS public.booking_stats_event_receipts (
  event_id uuid PRIMARY KEY REFERENCES public.booking_events(id) ON DELETE CASCADE,
  processed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);--> statement-breakpoint
REVOKE ALL ON public.booking_stats_event_receipts FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_apply_booking_stats_event(p_event_id uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE e record; b record; prior public.specialist_booking_stats%ROWTYPE;
  total integer; completed integer; cancelled_spec integer; no_shows integer; delayed integer;
  active integer; disputes integer; avg_response integer; reliability integer; trust text;
  d_total integer:=0; d_completed integer:=0; d_cancel_spec integer:=0; d_cancel_client integer:=0;
  d_no_show integer:=0; d_delayed integer:=0; d_disputes integer:=0; d_active integer:=0;
  event_time timestamptz:=clock_timestamp();
BEGIN
  -- The event's INSERT policy validates actor, role, and transition exactly
  -- once, while the booking is in the event's target state. Do not rerun that
  -- caller-sensitive check here: workers and privileged maintenance callers
  -- need to consume valid historical events after later transitions have
  -- advanced the booking again. Event rows are append-only to application
  -- actors, and this narrowly granted routine derives deltas from the ledger.
  SELECT * INTO e FROM public.booking_events WHERE id=p_event_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown booking stats event' USING ERRCODE='42501'; END IF;
  SELECT * INTO b FROM public.bookings WHERE id=e.booking_id;
  INSERT INTO public.booking_stats_event_receipts(event_id) VALUES(p_event_id) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN false; END IF;

  IF e.action='request' THEN
    INSERT INTO public.specialist_booking_stats(id,specialist_id,total_bookings,active_bookings_count,last_booking_at,updated_at)
      VALUES(b.specialist_id,b.specialist_id,1,1,event_time,event_time)
      ON CONFLICT(specialist_id) DO UPDATE SET
        total_bookings=public.specialist_booking_stats.total_bookings+1,
        active_bookings_count=coalesce(public.specialist_booking_stats.active_bookings_count,0)+1,
        last_booking_at=event_time,updated_at=event_time;
    RETURN true;
  END IF;

  IF e.action IN ('customer_confirm','confirm_completion','auto_release') THEN d_completed:=1; d_active:=-1; END IF;
  IF e.action='cancel_by_specialist' THEN d_cancel_spec:=1; d_active:=-1; END IF;
  IF e.action='cancel_by_client' THEN d_cancel_client:=1; d_active:=-1; END IF;
  IF e.action='mark_no_show' THEN d_no_show:=1; d_active:=-1; END IF;
  IF e.action='open_dispute' THEN d_disputes:=1; END IF;
  IF e.action='start_service' AND clock_timestamp() > (b.booking_date + b.start_time::time + interval '15 minutes') THEN d_delayed:=1; END IF;
  IF d_completed=0 AND d_cancel_spec=0 AND d_cancel_client=0 AND d_no_show=0 AND d_disputes=0 AND d_delayed=0 THEN RETURN true; END IF;

  INSERT INTO public.specialist_booking_stats(id,specialist_id) VALUES(b.specialist_id,b.specialist_id)
    ON CONFLICT(specialist_id) DO NOTHING;
  SELECT * INTO prior FROM public.specialist_booking_stats WHERE specialist_id=b.specialist_id FOR UPDATE;
  total:=greatest(coalesce(prior.total_bookings,0),1);
  completed:=coalesce(prior.completed_bookings,0)+d_completed;
  cancelled_spec:=coalesce(prior.cancelled_by_specialist,0)+d_cancel_spec;
  no_shows:=coalesce(prior.no_show_count,0)+d_no_show;
  delayed:=coalesce(prior.delayed_start_count,0)+d_delayed;
  disputes:=coalesce(prior.dispute_count,0)+d_disputes;
  active:=greatest(coalesce(prior.active_bookings_count,0)+d_active,0);
  avg_response:=coalesce(nullif(prior.avg_response_minutes,0),30);
  reliability:=round(
    0.4*((completed::numeric/total)*100)
    +0.3*greatest(0,100-((cancelled_spec+no_shows)::numeric/total)*100)
    +0.2*(CASE WHEN avg_response>120 THEN 25 WHEN avg_response>60 THEN 50 WHEN avg_response>30 THEN 75 WHEN avg_response>15 THEN 90 ELSE 100 END)
    +0.1*(100-no_shows*2)
  )::integer;
  reliability:=least(100,greatest(0,reliability));
  trust:=CASE WHEN reliability>=90 THEN 'trusted' WHEN reliability>=75 THEN 'reliable' WHEN reliability>=50 THEN 'normal' ELSE 'limited' END;
  UPDATE public.specialist_booking_stats SET
    completed_bookings=completed,cancelled_by_specialist=cancelled_spec,
    cancelled_by_client=coalesce(prior.cancelled_by_client,0)+d_cancel_client,
    no_show_count=no_shows,delayed_start_count=delayed,dispute_count=disputes,
    active_bookings_count=active,booking_reliability_score=reliability,trust_level=trust,
    last_no_show_at=CASE WHEN d_no_show=1 THEN event_time ELSE prior.last_no_show_at END,
    is_booking_limited=CASE WHEN no_shows>=3 OR coalesce(prior.is_booking_limited,false) THEN true ELSE false END,
    is_booking_disabled=CASE WHEN no_shows>=5 OR coalesce(prior.is_booking_disabled,false) THEN true ELSE false END,
    limited_reason=CASE WHEN no_shows>=5 THEN '5 No Show — رزرو غیرفعال شد'
      WHEN no_shows>=3 THEN '3 No Show — ظرفیت محدود شد' ELSE prior.limited_reason END,
    updated_at=event_time
  WHERE specialist_id=b.specialist_id;
  RETURN true;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_apply_booking_stats_event(uuid) FROM PUBLIC,authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_apply_booking_stats_event(uuid) TO karixo_runtime;--> statement-breakpoint
DO $booking_stats_function_grants$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    GRANT EXECUTE ON FUNCTION public.karixo_rls_apply_booking_stats_event(uuid) TO karixo_backend_api;
  END IF;
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_worker') THEN
    GRANT EXECUTE ON FUNCTION public.karixo_rls_apply_booking_stats_event(uuid) TO karixo_worker;
  END IF;
END
$booking_stats_function_grants$;--> statement-breakpoint

-- Slot lease rows are visible/writable to their client holder only. Availability
-- gets a server-side projection with no user identifier or lease id. The worker
-- receives one bounded purge function and no direct table access.
ALTER TABLE public.slot_reservations ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_slot_reservations_runtime_select ON public.slot_reservations;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_slot_reservations_runtime_insert ON public.slot_reservations;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_slot_reservations_runtime_update ON public.slot_reservations;--> statement-breakpoint
CREATE POLICY karixo_slot_reservations_runtime_select ON public.slot_reservations FOR SELECT TO karixo_runtime
  USING (reserved_by=public.karixo_rls_user_id());--> statement-breakpoint
CREATE POLICY karixo_slot_reservations_runtime_insert ON public.slot_reservations FOR INSERT TO karixo_runtime
  WITH CHECK (reserved_by=public.karixo_rls_user_id() AND public.karixo_rls_active_booking_client()
    AND public.karixo_rls_specialist_marketplace_visible(specialist_id)
    AND EXISTS(SELECT 1 FROM public.booking_settings bs WHERE bs.specialist_id=slot_reservations.specialist_id AND bs.is_booking_enabled));--> statement-breakpoint
CREATE POLICY karixo_slot_reservations_runtime_update ON public.slot_reservations FOR UPDATE TO karixo_runtime
  USING (reserved_by=public.karixo_rls_user_id() AND public.karixo_rls_active_booking_client())
  WITH CHECK (reserved_by=public.karixo_rls_user_id() AND public.karixo_rls_active_booking_client()
    AND status IN ('active','released','consumed'));--> statement-breakpoint
REVOKE ALL ON public.slot_reservations FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
GRANT SELECT(id,specialist_id,booking_date,start_time,reserved_by,expires_at,status,created_at) ON public.slot_reservations TO karixo_runtime;--> statement-breakpoint
GRANT INSERT(specialist_id,booking_date,start_time,reserved_by,expires_at) ON public.slot_reservations TO karixo_runtime;--> statement-breakpoint
GRANT UPDATE(status,expires_at) ON public.slot_reservations TO karixo_runtime;--> statement-breakpoint

DO $slot_reservations_backend$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    REVOKE ALL ON public.slot_reservations FROM karixo_backend_api;
    CREATE POLICY karixo_slot_reservations_backend_select ON public.slot_reservations FOR SELECT TO karixo_backend_api
      USING (reserved_by=public.karixo_rls_user_id());
    CREATE POLICY karixo_slot_reservations_backend_insert ON public.slot_reservations FOR INSERT TO karixo_backend_api
      WITH CHECK (reserved_by=public.karixo_rls_user_id() AND public.karixo_rls_active_booking_client()
        AND public.karixo_rls_specialist_marketplace_visible(specialist_id)
        AND EXISTS(SELECT 1 FROM public.booking_settings bs WHERE bs.specialist_id=slot_reservations.specialist_id AND bs.is_booking_enabled));
    CREATE POLICY karixo_slot_reservations_backend_update ON public.slot_reservations FOR UPDATE TO karixo_backend_api
      USING (reserved_by=public.karixo_rls_user_id() AND public.karixo_rls_active_booking_client())
      WITH CHECK (reserved_by=public.karixo_rls_user_id() AND public.karixo_rls_active_booking_client() AND status IN ('active','released','consumed'));
    GRANT SELECT(id,specialist_id,booking_date,start_time,reserved_by,expires_at,status,created_at) ON public.slot_reservations TO karixo_backend_api;
    GRANT INSERT(specialist_id,booking_date,start_time,reserved_by,expires_at) ON public.slot_reservations TO karixo_backend_api;
    GRANT UPDATE(status,expires_at) ON public.slot_reservations TO karixo_backend_api;
  END IF;
END
$slot_reservations_backend$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.karixo_rls_active_slot_reservations(p_specialist_id text,p_dates date[] DEFAULT NULL)
RETURNS TABLE(booking_date date,start_time varchar(5),held_by_caller boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
  SELECT sr.booking_date,sr.start_time,(sr.reserved_by=public.karixo_rls_user_id())
  FROM public.slot_reservations sr
  WHERE sr.specialist_id=p_specialist_id AND sr.status='active' AND sr.expires_at>statement_timestamp()
    AND (p_dates IS NULL OR sr.booking_date=ANY(p_dates))
    AND EXISTS(SELECT 1 FROM public.booking_settings bs WHERE bs.specialist_id=p_specialist_id AND bs.is_booking_enabled)
    AND (public.karixo_rls_specialist_marketplace_visible(p_specialist_id)
      OR public.karixo_rls_specialist_profile_owner(p_specialist_id))
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_active_slot_reservations(text,date[]) FROM PUBLIC,authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_active_slot_reservations(text,date[]) TO karixo_runtime;--> statement-breakpoint
DO $active_slot_reservations_backend$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    GRANT EXECUTE ON FUNCTION public.karixo_rls_active_slot_reservations(text,date[]) TO karixo_backend_api;
  END IF;
END
$active_slot_reservations_backend$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.karixo_rls_purge_slot_reservations(p_limit integer)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE deleted_count integer;
BEGIN
  IF p_limit IS NULL OR p_limit<1 OR p_limit>5000 THEN
    RAISE EXCEPTION 'invalid slot cleanup batch size' USING ERRCODE='22023';
  END IF;
  WITH batch AS (
    SELECT id FROM public.slot_reservations
    WHERE (status='active' AND expires_at<statement_timestamp())
       OR (status<>'active' AND created_at<statement_timestamp()-interval '10 minutes')
    ORDER BY created_at,id
    FOR UPDATE SKIP LOCKED
    LIMIT p_limit
  )
  DELETE FROM public.slot_reservations sr USING batch WHERE sr.id=batch.id;
  GET DIAGNOSTICS deleted_count=ROW_COUNT;
  RETURN deleted_count;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_purge_slot_reservations(integer) FROM PUBLIC,authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_purge_slot_reservations(integer) TO karixo_runtime;--> statement-breakpoint
DO $slot_purge_grants$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_worker') THEN
    GRANT EXECUTE ON FUNCTION public.karixo_rls_purge_slot_reservations(integer) TO karixo_worker;
  END IF;
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    GRANT EXECUTE ON FUNCTION public.karixo_rls_purge_slot_reservations(integer) TO karixo_backend_api;
  END IF;
END
$slot_purge_grants$;
