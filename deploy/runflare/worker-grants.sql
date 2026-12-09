-- Apply explicitly as target owner after 0109 and managed-target creation. Create the NOLOGIN group and
-- enroll only the dedicated nonowner Worker login (never Web or browser roles).
BEGIN;
SET LOCAL lock_timeout = '3s';
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='karixo_worker' AND NOT (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN
    RAISE EXCEPTION 'safe worker group required';
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname IN ('anon','authenticated','karixo_backend_api') AND pg_has_role(oid,'karixo_worker','MEMBER')) THEN
    RAISE EXCEPTION 'interactive role may not inherit worker group';
  END IF;
END $$;
GRANT USAGE ON SCHEMA public, karixo_ops TO karixo_worker;
GRANT SELECT (singleton,target_id,database_oid) ON karixo_ops.managed_target TO karixo_worker;
GRANT SELECT,INSERT,UPDATE ON public.release_jobs, public.release_worker_heartbeat TO karixo_worker;
GRANT SELECT,INSERT ON public.release_job_receipts TO karixo_worker;
GRANT INSERT ON public.scheduled_runs, public.booking_events TO karixo_worker;
GRANT SELECT(key,value) ON public.system_settings TO karixo_worker;
GRANT SELECT(id,request_id,status) ON public.offers,public.disputes TO karixo_worker;
GRANT SELECT(id,request_id) ON public.payments TO karixo_worker;
-- Worker needs only the opaque payment/request relation for the request-expiry
-- predicate; no amount, owner, status or gateway reference is exposed.
DROP POLICY IF EXISTS karixo_worker_payments_minimal_select ON public.payments;
CREATE POLICY karixo_worker_payments_minimal_select ON public.payments FOR SELECT TO karixo_worker USING (true);
GRANT SELECT(id,status,auto_release_at) ON public.bookings TO karixo_worker;
GRANT SELECT(id,status,created_at,selected_offer_id,selected_specialist_id) ON public.requests TO karixo_worker;
GRANT UPDATE(status,customer_confirmed_at,auto_release_at,updated_at) ON public.bookings TO karixo_worker;
GRANT UPDATE(status,updated_at) ON public.requests TO karixo_worker;
-- These relations were moved behind RLS after the original worker grants were
-- installed. Keep the worker lane available even when karixo_worker is
-- enrolled after the application migrations have already run.
DROP POLICY IF EXISTS karixo_requests_worker_select ON public.requests;
CREATE POLICY karixo_requests_worker_select ON public.requests FOR SELECT TO karixo_worker
  USING (status::text IN ('created','waiting_for_offers','offers_received','cancelled'));
DROP POLICY IF EXISTS karixo_requests_worker_update ON public.requests;
CREATE POLICY karixo_requests_worker_update ON public.requests FOR UPDATE TO karixo_worker
  USING (status::text IN ('created','waiting_for_offers','offers_received'))
  WITH CHECK (status::text='cancelled');
DROP POLICY IF EXISTS karixo_offers_worker_select ON public.offers;
CREATE POLICY karixo_offers_worker_select ON public.offers FOR SELECT TO karixo_worker
  USING (status::text IN ('pending','accepted'));
DROP POLICY IF EXISTS karixo_bookings_worker_select ON public.bookings;
CREATE POLICY karixo_bookings_worker_select ON public.bookings FOR SELECT TO karixo_worker
  USING ((status::text='waiting_confirmation' AND auto_release_at<=statement_timestamp())
    OR (status::text='customer_confirmed' AND auto_release_at IS NULL));
DROP POLICY IF EXISTS karixo_bookings_worker_update ON public.bookings;
CREATE POLICY karixo_bookings_worker_update ON public.bookings FOR UPDATE TO karixo_worker
  USING (status::text='waiting_confirmation' AND auto_release_at<=statement_timestamp())
  WITH CHECK (status::text='customer_confirmed' AND customer_confirmed_at IS NOT NULL AND auto_release_at IS NULL);
DROP POLICY IF EXISTS karixo_booking_events_worker_insert ON public.booking_events;
CREATE POLICY karixo_booking_events_worker_insert ON public.booking_events FOR INSERT TO karixo_worker
  WITH CHECK (actor_id IS NULL AND actor_role='system' AND from_status::text='waiting_confirmation'
    AND to_status::text='customer_confirmed' AND action='auto_release'
    AND EXISTS(SELECT 1 FROM public.bookings b WHERE b.id=booking_id
      AND b.status::text='customer_confirmed' AND b.auto_release_at IS NULL));
GRANT DELETE ON public.otp_challenges, public.slot_reservations, public.sessions,
  public.user_activity_logs, public.admin_activity_logs, public.agent_audit_logs TO karixo_worker;
GRANT SELECT(id,created_at) ON public.otp_challenges,public.user_activity_logs,public.admin_activity_logs,public.agent_audit_logs TO karixo_worker;
GRANT SELECT(id,expires_at) ON public.sessions TO karixo_worker;
GRANT SELECT(id,status,created_at,expires_at) ON public.slot_reservations TO karixo_worker;
REVOKE ALL ON public.notifications FROM karixo_worker;
REVOKE SELECT(id,is_read,created_at) ON public.notifications FROM karixo_worker;
GRANT EXECUTE ON FUNCTION public.karixo_rls_prune_read_notifications(integer) TO karixo_worker;
-- Slot-lease cleanup moved behind a bounded SECURITY DEFINER purge (0090), and
-- that migration can only grant it when karixo_worker already exists. Enrolling
-- the worker group after the migrations — the documented order — must still
-- leave the hourly slot_reservation_cleanup job runnable.
GRANT EXECUTE ON FUNCTION public.karixo_rls_purge_slot_reservations(integer) TO karixo_worker;
-- Activity-log retention moved behind a bounded SECURITY DEFINER prune (0102):
-- karixo_runtime and karixo_worker keep no DELETE on user_activity_logs, and
-- that migration can only grant the function when karixo_worker already exists.
-- Enrolling the worker group after the migrations — the documented order — must
-- still leave the daily retention_cleanup / retention_cleanup_heavy jobs
-- runnable, and those jobs roll the whole retention batch back on any subtask
-- failure, so one missing grant fails every retention job.
GRANT EXECUTE ON FUNCTION public.karixo_rls_prune_user_activity_logs(timestamptz,integer) TO karixo_worker;
-- Bounded, retention-only maintenance functions are dedicated worker capabilities.
GRANT EXECUTE ON FUNCTION public.karixo_cleanup_expired_sessions(timestamptz,integer) TO karixo_worker;
-- Bounded SECURITY DEFINER cleanup is the only supported OTP-table mutation;
-- do not grant direct access to hashes or the whole otp_challenges relation.
GRANT EXECUTE ON FUNCTION public.karixo_auth_otp_cleanup(integer) TO karixo_worker;
-- The Worker may prune old read rows through the fixed bounded operation only.
COMMIT;
