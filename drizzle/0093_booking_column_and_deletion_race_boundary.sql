-- Participants and staff do not need the internal booking risk decision or the
-- operational event payload. Remove table-wide SELECT and grant only the
-- non-risk booking columns and payload-free event fields used by current callers.
--> statement-breakpoint
REVOKE SELECT ON public.bookings FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
GRANT SELECT(id,specialist_id,client_id,user_id,service_id,booking_date,start_time,end_time,status,booking_type,price,
  cancellation_reason,client_notes,confirmation_deadline,auto_release_at,customer_confirmed_at,check_in_at,
  service_category,booking_mode,deposit_amount,remaining_amount,is_deposit_required,confirmed_at,completed_at,
  cancelled_at,created_at,updated_at) ON public.bookings TO karixo_runtime;--> statement-breakpoint
REVOKE SELECT(risk_level,risk_score,risk_reasons,request_id,offer_id,transaction_id,payment_id,escrow_id,
  commission_amount,settlement_amount,is_paid,deposit_paid,deposit_paid_at,specialist_notes,check_in_location,qr_code)
  ON public.bookings FROM karixo_runtime;--> statement-breakpoint
DO $booking_column_acl_backend$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    REVOKE SELECT ON public.bookings FROM karixo_backend_api;
    GRANT SELECT(id,specialist_id,client_id,user_id,service_id,booking_date,start_time,end_time,status,booking_type,price,
      cancellation_reason,client_notes,confirmation_deadline,auto_release_at,customer_confirmed_at,check_in_at,
      service_category,booking_mode,deposit_amount,remaining_amount,is_deposit_required,confirmed_at,completed_at,
      cancelled_at,created_at,updated_at) ON public.bookings TO karixo_backend_api;
    REVOKE SELECT(risk_level,risk_score,risk_reasons,request_id,offer_id,transaction_id,payment_id,escrow_id,
      commission_amount,settlement_amount,is_paid,deposit_paid,deposit_paid_at,specialist_notes,check_in_location,qr_code)
      ON public.bookings FROM karixo_backend_api;
  END IF;
END
$booking_column_acl_backend$;--> statement-breakpoint

-- Keep internal payment references available only inside this narrowly scoped
-- decision routine. Browser routes receive a decision code, never the IDs.
CREATE OR REPLACE FUNCTION public.karixo_rls_booking_payment_boundary(p_booking_id text,p_action text)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE b public.bookings%ROWTYPE; actor text;
BEGIN
  actor:=public.karixo_rls_user_id();
  IF actor IS NULL OR p_booking_id IS NULL OR p_action IS NULL THEN
    RAISE EXCEPTION 'verified booking identity and action required' USING ERRCODE='42501';
  END IF;
  SELECT * INTO b FROM public.bookings x WHERE x.id=p_booking_id
    AND public.karixo_rls_booking_visible(x.user_id,x.specialist_id);
  IF NOT FOUND THEN RAISE EXCEPTION 'booking is not visible to caller' USING ERRCODE='42501'; END IF;
  IF p_action IN ('request','request_payment','confirm_payment','request_settlement','settle','auto_release') THEN
    RETURN 'SERVER_OWNED_ACTION';
  END IF;
  IF (p_action IN ('cancel_by_client','cancel_by_specialist','expire','reject','mark_no_show')
      AND (b.is_paid OR b.deposit_paid OR b.payment_id IS NOT NULL OR b.transaction_id IS NOT NULL
        OR b.escrow_id IS NOT NULL OR b.request_id IS NOT NULL OR b.offer_id IS NOT NULL
        OR b.status::text IN ('paid','payment_pending')))
     OR (p_action='start_service' AND (b.is_paid OR b.deposit_paid OR b.payment_id IS NOT NULL
        OR b.transaction_id IS NOT NULL OR b.escrow_id IS NOT NULL OR b.request_id IS NOT NULL
        OR b.offer_id IS NOT NULL OR b.status::text IN ('paid','payment_pending')
        OR b.is_deposit_required OR b.deposit_amount<>0)) THEN
    RETURN 'BOOKING_PAYMENT_REVIEW_REQUIRED';
  END IF;
  RETURN NULL;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_booking_payment_boundary(text,text) FROM PUBLIC,authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_booking_payment_boundary(text,text) TO karixo_runtime;--> statement-breakpoint
DO $booking_payment_boundary_backend$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    GRANT EXECUTE ON FUNCTION public.karixo_rls_booking_payment_boundary(text,text) TO karixo_backend_api;
  END IF;
END
$booking_payment_boundary_backend$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.karixo_rls_booking_payment_preview_boundary(p_booking_id text)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE actor text; actor_role text; b public.bookings%ROWTYPE;
BEGIN
  actor:=public.karixo_rls_user_id();
  SELECT u.role::text INTO actor_role FROM public.users u
    WHERE u.id=actor AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL;
  IF actor IS NULL OR actor_role<>'client' THEN RETURN 'BOOKING_NOT_FOUND'; END IF;
  SELECT * INTO b FROM public.bookings WHERE id=p_booking_id AND user_id=actor;
  IF NOT FOUND THEN RETURN 'BOOKING_NOT_FOUND'; END IF;
  IF b.request_id IS NOT NULL OR b.offer_id IS NOT NULL THEN RETURN 'MARKETPLACE_PAYMENT_REQUIRED'; END IF;
  IF b.status::text<>'confirmed' OR b.is_paid OR b.deposit_paid OR b.payment_id IS NOT NULL
     OR b.transaction_id IS NOT NULL OR b.escrow_id IS NOT NULL THEN RETURN 'BOOKING_PAYMENT_STATE_UNSUPPORTED'; END IF;
  IF b.is_deposit_required OR b.deposit_amount<>0 OR b.remaining_amount<>b.price THEN
    RETURN 'BOOKING_DEPOSIT_NOT_SUPPORTED';
  END IF;
  RETURN NULL;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_booking_payment_preview_boundary(text) FROM PUBLIC,authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_booking_payment_preview_boundary(text) TO karixo_runtime;--> statement-breakpoint
DO $booking_payment_preview_backend$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    GRANT EXECUTE ON FUNCTION public.karixo_rls_booking_payment_preview_boundary(text) TO karixo_backend_api;
  END IF;
END
$booking_payment_preview_backend$;--> statement-breakpoint

-- booking_events.metadata has included risk assessments, IPs and check-in
-- details. Keep the event ledger readable but withhold its unneeded payload.
REVOKE SELECT ON public.booking_events FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
GRANT SELECT(id,booking_id,actor_id,actor_role,from_status,to_status,action,description,created_at)
  ON public.booking_events TO karixo_runtime;--> statement-breakpoint
DO $booking_event_column_acl_backend$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    REVOKE SELECT ON public.booking_events FROM karixo_backend_api;
    GRANT SELECT(id,booking_id,actor_id,actor_role,from_status,to_status,action,description,created_at)
      ON public.booking_events TO karixo_backend_api;
  END IF;
END
$booking_event_column_acl_backend$;--> statement-breakpoint

-- The row-level policies still choose which booking a caller may see; these
-- column grants ensure no participant or staff caller can select risk material.
-- Keep worker's earlier id/status/auto_release_at-only SELECT grant unchanged.

-- Serialize app inserts against account deletion's existing user-row FOR UPDATE.
-- Whichever operation acquires the user row first commits first; the loser must
-- re-evaluate active/deleted state or the active-booking query.
CREATE OR REPLACE FUNCTION public.karixo_rls_booking_insert_allowed(p_booking public.bookings)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE actor_role text; expected_price numeric;
BEGIN
  IF p_booking.user_id IS DISTINCT FROM public.karixo_rls_user_id() THEN RETURN false; END IF;
  SELECT u.role::text INTO actor_role FROM public.users u WHERE u.id=p_booking.user_id
    AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL FOR KEY SHARE;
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

CREATE OR REPLACE FUNCTION public.karixo_rls_lock_booking_owner()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE effective_role text;
BEGIN
  effective_role:=nullif(current_setting('role',true),'none');
  IF effective_role IS NULL OR effective_role='' THEN effective_role:=session_user; END IF;
  IF effective_role IN ('karixo_runtime','karixo_backend_api','karixo_worker') THEN
    PERFORM 1 FROM public.users u WHERE u.id=NEW.user_id FOR KEY SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'booking owner is missing' USING ERRCODE='23503'; END IF;
  END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_lock_booking_owner() FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
DROP TRIGGER IF EXISTS karixo_booking_owner_lock ON public.bookings;--> statement-breakpoint
CREATE TRIGGER karixo_booking_owner_lock
BEFORE UPDATE ON public.bookings FOR EACH ROW
EXECUTE FUNCTION public.karixo_rls_lock_booking_owner();
