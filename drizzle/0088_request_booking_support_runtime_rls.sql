-- Bind Request/Offer, Booking, and Support records to the verified transaction
-- actor. Workers retain only their existing row/column-scoped maintenance lanes.
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_has_permission(p_permission text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
  SELECT EXISTS (SELECT 1 FROM public.users u
    WHERE u.id=public.karixo_rls_user_id() AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL
      AND u.role::text IN ('moderator','support_agent','financial_manager','admin','super_admin')
      AND (u.role::text IN ('admin','super_admin')
        OR (u.role::text='moderator' AND p_permission IN ('admin.specialists.verify','reports.manage','requests.view','disputes.manage','reviews.moderate'))
        OR (u.role::text='support_agent' AND p_permission IN ('admin.users.view','requests.view','support.tickets.manage','reviews.moderate'))
        OR (u.role::text='financial_manager' AND p_permission IN ('finance.transactions.view','finance.commission.manage','finance.settlement.manage','finance.refund.manage','requests.view','audit.view'))
        OR EXISTS (SELECT 1 FROM public.user_roles ur JOIN public.roles r ON r.id=ur.role_id AND r.is_active
          JOIN public.role_permissions rp ON rp.role_id=r.id JOIN public.permissions p ON p.id=rp.permission_id
          WHERE ur.user_id=u.id AND p.key IN (p_permission,'*'))))
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_specialist_profile_owner(p_profile_id text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
  SELECT EXISTS(SELECT 1 FROM public.specialist_profiles sp JOIN public.users u ON u.id=sp.user_id
    WHERE sp.id=p_profile_id AND u.id=public.karixo_rls_user_id() AND u.role::text='specialist'
      AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL)
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_request_visible(p_request_id text,p_user_id text,p_selected_specialist_id text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
  SELECT p_user_id=public.karixo_rls_user_id()
    OR public.karixo_rls_has_permission('requests.view')
    OR public.karixo_rls_specialist_profile_owner(p_selected_specialist_id)
    OR EXISTS(SELECT 1 FROM public.offers o JOIN public.specialist_profiles sp ON sp.id=o.specialist_id
      WHERE o.request_id=p_request_id AND sp.user_id=public.karixo_rls_user_id())
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_request_accepting_offers(p_request_id text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
  SELECT EXISTS(SELECT 1 FROM public.requests r WHERE r.id=p_request_id
    AND r.status::text IN ('waiting_for_offers','offers_received'))
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_offer_visible(p_request_id text,p_specialist_id text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
  SELECT public.karixo_rls_specialist_profile_owner(p_specialist_id)
    OR public.karixo_rls_has_permission('requests.view')
    OR EXISTS(SELECT 1 FROM public.requests r WHERE r.id=p_request_id
      AND (r.user_id=public.karixo_rls_user_id()
        OR public.karixo_rls_request_visible(r.id,r.user_id,r.selected_specialist_id)))
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_booking_visible(p_user_id text,p_specialist_id text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
  SELECT p_user_id=public.karixo_rls_user_id()
    OR public.karixo_rls_specialist_profile_owner(p_specialist_id)
    OR public.karixo_rls_has_permission('requests.view')
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_booking_id_visible(p_booking_id text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
  SELECT EXISTS(SELECT 1 FROM public.bookings b
    WHERE b.id=p_booking_id AND public.karixo_rls_booking_visible(b.user_id,b.specialist_id))
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_ticket_visible(p_ticket_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
  SELECT EXISTS(SELECT 1 FROM public.tickets t WHERE t.id=p_ticket_id
    AND (t.user_id=public.karixo_rls_user_id() OR public.karixo_rls_has_permission('support.tickets.manage')))
$function$;--> statement-breakpoint
DO $workflow_helper_grants$
BEGIN
  REVOKE ALL ON FUNCTION public.karixo_rls_specialist_profile_owner(text) FROM PUBLIC,authenticated;
  REVOKE ALL ON FUNCTION public.karixo_rls_request_visible(text,text,text) FROM PUBLIC,authenticated;
  REVOKE ALL ON FUNCTION public.karixo_rls_request_accepting_offers(text) FROM PUBLIC,authenticated;
  REVOKE ALL ON FUNCTION public.karixo_rls_offer_visible(text,text) FROM PUBLIC,authenticated;
  REVOKE ALL ON FUNCTION public.karixo_rls_booking_visible(text,text) FROM PUBLIC,authenticated;
  REVOKE ALL ON FUNCTION public.karixo_rls_booking_id_visible(text) FROM PUBLIC,authenticated;
  REVOKE ALL ON FUNCTION public.karixo_rls_ticket_visible(uuid) FROM PUBLIC,authenticated;
  GRANT EXECUTE ON FUNCTION public.karixo_rls_specialist_profile_owner(text) TO karixo_runtime;
  GRANT EXECUTE ON FUNCTION public.karixo_rls_request_visible(text,text,text) TO karixo_runtime;
  GRANT EXECUTE ON FUNCTION public.karixo_rls_request_accepting_offers(text) TO karixo_runtime;
  GRANT EXECUTE ON FUNCTION public.karixo_rls_offer_visible(text,text) TO karixo_runtime;
  GRANT EXECUTE ON FUNCTION public.karixo_rls_booking_visible(text,text) TO karixo_runtime;
  GRANT EXECUTE ON FUNCTION public.karixo_rls_booking_id_visible(text) TO karixo_runtime;
  GRANT EXECUTE ON FUNCTION public.karixo_rls_ticket_visible(uuid) TO karixo_runtime;
  GRANT EXECUTE ON FUNCTION public.karixo_rls_user_id() TO karixo_runtime;
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    GRANT EXECUTE ON FUNCTION public.karixo_rls_specialist_profile_owner(text) TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_request_visible(text,text,text) TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_request_accepting_offers(text) TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_offer_visible(text,text) TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_booking_visible(text,text) TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_booking_id_visible(text) TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_ticket_visible(uuid) TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_user_id() TO karixo_backend_api;
  END IF;
END
$workflow_helper_grants$;--> statement-breakpoint
-- Only safe discovery columns are projected for anonymous marketplace reads.
CREATE OR REPLACE VIEW public.karixo_marketplace_requests WITH (security_barrier=true) AS
  SELECT r.id,r.title,r.description,r.category_id,r.service_id,r.province_id,r.city_id,
    r.budget_min,r.budget_max,r.is_urgent,r.offer_count,
    (SELECT COUNT(*)::int FROM public.offers o WHERE o.request_id=r.id AND o.status::text IN ('pending','accepted')) AS live_offer_count,
    r.status,r.created_at,r.preferred_date
  FROM public.requests r
  WHERE r.status::text IN ('waiting_for_offers','offers_received')
    AND r.id <> 'req_001'
    AND r.user_id <> ALL(ARRAY['usr_superadmin_dev','usr_verified_specialist_dev','usr_unverified_specialist_dev',
      'usr_customer_dev','usr_support_dev','usr_spc_001','usr_spc_002','usr_spc_003','usr_spc_004',
      'usr_spc_005','usr_spc_006','usr_spc_007','usr_spc_008','usr_spc_009','usr_spc_010',
      'usr_spc_011','usr_spc_012','usr_spc_013','usr_spc_014','usr_spc_015','usr_spc_016']::text[]);--> statement-breakpoint
REVOKE ALL ON public.karixo_marketplace_requests FROM PUBLIC,authenticated;--> statement-breakpoint
GRANT SELECT ON public.karixo_marketplace_requests TO karixo_runtime;--> statement-breakpoint
DO $marketplace_backend$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    GRANT SELECT ON public.karixo_marketplace_requests TO karixo_backend_api;
  END IF;
END
$marketplace_backend$;--> statement-breakpoint
ALTER TABLE public.requests ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_requests_runtime_select ON public.requests;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_requests_runtime_insert ON public.requests;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_requests_runtime_update ON public.requests;--> statement-breakpoint
CREATE POLICY karixo_requests_runtime_select ON public.requests FOR SELECT TO karixo_runtime
  USING (public.karixo_rls_request_visible(id,user_id,selected_specialist_id));--> statement-breakpoint
CREATE POLICY karixo_requests_runtime_insert ON public.requests FOR INSERT TO karixo_runtime
  WITH CHECK (user_id=public.karixo_rls_user_id()
    AND EXISTS(SELECT 1 FROM public.client_profiles cp WHERE cp.id=client_id AND cp.user_id=public.karixo_rls_user_id())
    AND selected_specialist_id IS NULL AND selected_offer_id IS NULL
    AND completion_note IS NULL AND completion_evidence='[]'::jsonb AND completed_at IS NULL);--> statement-breakpoint
CREATE POLICY karixo_requests_runtime_update ON public.requests FOR UPDATE TO karixo_runtime
  USING (public.karixo_rls_request_visible(id,user_id,selected_specialist_id))
  WITH CHECK (public.karixo_rls_request_visible(id,user_id,selected_specialist_id));--> statement-breakpoint
REVOKE ALL ON public.requests FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
GRANT SELECT ON public.requests TO karixo_runtime;--> statement-breakpoint
GRANT INSERT (id,client_id,user_id,category_id,service_id,title,description,province_id,city_id,address,budget_min,budget_max,preferred_date,status,selected_specialist_id,selected_offer_id,attachments,is_urgent,offer_count,expires_at,completion_note,completion_evidence,completed_at,created_at,updated_at)
  ON public.requests TO karixo_runtime;--> statement-breakpoint
GRANT UPDATE (category_id,service_id,title,description,province_id,city_id,address,budget_min,budget_max,preferred_date,status,selected_specialist_id,selected_offer_id,attachments,is_urgent,offer_count,expires_at,completion_note,completion_evidence,completed_at,updated_at)
  ON public.requests TO karixo_runtime;--> statement-breakpoint
ALTER TABLE public.offers ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_offers_runtime_select ON public.offers;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_offers_runtime_insert ON public.offers;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_offers_runtime_update ON public.offers;--> statement-breakpoint
CREATE POLICY karixo_offers_runtime_select ON public.offers FOR SELECT TO karixo_runtime
  USING (public.karixo_rls_offer_visible(request_id,specialist_id));--> statement-breakpoint
CREATE POLICY karixo_offers_runtime_insert ON public.offers FOR INSERT TO karixo_runtime
  WITH CHECK (user_id=public.karixo_rls_user_id() AND public.karixo_rls_specialist_profile_owner(specialist_id)
    AND public.karixo_rls_request_accepting_offers(request_id));--> statement-breakpoint
CREATE POLICY karixo_offers_runtime_update ON public.offers FOR UPDATE TO karixo_runtime
  USING (public.karixo_rls_offer_visible(request_id,specialist_id))
  WITH CHECK (public.karixo_rls_offer_visible(request_id,specialist_id));--> statement-breakpoint
REVOKE ALL ON public.offers FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
GRANT SELECT ON public.offers TO karixo_runtime;--> statement-breakpoint
GRANT INSERT (id,request_id,specialist_id,user_id,price,estimated_days,description,attachments,status,created_at,updated_at)
  ON public.offers TO karixo_runtime;--> statement-breakpoint
GRANT UPDATE (price,estimated_days,description,attachments,status,updated_at) ON public.offers TO karixo_runtime;--> statement-breakpoint
ALTER TABLE public.bookings ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_bookings_runtime_select ON public.bookings;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_bookings_runtime_insert ON public.bookings;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_bookings_runtime_update ON public.bookings;--> statement-breakpoint
CREATE POLICY karixo_bookings_runtime_select ON public.bookings FOR SELECT TO karixo_runtime
  USING (public.karixo_rls_booking_visible(user_id,specialist_id));--> statement-breakpoint
CREATE POLICY karixo_bookings_runtime_insert ON public.bookings FOR INSERT TO karixo_runtime
  WITH CHECK (user_id=public.karixo_rls_user_id()
    AND EXISTS(SELECT 1 FROM public.client_profiles cp WHERE cp.id=client_id AND cp.user_id=public.karixo_rls_user_id()));--> statement-breakpoint
CREATE POLICY karixo_bookings_runtime_update ON public.bookings FOR UPDATE TO karixo_runtime
  USING (public.karixo_rls_booking_visible(user_id,specialist_id))
  WITH CHECK (public.karixo_rls_booking_visible(user_id,specialist_id));--> statement-breakpoint
REVOKE ALL ON public.bookings FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
GRANT SELECT ON public.bookings TO karixo_runtime;--> statement-breakpoint
GRANT INSERT (id,specialist_id,client_id,user_id,service_id,request_id,offer_id,transaction_id,booking_date,start_time,end_time,status,booking_type,price,commission_amount,settlement_amount,cancellation_reason,client_notes,specialist_notes,payment_id,escrow_id,is_paid,confirmation_deadline,auto_release_at,customer_confirmed_at,check_in_at,check_in_location,qr_code,service_category,booking_mode,deposit_amount,deposit_paid,deposit_paid_at,remaining_amount,is_deposit_required,risk_level,risk_score,risk_reasons,confirmed_at,completed_at,cancelled_at,created_at,updated_at)
  ON public.bookings TO karixo_runtime;--> statement-breakpoint
GRANT UPDATE (status,cancellation_reason,specialist_notes,is_paid,confirmation_deadline,auto_release_at,customer_confirmed_at,check_in_at,check_in_location,qr_code,deposit_paid,deposit_paid_at,remaining_amount,confirmed_at,completed_at,cancelled_at,updated_at)
  ON public.bookings TO karixo_runtime;--> statement-breakpoint
ALTER TABLE public.booking_events ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_booking_events_runtime_select ON public.booking_events;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_booking_events_runtime_insert ON public.booking_events;--> statement-breakpoint
CREATE POLICY karixo_booking_events_runtime_select ON public.booking_events FOR SELECT TO karixo_runtime
  USING (public.karixo_rls_booking_id_visible(booking_id));--> statement-breakpoint
CREATE POLICY karixo_booking_events_runtime_insert ON public.booking_events FOR INSERT TO karixo_runtime
  WITH CHECK ((actor_id=public.karixo_rls_user_id() AND public.karixo_rls_booking_id_visible(booking_id))
    OR (actor_id IS NULL AND actor_role='system' AND from_status::text='waiting_confirmation'
      AND to_status::text='customer_confirmed' AND action='auto_release'
      AND public.karixo_rls_has_permission('bookings.automate')
      AND public.karixo_rls_booking_id_visible(booking_id)
      AND EXISTS(SELECT 1 FROM public.bookings b WHERE b.id=booking_id
        AND b.status::text='customer_confirmed' AND b.auto_release_at IS NULL)));--> statement-breakpoint
REVOKE ALL ON public.booking_events FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
GRANT SELECT ON public.booking_events TO karixo_runtime;--> statement-breakpoint
GRANT INSERT (id,booking_id,actor_id,actor_role,from_status,to_status,action,description,metadata,created_at) ON public.booking_events TO karixo_runtime;--> statement-breakpoint
ALTER TABLE public.customer_booking_stats ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_customer_booking_stats_runtime_select ON public.customer_booking_stats;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_customer_booking_stats_runtime_insert ON public.customer_booking_stats;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_customer_booking_stats_runtime_update ON public.customer_booking_stats;--> statement-breakpoint
CREATE POLICY karixo_customer_booking_stats_runtime_select ON public.customer_booking_stats FOR SELECT TO karixo_runtime
  USING (user_id=public.karixo_rls_user_id());--> statement-breakpoint
CREATE POLICY karixo_customer_booking_stats_runtime_insert ON public.customer_booking_stats FOR INSERT TO karixo_runtime
  WITH CHECK (user_id=public.karixo_rls_user_id() AND EXISTS(SELECT 1 FROM public.client_profiles cp WHERE cp.id=client_id AND cp.user_id=public.karixo_rls_user_id()));--> statement-breakpoint
CREATE POLICY karixo_customer_booking_stats_runtime_update ON public.customer_booking_stats FOR UPDATE TO karixo_runtime
  USING (user_id=public.karixo_rls_user_id()) WITH CHECK (user_id=public.karixo_rls_user_id());--> statement-breakpoint
REVOKE ALL ON public.customer_booking_stats FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
GRANT SELECT ON public.customer_booking_stats TO karixo_runtime;--> statement-breakpoint
GRANT INSERT (id,client_id,user_id,total_bookings,completed_bookings,cancelled_by_customer,no_show_count,fake_bookings_count,total_spent,avg_rating,reliability_score,trust_level,active_bookings_count,is_limited,is_blocked,limited_reason,last_booking_at,updated_at) ON public.customer_booking_stats TO karixo_runtime;--> statement-breakpoint
GRANT UPDATE (total_bookings,completed_bookings,cancelled_by_customer,no_show_count,fake_bookings_count,total_spent,avg_rating,reliability_score,trust_level,active_bookings_count,is_limited,is_blocked,limited_reason,last_booking_at,updated_at) ON public.customer_booking_stats TO karixo_runtime;--> statement-breakpoint
ALTER TABLE public.tickets ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_tickets_runtime_select ON public.tickets;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_tickets_runtime_insert ON public.tickets;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_tickets_runtime_update ON public.tickets;--> statement-breakpoint
CREATE POLICY karixo_tickets_runtime_select ON public.tickets FOR SELECT TO karixo_runtime
  USING (user_id=public.karixo_rls_user_id() OR public.karixo_rls_has_permission('support.tickets.manage'));--> statement-breakpoint
CREATE POLICY karixo_tickets_runtime_insert ON public.tickets FOR INSERT TO karixo_runtime
  WITH CHECK (user_id=public.karixo_rls_user_id() AND status::text='open' AND assigned_to IS NULL);--> statement-breakpoint
CREATE POLICY karixo_tickets_runtime_update ON public.tickets FOR UPDATE TO karixo_runtime
  USING (user_id=public.karixo_rls_user_id() OR public.karixo_rls_has_permission('support.tickets.manage'))
  WITH CHECK (user_id=public.karixo_rls_user_id() OR public.karixo_rls_has_permission('support.tickets.manage'));--> statement-breakpoint
REVOKE ALL ON public.tickets FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
GRANT SELECT ON public.tickets TO karixo_runtime;--> statement-breakpoint
GRANT INSERT (user_id,assigned_to,subject,description,status,priority,category,team,related_request_id,created_at,updated_at,assigned_at,first_response_at,resolved_at,closed_at,last_message_at,last_customer_message_at,last_staff_message_at,sla_due_at)
  ON public.tickets TO karixo_runtime;--> statement-breakpoint
GRANT UPDATE (assigned_to,status,priority,category,team,updated_at,assigned_at,first_response_at,resolved_at,closed_at,last_message_at,last_customer_message_at,last_staff_message_at,sla_due_at)
  ON public.tickets TO karixo_runtime;--> statement-breakpoint
ALTER TABLE public.ticket_messages ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_ticket_messages_runtime_select ON public.ticket_messages;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_ticket_messages_runtime_insert ON public.ticket_messages;--> statement-breakpoint
CREATE POLICY karixo_ticket_messages_runtime_select ON public.ticket_messages FOR SELECT TO karixo_runtime
  USING (public.karixo_rls_ticket_visible(ticket_id) AND (NOT is_internal OR public.karixo_rls_has_permission('support.tickets.manage')));--> statement-breakpoint
CREATE POLICY karixo_ticket_messages_runtime_insert ON public.ticket_messages FOR INSERT TO karixo_runtime
  WITH CHECK (sender_id=public.karixo_rls_user_id() AND public.karixo_rls_ticket_visible(ticket_id)
    AND (NOT is_internal OR public.karixo_rls_has_permission('support.tickets.manage')));--> statement-breakpoint
REVOKE ALL ON public.ticket_messages FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
GRANT SELECT ON public.ticket_messages TO karixo_runtime;--> statement-breakpoint
GRANT INSERT (ticket_id,sender_id,content,attachments,is_internal,author_role,created_at) ON public.ticket_messages TO karixo_runtime;--> statement-breakpoint
ALTER TABLE public.ticket_events ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_ticket_events_runtime_select ON public.ticket_events;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_ticket_events_runtime_insert ON public.ticket_events;--> statement-breakpoint
CREATE POLICY karixo_ticket_events_runtime_select ON public.ticket_events FOR SELECT TO karixo_runtime
  USING (public.karixo_rls_ticket_visible(ticket_id) AND (visibility='public' OR public.karixo_rls_has_permission('support.tickets.manage')));--> statement-breakpoint
CREATE POLICY karixo_ticket_events_runtime_insert ON public.ticket_events FOR INSERT TO karixo_runtime
  WITH CHECK (public.karixo_rls_ticket_visible(ticket_id)
    AND (actor_id=public.karixo_rls_user_id()
      OR (actor_id IS NULL AND visibility='staff' AND type IN ('assigned','released')
        AND EXISTS(SELECT 1 FROM public.tickets t WHERE t.id=ticket_id AND t.user_id=public.karixo_rls_user_id()))));--> statement-breakpoint
REVOKE ALL ON public.ticket_events FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
GRANT SELECT ON public.ticket_events TO karixo_runtime;--> statement-breakpoint
GRANT INSERT (ticket_id,actor_id,actor_role,type,from_value,to_value,note,visibility,created_at) ON public.ticket_events TO karixo_runtime;--> statement-breakpoint
DO $workflow_backend_policies$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    REVOKE ALL ON public.requests,public.offers,public.bookings,public.booking_events,public.customer_booking_stats,public.tickets,public.ticket_messages,public.ticket_events FROM karixo_backend_api;
    GRANT SELECT ON public.requests,public.offers,public.bookings,public.booking_events,public.customer_booking_stats,public.tickets,public.ticket_messages,public.ticket_events TO karixo_backend_api;
    GRANT INSERT (id,client_id,user_id,category_id,service_id,title,description,province_id,city_id,address,budget_min,budget_max,preferred_date,status,selected_specialist_id,selected_offer_id,attachments,is_urgent,offer_count,expires_at,completion_note,completion_evidence,completed_at,created_at,updated_at) ON public.requests TO karixo_backend_api;
    GRANT UPDATE (category_id,service_id,title,description,province_id,city_id,address,budget_min,budget_max,preferred_date,status,selected_specialist_id,selected_offer_id,attachments,is_urgent,offer_count,expires_at,completion_note,completion_evidence,completed_at,updated_at) ON public.requests TO karixo_backend_api;
    GRANT INSERT (id,request_id,specialist_id,user_id,price,estimated_days,description,attachments,status,created_at,updated_at) ON public.offers TO karixo_backend_api;
    GRANT UPDATE (price,estimated_days,description,attachments,status,updated_at) ON public.offers TO karixo_backend_api;
    GRANT INSERT (id,specialist_id,client_id,user_id,service_id,request_id,offer_id,transaction_id,booking_date,start_time,end_time,status,booking_type,price,commission_amount,settlement_amount,cancellation_reason,client_notes,specialist_notes,payment_id,escrow_id,is_paid,confirmation_deadline,auto_release_at,customer_confirmed_at,check_in_at,check_in_location,qr_code,service_category,booking_mode,deposit_amount,deposit_paid,deposit_paid_at,remaining_amount,is_deposit_required,risk_level,risk_score,risk_reasons,confirmed_at,completed_at,cancelled_at,created_at,updated_at) ON public.bookings TO karixo_backend_api;
    GRANT UPDATE (status,cancellation_reason,specialist_notes,is_paid,confirmation_deadline,auto_release_at,customer_confirmed_at,check_in_at,check_in_location,qr_code,deposit_paid,deposit_paid_at,remaining_amount,confirmed_at,completed_at,cancelled_at,updated_at) ON public.bookings TO karixo_backend_api;
    GRANT INSERT (id,booking_id,actor_id,actor_role,from_status,to_status,action,description,metadata,created_at) ON public.booking_events TO karixo_backend_api;
    GRANT INSERT (id,client_id,user_id,total_bookings,completed_bookings,cancelled_by_customer,no_show_count,fake_bookings_count,total_spent,avg_rating,reliability_score,trust_level,active_bookings_count,is_limited,is_blocked,limited_reason,last_booking_at,updated_at) ON public.customer_booking_stats TO karixo_backend_api;
    GRANT UPDATE (total_bookings,completed_bookings,cancelled_by_customer,no_show_count,fake_bookings_count,total_spent,avg_rating,reliability_score,trust_level,active_bookings_count,is_limited,is_blocked,limited_reason,last_booking_at,updated_at) ON public.customer_booking_stats TO karixo_backend_api;
    GRANT INSERT (user_id,assigned_to,subject,description,status,priority,category,team,related_request_id,created_at,updated_at,assigned_at,first_response_at,resolved_at,closed_at,last_message_at,last_customer_message_at,last_staff_message_at,sla_due_at) ON public.tickets TO karixo_backend_api;
    GRANT UPDATE (assigned_to,status,priority,category,team,updated_at,assigned_at,first_response_at,resolved_at,closed_at,last_message_at,last_customer_message_at,last_staff_message_at,sla_due_at) ON public.tickets TO karixo_backend_api;
    GRANT INSERT (ticket_id,sender_id,content,attachments,is_internal,author_role,created_at) ON public.ticket_messages TO karixo_backend_api;
    GRANT INSERT (ticket_id,actor_id,actor_role,type,from_value,to_value,note,visibility,created_at) ON public.ticket_events TO karixo_backend_api;
    EXECUTE 'CREATE POLICY karixo_requests_backend_select ON public.requests FOR SELECT TO karixo_backend_api USING (public.karixo_rls_request_visible(id,user_id,selected_specialist_id))';
    EXECUTE 'CREATE POLICY karixo_requests_backend_insert ON public.requests FOR INSERT TO karixo_backend_api WITH CHECK (user_id=public.karixo_rls_user_id() AND EXISTS(SELECT 1 FROM public.client_profiles cp WHERE cp.id=client_id AND cp.user_id=public.karixo_rls_user_id()) AND selected_specialist_id IS NULL AND selected_offer_id IS NULL AND completion_note IS NULL AND completion_evidence=''[]''::jsonb AND completed_at IS NULL)';
    EXECUTE 'CREATE POLICY karixo_requests_backend_update ON public.requests FOR UPDATE TO karixo_backend_api USING (public.karixo_rls_request_visible(id,user_id,selected_specialist_id)) WITH CHECK (public.karixo_rls_request_visible(id,user_id,selected_specialist_id))';
    EXECUTE 'CREATE POLICY karixo_offers_backend_select ON public.offers FOR SELECT TO karixo_backend_api USING (public.karixo_rls_offer_visible(request_id,specialist_id))';
    EXECUTE 'CREATE POLICY karixo_offers_backend_insert ON public.offers FOR INSERT TO karixo_backend_api WITH CHECK (user_id=public.karixo_rls_user_id() AND public.karixo_rls_specialist_profile_owner(specialist_id) AND public.karixo_rls_request_accepting_offers(request_id))';
    EXECUTE 'CREATE POLICY karixo_offers_backend_update ON public.offers FOR UPDATE TO karixo_backend_api USING (public.karixo_rls_offer_visible(request_id,specialist_id)) WITH CHECK (public.karixo_rls_offer_visible(request_id,specialist_id))';
    EXECUTE 'CREATE POLICY karixo_bookings_backend_select ON public.bookings FOR SELECT TO karixo_backend_api USING (public.karixo_rls_booking_visible(user_id,specialist_id))';
    EXECUTE 'CREATE POLICY karixo_bookings_backend_insert ON public.bookings FOR INSERT TO karixo_backend_api WITH CHECK (user_id=public.karixo_rls_user_id() AND EXISTS(SELECT 1 FROM public.client_profiles cp WHERE cp.id=client_id AND cp.user_id=public.karixo_rls_user_id()))';
    EXECUTE 'CREATE POLICY karixo_bookings_backend_update ON public.bookings FOR UPDATE TO karixo_backend_api USING (public.karixo_rls_booking_visible(user_id,specialist_id)) WITH CHECK (public.karixo_rls_booking_visible(user_id,specialist_id))';
    EXECUTE 'CREATE POLICY karixo_booking_events_backend_select ON public.booking_events FOR SELECT TO karixo_backend_api USING (public.karixo_rls_booking_id_visible(booking_id))';
    EXECUTE 'CREATE POLICY karixo_booking_events_backend_insert ON public.booking_events FOR INSERT TO karixo_backend_api WITH CHECK ((actor_id=public.karixo_rls_user_id() AND public.karixo_rls_booking_id_visible(booking_id)) OR (actor_id IS NULL AND actor_role=''system'' AND from_status::text=''waiting_confirmation'' AND to_status::text=''customer_confirmed'' AND action=''auto_release'' AND public.karixo_rls_has_permission(''bookings.automate'') AND public.karixo_rls_booking_id_visible(booking_id) AND EXISTS(SELECT 1 FROM public.bookings b WHERE b.id=booking_id AND b.status::text=''customer_confirmed'' AND b.auto_release_at IS NULL)))';
    EXECUTE 'CREATE POLICY karixo_customer_booking_stats_backend_select ON public.customer_booking_stats FOR SELECT TO karixo_backend_api USING (user_id=public.karixo_rls_user_id())';
    EXECUTE 'CREATE POLICY karixo_customer_booking_stats_backend_insert ON public.customer_booking_stats FOR INSERT TO karixo_backend_api WITH CHECK (user_id=public.karixo_rls_user_id() AND EXISTS(SELECT 1 FROM public.client_profiles cp WHERE cp.id=client_id AND cp.user_id=public.karixo_rls_user_id()))';
    EXECUTE 'CREATE POLICY karixo_customer_booking_stats_backend_update ON public.customer_booking_stats FOR UPDATE TO karixo_backend_api USING (user_id=public.karixo_rls_user_id()) WITH CHECK (user_id=public.karixo_rls_user_id())';
    EXECUTE 'CREATE POLICY karixo_tickets_backend_select ON public.tickets FOR SELECT TO karixo_backend_api USING (user_id=public.karixo_rls_user_id() OR public.karixo_rls_has_permission(''support.tickets.manage''))';
    EXECUTE 'CREATE POLICY karixo_tickets_backend_insert ON public.tickets FOR INSERT TO karixo_backend_api WITH CHECK (user_id=public.karixo_rls_user_id() AND status::text=''open'' AND assigned_to IS NULL)';
    EXECUTE 'CREATE POLICY karixo_tickets_backend_update ON public.tickets FOR UPDATE TO karixo_backend_api USING (user_id=public.karixo_rls_user_id() OR public.karixo_rls_has_permission(''support.tickets.manage'')) WITH CHECK (user_id=public.karixo_rls_user_id() OR public.karixo_rls_has_permission(''support.tickets.manage''))';
    EXECUTE 'CREATE POLICY karixo_ticket_messages_backend_select ON public.ticket_messages FOR SELECT TO karixo_backend_api USING (public.karixo_rls_ticket_visible(ticket_id) AND (NOT is_internal OR public.karixo_rls_has_permission(''support.tickets.manage'')))';
    EXECUTE 'CREATE POLICY karixo_ticket_messages_backend_insert ON public.ticket_messages FOR INSERT TO karixo_backend_api WITH CHECK (sender_id=public.karixo_rls_user_id() AND public.karixo_rls_ticket_visible(ticket_id) AND (NOT is_internal OR public.karixo_rls_has_permission(''support.tickets.manage'')))';
    EXECUTE 'CREATE POLICY karixo_ticket_events_backend_select ON public.ticket_events FOR SELECT TO karixo_backend_api USING (public.karixo_rls_ticket_visible(ticket_id) AND (visibility=''public'' OR public.karixo_rls_has_permission(''support.tickets.manage'')))';
    EXECUTE 'CREATE POLICY karixo_ticket_events_backend_insert ON public.ticket_events FOR INSERT TO karixo_backend_api WITH CHECK (public.karixo_rls_ticket_visible(ticket_id) AND (actor_id=public.karixo_rls_user_id() OR (actor_id IS NULL AND visibility=''staff'' AND type IN (''assigned'',''released'') AND EXISTS(SELECT 1 FROM public.tickets t WHERE t.id=ticket_id AND t.user_id=public.karixo_rls_user_id()))))';
  END IF;
END
$workflow_backend_policies$;--> statement-breakpoint
DO $workflow_worker_policies$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_worker') THEN
    DROP POLICY IF EXISTS karixo_requests_worker_select ON public.requests;
    DROP POLICY IF EXISTS karixo_requests_worker_update ON public.requests;
    DROP POLICY IF EXISTS karixo_offers_worker_select ON public.offers;
    DROP POLICY IF EXISTS karixo_bookings_worker_select ON public.bookings;
    DROP POLICY IF EXISTS karixo_bookings_worker_update ON public.bookings;
    DROP POLICY IF EXISTS karixo_booking_events_worker_insert ON public.booking_events;
    EXECUTE 'CREATE POLICY karixo_requests_worker_select ON public.requests FOR SELECT TO karixo_worker USING (status::text IN (''created'',''waiting_for_offers'',''offers_received'',''cancelled''))';
    EXECUTE 'CREATE POLICY karixo_requests_worker_update ON public.requests FOR UPDATE TO karixo_worker USING (status::text IN (''created'',''waiting_for_offers'',''offers_received'')) WITH CHECK (status::text=''cancelled'')';
    EXECUTE 'CREATE POLICY karixo_offers_worker_select ON public.offers FOR SELECT TO karixo_worker USING (status::text IN (''pending'',''accepted''))';
    EXECUTE 'CREATE POLICY karixo_bookings_worker_select ON public.bookings FOR SELECT TO karixo_worker USING ((status::text=''waiting_confirmation'' AND auto_release_at<=statement_timestamp()) OR (status::text=''customer_confirmed'' AND auto_release_at IS NULL))';
    EXECUTE 'CREATE POLICY karixo_bookings_worker_update ON public.bookings FOR UPDATE TO karixo_worker USING (status::text=''waiting_confirmation'' AND auto_release_at<=statement_timestamp()) WITH CHECK (status::text=''customer_confirmed'' AND customer_confirmed_at IS NOT NULL AND auto_release_at IS NULL)';
    EXECUTE 'CREATE POLICY karixo_booking_events_worker_insert ON public.booking_events FOR INSERT TO karixo_worker WITH CHECK (actor_id IS NULL AND actor_role=''system'' AND from_status::text=''waiting_confirmation'' AND to_status::text=''customer_confirmed'' AND action=''auto_release'' AND EXISTS(SELECT 1 FROM public.bookings b WHERE b.id=booking_id AND b.status::text=''customer_confirmed'' AND b.auto_release_at IS NULL))';
    GRANT SELECT(id,status,created_at,selected_offer_id,selected_specialist_id) ON public.requests TO karixo_worker;
    GRANT UPDATE(status,updated_at) ON public.requests TO karixo_worker;
    GRANT SELECT(id,request_id,status) ON public.offers TO karixo_worker;
    GRANT SELECT(id,status,auto_release_at) ON public.bookings TO karixo_worker;
    GRANT UPDATE(status,customer_confirmed_at,auto_release_at,updated_at) ON public.bookings TO karixo_worker;
    GRANT INSERT(booking_id,actor_id,actor_role,from_status,to_status,action,description,metadata,created_at) ON public.booking_events TO karixo_worker;
  END IF;
END
$workflow_worker_policies$;
