-- Customer booking counters and restrictions influence trust and booking limits.
-- Keep them participant-readable but not participant-writable; only the private
-- booking event receipt consumer can derive their counters.
--> statement-breakpoint

REVOKE UPDATE(specialist_notes) ON public.bookings FROM karixo_runtime;--> statement-breakpoint
DO $booking_notes_backend_acl$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    REVOKE UPDATE(specialist_notes) ON public.bookings FROM karixo_backend_api;
  END IF;
END
$booking_notes_backend_acl$;--> statement-breakpoint

DROP POLICY IF EXISTS karixo_customer_booking_stats_runtime_insert ON public.customer_booking_stats;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_customer_booking_stats_runtime_update ON public.customer_booking_stats;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_customer_booking_stats_backend_insert ON public.customer_booking_stats;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_customer_booking_stats_backend_update ON public.customer_booking_stats;--> statement-breakpoint
REVOKE INSERT,UPDATE,DELETE ON public.customer_booking_stats FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
DO $customer_stats_backend_acl$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    REVOKE INSERT,UPDATE,DELETE ON public.customer_booking_stats FROM karixo_backend_api;
  END IF;
END
$customer_stats_backend_acl$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.karixo_rls_ensure_customer_booking_stats(p_client_id text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE actor text; actor_role text;
BEGIN
  actor:=public.karixo_rls_user_id();
  SELECT u.role::text INTO actor_role FROM public.users u
    JOIN public.client_profiles cp ON cp.user_id=u.id
   WHERE cp.id=p_client_id AND u.id=actor AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL;
  IF actor IS NULL OR actor_role IS NULL OR actor_role NOT IN ('client','admin','super_admin') THEN
    RAISE EXCEPTION 'verified client identity required for customer booking stats' USING ERRCODE='42501';
  END IF;
  INSERT INTO public.customer_booking_stats(id,client_id,user_id,total_bookings,reliability_score)
    VALUES ('cbs_'||p_client_id,p_client_id,actor,0,85)
    ON CONFLICT(client_id) DO NOTHING;
  IF NOT EXISTS(SELECT 1 FROM public.customer_booking_stats s WHERE s.client_id=p_client_id AND s.user_id=actor) THEN
    RAISE EXCEPTION 'customer stats ownership mismatch' USING ERRCODE='42501';
  END IF;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_ensure_customer_booking_stats(text) FROM PUBLIC,authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_ensure_customer_booking_stats(text) TO karixo_runtime;--> statement-breakpoint
DO $customer_stats_backend_execute$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    GRANT EXECUTE ON FUNCTION public.karixo_rls_ensure_customer_booking_stats(text) TO karixo_backend_api;
  END IF;
END
$customer_stats_backend_execute$;--> statement-breakpoint

-- The receipt is created only by karixo_rls_apply_booking_stats_event after a
-- validated append-only event. Its trigger applies customer-owned aggregate
-- deltas exactly once and in the same transaction as the booking transition.
CREATE OR REPLACE FUNCTION public.karixo_rls_apply_customer_booking_stats_receipt()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE e public.booking_events%ROWTYPE; b public.bookings%ROWTYPE;
  d_total integer:=0; d_completed integer:=0; d_cancelled integer:=0; d_no_show integer:=0; d_active integer:=0;
BEGIN
  SELECT * INTO e FROM public.booking_events WHERE id=NEW.event_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown customer booking stats event' USING ERRCODE='42501'; END IF;
  SELECT * INTO b FROM public.bookings WHERE id=e.booking_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown customer booking' USING ERRCODE='42501'; END IF;
  CASE e.action
    WHEN 'request' THEN d_total:=1; d_active:=1;
    WHEN 'customer_confirm' THEN d_completed:=1; d_active:=-1;
    WHEN 'confirm_completion' THEN d_completed:=1; d_active:=-1;
    WHEN 'auto_release' THEN d_completed:=1; d_active:=-1;
    WHEN 'cancel_by_client' THEN d_cancelled:=1; d_active:=-1;
    WHEN 'cancel_by_specialist' THEN d_active:=-1;
    WHEN 'mark_no_show' THEN d_no_show:=1; d_active:=-1;
    WHEN 'reject' THEN d_active:=-1;
    WHEN 'expire' THEN d_active:=-1;
    ELSE RETURN NEW;
  END CASE;

  INSERT INTO public.customer_booking_stats(id,client_id,user_id,total_bookings,completed_bookings,
    cancelled_by_customer,no_show_count,active_bookings_count,last_booking_at,reliability_score)
  VALUES ('cbs_'||b.client_id,b.client_id,b.user_id,d_total,d_completed,d_cancelled,d_no_show,
    greatest(d_active,0),CASE WHEN d_total=1 THEN e.created_at ELSE NULL END,85)
  ON CONFLICT(client_id) DO UPDATE SET
    total_bookings=greatest(0,public.customer_booking_stats.total_bookings+d_total),
    completed_bookings=greatest(0,public.customer_booking_stats.completed_bookings+d_completed),
    cancelled_by_customer=greatest(0,public.customer_booking_stats.cancelled_by_customer+d_cancelled),
    no_show_count=greatest(0,public.customer_booking_stats.no_show_count+d_no_show),
    active_bookings_count=greatest(0,public.customer_booking_stats.active_bookings_count+d_active),
    last_booking_at=CASE WHEN d_total=1 THEN e.created_at ELSE public.customer_booking_stats.last_booking_at END,
    updated_at=clock_timestamp()
  WHERE public.customer_booking_stats.user_id=b.user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'customer booking stats identity mismatch' USING ERRCODE='42501'; END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_apply_customer_booking_stats_receipt() FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
DROP TRIGGER IF EXISTS karixo_customer_booking_stats_receipt ON public.booking_stats_event_receipts;--> statement-breakpoint
CREATE TRIGGER karixo_customer_booking_stats_receipt
AFTER INSERT ON public.booking_stats_event_receipts
FOR EACH ROW EXECUTE FUNCTION public.karixo_rls_apply_customer_booking_stats_receipt();--> statement-breakpoint

-- The 0091 ledger guard proves that an update has a valid matching event. This
-- companion deferred check also binds which booking columns that action may
-- change, preventing (for example) a check-in event from extending its own
-- confirmation deadline or forging an approval timestamp.
CREATE OR REPLACE FUNCTION public.karixo_rls_booking_update_fields_allowed(
  p_action text,p_old jsonb,p_new jsonb
) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
  SELECT CASE p_action
    WHEN 'approve' THEN (p_old-ARRAY['status','confirmed_at','updated_at']) IS NOT DISTINCT FROM
                       (p_new-ARRAY['status','confirmed_at','updated_at'])
    WHEN 'complete_service' THEN (p_old-ARRAY['status','confirmation_deadline','auto_release_at','completed_at','updated_at']) IS NOT DISTINCT FROM
                                (p_new-ARRAY['status','confirmation_deadline','auto_release_at','completed_at','updated_at'])
    WHEN 'customer_confirm' THEN (p_old-ARRAY['status','customer_confirmed_at','updated_at']) IS NOT DISTINCT FROM
                                (p_new-ARRAY['status','customer_confirmed_at','updated_at'])
    WHEN 'confirm_completion' THEN (p_old-ARRAY['status','customer_confirmed_at','updated_at']) IS NOT DISTINCT FROM
                                  (p_new-ARRAY['status','customer_confirmed_at','updated_at'])
    WHEN 'auto_release' THEN (p_old-ARRAY['status','auto_release_at','customer_confirmed_at','updated_at']) IS NOT DISTINCT FROM
                            (p_new-ARRAY['status','auto_release_at','customer_confirmed_at','updated_at'])
    WHEN 'check_in' THEN (p_old-ARRAY['check_in_at','check_in_location','qr_code','updated_at']) IS NOT DISTINCT FROM
                        (p_new-ARRAY['check_in_at','check_in_location','qr_code','updated_at'])
    WHEN 'cancel_by_client' THEN (p_old-ARRAY['status','cancellation_reason','cancelled_at','updated_at']) IS NOT DISTINCT FROM
                                (p_new-ARRAY['status','cancellation_reason','cancelled_at','updated_at'])
    WHEN 'cancel_by_specialist' THEN (p_old-ARRAY['status','cancellation_reason','cancelled_at','updated_at']) IS NOT DISTINCT FROM
                                    (p_new-ARRAY['status','cancellation_reason','cancelled_at','updated_at'])
    ELSE (p_old-ARRAY['status','updated_at']) IS NOT DISTINCT FROM (p_new-ARRAY['status','updated_at'])
  END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_booking_update_fields_allowed(text,jsonb,jsonb) FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_enforce_booking_update_fields()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE effective_role text; v_actor_id text; authorized boolean:=false;
BEGIN
  effective_role:=nullif(current_setting('role',true),'none');
  IF effective_role IS NULL OR effective_role='' THEN effective_role:=session_user; END IF;
  IF effective_role NOT IN ('karixo_runtime','karixo_backend_api','karixo_worker') THEN
    IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname=effective_role AND (r.rolsuper OR r.rolbypassrls))
      OR session_user=(SELECT pg_catalog.pg_get_userbyid(c.relowner) FROM pg_catalog.pg_class c WHERE c.oid=TG_RELID) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'booking update role is not authorized' USING ERRCODE='42501';
  END IF;
  IF effective_role='karixo_worker' THEN
    SELECT EXISTS(SELECT 1 FROM public.booking_events e
      WHERE e.booking_id=NEW.id AND e.actor_id IS NULL AND e.actor_role='system' AND e.action='auto_release'
        AND e.from_status=OLD.status AND e.to_status=NEW.status
        AND public.karixo_rls_booking_update_fields_allowed(e.action,to_jsonb(OLD),to_jsonb(NEW))
        AND public.karixo_rls_booking_event_allowed(e.booking_id,e.actor_id,e.actor_role,e.from_status,e.to_status,e.action))
      INTO authorized;
  ELSE
    v_actor_id:=public.karixo_rls_user_id();
    SELECT EXISTS(SELECT 1 FROM public.booking_events e
      WHERE e.booking_id=NEW.id AND e.actor_id=v_actor_id
        AND e.from_status IS NOT DISTINCT FROM OLD.status AND e.to_status=NEW.status
        AND public.karixo_rls_booking_update_fields_allowed(e.action,to_jsonb(OLD),to_jsonb(NEW))
        AND public.karixo_rls_booking_event_allowed(e.booking_id,e.actor_id,e.actor_role,e.from_status,e.to_status,e.action))
      INTO authorized;
  END IF;
  IF NOT authorized THEN RAISE EXCEPTION 'booking update changed fields outside its authorized event action' USING ERRCODE='42501'; END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_enforce_booking_update_fields() FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
DROP TRIGGER IF EXISTS karixo_booking_update_fields_guard ON public.bookings;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER karixo_booking_update_fields_guard
AFTER UPDATE ON public.bookings DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
EXECUTE FUNCTION public.karixo_rls_enforce_booking_update_fields();
