-- Recipient-bound application notifications and role-scoped staff notifications.
-- Notification writes use one signed, transaction-bound operation rather than
-- granting the Web role an arbitrary INSERT path. Retention is a separate
-- bounded SECURITY DEFINER operation; the worker cannot read notification text.
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_notification_staff_scope(p_target_role_key text, p_target_user_id uuid)
RETURNS boolean
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.users AS actor
    WHERE actor.id = public.karixo_rls_user_id()
      AND actor.is_active AND actor.deleted_at IS NULL AND actor.suspended_at IS NULL
      AND (
        actor.role::text = 'super_admin'
        OR (actor.role::text = p_target_role_key AND (
          p_target_user_id IS NULL OR EXISTS (
            SELECT 1 FROM public.system_users AS staff
            WHERE staff.id = p_target_user_id AND staff.user_id = actor.id
              AND staff.is_active AND staff.deleted_at IS NULL AND staff.suspended_at IS NULL
          )
        ))
      )
  )
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_notification_staff_scope(text,uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_notification_staff_scope(text,uuid) TO karixo_runtime;--> statement-breakpoint
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.staff_notifications ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_runtime_access ON public.notifications;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_backend_notifications ON public.notifications;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_notifications_owner_select ON public.notifications;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_notifications_owner_update ON public.notifications;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_notifications_owner_delete ON public.notifications;--> statement-breakpoint
DROP POLICY IF EXISTS notifications_select_owner ON public.notifications;--> statement-breakpoint
CREATE POLICY notifications_select_owner ON public.notifications FOR SELECT TO authenticated
  USING (user_id = (current_setting('request.jwt.claims', true)::jsonb ->> 'sub'));--> statement-breakpoint
CREATE POLICY karixo_notifications_owner_select ON public.notifications FOR SELECT TO karixo_runtime
  USING (user_id = public.karixo_rls_user_id());--> statement-breakpoint
CREATE POLICY karixo_notifications_owner_update ON public.notifications FOR UPDATE TO karixo_runtime
  USING (user_id = public.karixo_rls_user_id())
  WITH CHECK (user_id = public.karixo_rls_user_id() AND is_read AND read_at IS NOT NULL);--> statement-breakpoint
REVOKE ALL ON TABLE public.notifications FROM karixo_runtime;--> statement-breakpoint
GRANT SELECT ON TABLE public.notifications TO karixo_runtime;--> statement-breakpoint
GRANT UPDATE (is_read, read_at) ON TABLE public.notifications TO karixo_runtime;--> statement-breakpoint
DO $notification_backend$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    EXECUTE 'DROP POLICY IF EXISTS karixo_backend_notifications ON public.notifications';
    EXECUTE 'DROP POLICY IF EXISTS karixo_notifications_owner_select_backend ON public.notifications';
    EXECUTE 'DROP POLICY IF EXISTS karixo_notifications_owner_update_backend ON public.notifications';
    EXECUTE 'DROP POLICY IF EXISTS karixo_notifications_owner_delete_backend ON public.notifications';
    EXECUTE 'CREATE POLICY karixo_notifications_owner_select_backend ON public.notifications FOR SELECT TO karixo_backend_api USING (user_id=public.karixo_rls_user_id())';
    EXECUTE 'CREATE POLICY karixo_notifications_owner_update_backend ON public.notifications FOR UPDATE TO karixo_backend_api USING (user_id=public.karixo_rls_user_id()) WITH CHECK (user_id=public.karixo_rls_user_id() AND is_read AND read_at IS NOT NULL)';
    REVOKE ALL ON TABLE public.notifications FROM karixo_backend_api;
    GRANT SELECT ON TABLE public.notifications TO karixo_backend_api;
    GRANT UPDATE (is_read, read_at) ON TABLE public.notifications TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_notification_staff_scope(text,uuid) TO karixo_backend_api;
  END IF;
END
$notification_backend$;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_staff_notifications_role_read ON public.staff_notifications;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_staff_notifications_role_update ON public.staff_notifications;--> statement-breakpoint
CREATE POLICY karixo_staff_notifications_role_read ON public.staff_notifications FOR SELECT TO karixo_runtime
  USING (public.karixo_rls_notification_staff_scope(target_role_key,target_user_id));--> statement-breakpoint
CREATE POLICY karixo_staff_notifications_role_update ON public.staff_notifications FOR UPDATE TO karixo_runtime
  USING (public.karixo_rls_notification_staff_scope(target_role_key,target_user_id))
  WITH CHECK (public.karixo_rls_notification_staff_scope(target_role_key,target_user_id) AND is_read);--> statement-breakpoint
REVOKE ALL ON TABLE public.staff_notifications FROM karixo_runtime;--> statement-breakpoint
GRANT SELECT ON TABLE public.staff_notifications TO karixo_runtime;--> statement-breakpoint
GRANT UPDATE (is_read) ON TABLE public.staff_notifications TO karixo_runtime;--> statement-breakpoint
DO $staff_notification_backend$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    EXECUTE 'DROP POLICY IF EXISTS karixo_staff_notifications_role_read_backend ON public.staff_notifications';
    EXECUTE 'DROP POLICY IF EXISTS karixo_staff_notifications_role_update_backend ON public.staff_notifications';
    EXECUTE 'CREATE POLICY karixo_staff_notifications_role_read_backend ON public.staff_notifications FOR SELECT TO karixo_backend_api USING (public.karixo_rls_notification_staff_scope(target_role_key,target_user_id))';
    EXECUTE 'CREATE POLICY karixo_staff_notifications_role_update_backend ON public.staff_notifications FOR UPDATE TO karixo_backend_api USING (public.karixo_rls_notification_staff_scope(target_role_key,target_user_id)) WITH CHECK (public.karixo_rls_notification_staff_scope(target_role_key,target_user_id) AND is_read)';
    REVOKE ALL ON TABLE public.staff_notifications FROM karixo_backend_api;
    GRANT SELECT ON TABLE public.staff_notifications TO karixo_backend_api;
    GRANT UPDATE (is_read) ON TABLE public.staff_notifications TO karixo_backend_api;
  END IF;
END
$staff_notification_backend$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_create_notification(
  p_id uuid, p_user_id text, p_type public.notification_type, p_title text,
  p_body text, p_link text, p_metadata jsonb, p_operation text,
  p_nonce uuid, p_xid bigint, p_signature text
)
RETURNS SETOF public.notifications
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  actor_id text;
  signed_payload text;
BEGIN
  IF p_operation NOT IN ('chat_message','request_lifecycle','review_event','offer_event',
      'payment_event','withdrawal_event','ticket_event','ticket_routing_system','agent_matchmaking')
     OR p_id IS NULL OR p_user_id IS NULL OR p_user_id = '' OR p_title IS NULL
     OR p_nonce IS NULL OR p_xid IS NULL OR p_xid <> txid_current()
     OR p_signature IS NULL OR p_signature !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'invalid notification operation proof' USING ERRCODE='42501';
  END IF;
  actor_id := public.karixo_rls_user_id();
  IF actor_id IS NULL AND p_operation <> 'ticket_routing_system' THEN
    RAISE EXCEPTION 'notification operation requires a verified user or explicit ticket system operation' USING ERRCODE='42501';
  END IF;
  IF actor_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.users u WHERE u.id=actor_id AND u.is_active
      AND u.deleted_at IS NULL AND u.suspended_at IS NULL
  ) THEN
    RAISE EXCEPTION 'notification actor is not active' USING ERRCODE='42501';
  END IF;
  signed_payload := jsonb_build_array('karixo.notification.v1',p_xid::text,p_nonce::text,p_id::text,
    p_user_id,p_type::text,p_title,p_body,p_link,coalesce(p_metadata,'{}'::jsonb),p_operation)::text;
  IF NOT public.karixo_rls_verify_signature(signed_payload,p_signature) THEN
    RAISE EXCEPTION 'invalid notification operation signature' USING ERRCODE='42501';
  END IF;
  RETURN QUERY INSERT INTO public.notifications(id,user_id,type,title,body,link,metadata)
    VALUES (p_id,p_user_id,p_type,p_title,p_body,p_link,coalesce(p_metadata,'{}'::jsonb))
    RETURNING *;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_create_notification(uuid,text,public.notification_type,text,text,text,jsonb,text,uuid,bigint,text) FROM PUBLIC, authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_create_notification(uuid,text,public.notification_type,text,text,text,jsonb,text,uuid,bigint,text) TO karixo_runtime;--> statement-breakpoint
DO $notification_groups$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    GRANT EXECUTE ON FUNCTION public.karixo_rls_create_notification(uuid,text,public.notification_type,text,text,text,jsonb,text,uuid,bigint,text) TO karixo_backend_api;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_worker') THEN
    EXECUTE 'DROP POLICY IF EXISTS karixo_worker_notifications_read ON public.notifications';
    EXECUTE 'DROP POLICY IF EXISTS karixo_worker_notifications_delete ON public.notifications';
    REVOKE ALL ON TABLE public.notifications FROM karixo_worker;
    REVOKE SELECT (id,is_read,created_at) ON TABLE public.notifications FROM karixo_worker;
  END IF;
END
$notification_groups$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_prune_read_notifications(p_limit integer)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  removed integer;
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 10000 THEN
    RAISE EXCEPTION 'invalid notification cleanup batch' USING ERRCODE='22023';
  END IF;
  WITH candidates AS (
    SELECT id FROM public.notifications
    WHERE is_read AND created_at < clock_timestamp() - interval '90 days'
    ORDER BY created_at,id LIMIT p_limit FOR UPDATE SKIP LOCKED
  ), removed_rows AS (
    DELETE FROM public.notifications n USING candidates c WHERE n.id=c.id RETURNING 1
  ) SELECT count(*)::integer INTO removed FROM removed_rows;
  RETURN coalesce(removed,0);
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_prune_read_notifications(integer) FROM PUBLIC, authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_prune_read_notifications(integer) TO karixo_runtime;--> statement-breakpoint
DO $notification_cleanup_worker$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_worker') THEN
    GRANT EXECUTE ON FUNCTION public.karixo_rls_prune_read_notifications(integer) TO karixo_worker;
  END IF;
END
$notification_cleanup_worker$;
