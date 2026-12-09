-- Transaction-bound, least-privilege RLS for private conversations and messages.
-- The application runtime can see participant threads; only explicit chat.read
-- staff roles (support_agent/admin/super_admin) can read across threads. Writes
-- remain participant-bound and limited to the columns used by chat workflows.
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_chat_is_staff_reader()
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
       AND actor.role::text IN ('support_agent', 'admin', 'super_admin')
  )
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_chat_is_participant(p_conversation_id text)
RETURNS boolean
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
  SELECT EXISTS (
    SELECT 1
      FROM public.conversations AS c
      JOIN public.users AS actor ON actor.id = public.karixo_rls_user_id()
      LEFT JOIN public.specialist_profiles AS specialist ON specialist.id = c.specialist_id
     WHERE c.id = p_conversation_id
       AND actor.is_active AND actor.deleted_at IS NULL AND actor.suspended_at IS NULL
       AND (actor.id = c.customer_id OR actor.id = specialist.user_id)
  )
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_chat_can_read(p_conversation_id text)
RETURNS boolean
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
  SELECT public.karixo_rls_chat_is_participant(p_conversation_id)
      OR public.karixo_rls_chat_is_staff_reader()
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_chat_can_create(
  p_request_id text, p_booking_id text, p_customer_id text, p_specialist_id text
)
RETURNS boolean
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
  SELECT EXISTS (
    SELECT 1
      FROM public.users AS actor
     WHERE actor.id = public.karixo_rls_user_id()
       AND actor.is_active AND actor.deleted_at IS NULL AND actor.suspended_at IS NULL
       AND (
         (actor.id = p_customer_id OR EXISTS (
           SELECT 1 FROM public.specialist_profiles AS sp
            WHERE sp.id = p_specialist_id AND sp.user_id = actor.id
         ))
         OR (actor.role::text IN ('admin', 'super_admin') AND p_request_id IS NOT NULL)
       )
       AND (
         (p_request_id IS NOT NULL AND p_booking_id IS NULL AND EXISTS (
           SELECT 1 FROM public.requests AS r
           JOIN public.specialist_profiles AS sp ON sp.id = r.selected_specialist_id
            WHERE r.id = p_request_id AND r.user_id = p_customer_id
              AND r.selected_specialist_id = p_specialist_id
         ))
         OR (p_booking_id IS NOT NULL AND p_request_id IS NULL AND EXISTS (
           SELECT 1 FROM public.bookings AS b
            WHERE b.id = p_booking_id AND b.user_id = p_customer_id
              AND b.specialist_id = p_specialist_id
         ))
       )
  )
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_chat_is_staff_reader() FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_chat_is_participant(text) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_chat_can_read(text) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_chat_can_create(text,text,text,text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_chat_is_staff_reader() TO karixo_runtime;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_chat_is_participant(text) TO karixo_runtime;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_chat_can_read(text) TO karixo_runtime;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_chat_can_create(text,text,text,text) TO karixo_runtime;--> statement-breakpoint
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_runtime_access ON public.messages;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_chat_conversations_select ON public.conversations;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_chat_conversations_insert ON public.conversations;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_chat_conversations_update ON public.conversations;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_chat_messages_select ON public.messages;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_chat_messages_insert ON public.messages;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_chat_messages_update_receipt ON public.messages;--> statement-breakpoint
CREATE POLICY karixo_chat_conversations_select ON public.conversations FOR SELECT TO karixo_runtime
  USING (public.karixo_rls_chat_can_read(id));--> statement-breakpoint
CREATE POLICY karixo_chat_conversations_insert ON public.conversations FOR INSERT TO karixo_runtime
  WITH CHECK (public.karixo_rls_chat_can_create(request_id, booking_id, customer_id, specialist_id));--> statement-breakpoint
CREATE POLICY karixo_chat_conversations_update ON public.conversations FOR UPDATE TO karixo_runtime
  USING (public.karixo_rls_chat_is_participant(id))
  WITH CHECK (public.karixo_rls_chat_is_participant(id));--> statement-breakpoint
CREATE POLICY karixo_chat_messages_select ON public.messages FOR SELECT TO karixo_runtime
  USING (public.karixo_rls_chat_can_read(conversation_id));--> statement-breakpoint
CREATE POLICY karixo_chat_messages_insert ON public.messages FOR INSERT TO karixo_runtime
  WITH CHECK (sender_id = public.karixo_rls_user_id() AND NOT is_read AND read_at IS NULL
    AND public.karixo_rls_chat_is_participant(conversation_id)
    AND EXISTS (SELECT 1 FROM public.conversations c WHERE c.id = conversation_id AND c.is_active AND c.status = 'active'));--> statement-breakpoint
CREATE POLICY karixo_chat_messages_update_receipt ON public.messages FOR UPDATE TO karixo_runtime
  USING (sender_id <> public.karixo_rls_user_id() AND public.karixo_rls_chat_is_participant(conversation_id))
  WITH CHECK (sender_id <> public.karixo_rls_user_id() AND public.karixo_rls_chat_is_participant(conversation_id));--> statement-breakpoint
ALTER TABLE public.chat_security_logs ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_chat_security_logs_staff_read ON public.chat_security_logs;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_chat_security_logs_participant_insert ON public.chat_security_logs;--> statement-breakpoint
CREATE POLICY karixo_chat_security_logs_staff_read ON public.chat_security_logs FOR SELECT TO karixo_runtime
  USING (public.karixo_rls_chat_is_staff_reader());--> statement-breakpoint
CREATE POLICY karixo_chat_security_logs_participant_insert ON public.chat_security_logs FOR INSERT TO karixo_runtime
  WITH CHECK (sender_id = public.karixo_rls_user_id()
    AND public.karixo_rls_chat_is_participant(conversation_id)
    AND message_content = '[redacted]' AND detected_value IS NULL);--> statement-breakpoint
REVOKE ALL ON TABLE public.conversations, public.messages, public.chat_security_logs FROM karixo_runtime;--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE public.conversations TO karixo_runtime;--> statement-breakpoint
GRANT UPDATE (last_message_preview, last_message_at, updated_at) ON TABLE public.conversations TO karixo_runtime;--> statement-breakpoint
GRANT SELECT ON TABLE public.messages TO karixo_runtime;--> statement-breakpoint
GRANT INSERT (id, conversation_id, sender_id, content, message_type, attachment_url, attachment_type, is_read, read_at, created_at) ON TABLE public.messages TO karixo_runtime;--> statement-breakpoint
GRANT UPDATE (is_read, read_at) ON TABLE public.messages TO karixo_runtime;--> statement-breakpoint
DO $delivery_column$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid = 'public.messages'::regclass AND attname = 'delivered_at' AND NOT attisdropped) THEN
    GRANT UPDATE (delivered_at) ON TABLE public.messages TO karixo_runtime;
  END IF;
END
$delivery_column$;--> statement-breakpoint
GRANT SELECT ON TABLE public.chat_security_logs TO karixo_runtime;--> statement-breakpoint
GRANT INSERT (id, conversation_id, booking_id, request_id, sender_id, message_content, detected_type, detected_value, risk_level, action_taken, is_before_contract, created_at)
  ON TABLE public.chat_security_logs TO karixo_runtime;--> statement-breakpoint
DO $runtime_group$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'karixo_backend_api') THEN
    EXECUTE 'DROP POLICY IF EXISTS karixo_backend_messages ON public.messages';
    REVOKE ALL ON TABLE public.conversations, public.messages, public.chat_security_logs FROM karixo_backend_api;
    GRANT SELECT, INSERT ON TABLE public.conversations TO karixo_backend_api;
    GRANT UPDATE (last_message_preview, last_message_at, updated_at) ON TABLE public.conversations TO karixo_backend_api;
    GRANT SELECT ON TABLE public.messages TO karixo_backend_api;
    GRANT INSERT (id, conversation_id, sender_id, content, message_type, attachment_url, attachment_type, created_at) ON TABLE public.messages TO karixo_backend_api;
    GRANT UPDATE (is_read, read_at) ON TABLE public.messages TO karixo_backend_api;
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid = 'public.messages'::regclass AND attname = 'delivered_at' AND NOT attisdropped) THEN
      GRANT UPDATE (delivered_at) ON TABLE public.messages TO karixo_backend_api;
    END IF;
    GRANT SELECT ON TABLE public.chat_security_logs TO karixo_backend_api;
    GRANT INSERT (id, conversation_id, booking_id, request_id, sender_id, message_content, detected_type, detected_value, risk_level, action_taken, is_before_contract, created_at)
      ON TABLE public.chat_security_logs TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_set_user_identity(text,bigint,uuid,bigint,text) TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_user_id() TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_chat_is_staff_reader() TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_chat_is_participant(text) TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_chat_can_read(text) TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_chat_can_create(text,text,text,text) TO karixo_backend_api;
    EXECUTE 'CREATE POLICY karixo_chat_conversations_select_backend ON public.conversations FOR SELECT TO karixo_backend_api USING (public.karixo_rls_chat_can_read(id))';
    EXECUTE 'CREATE POLICY karixo_chat_conversations_insert_backend ON public.conversations FOR INSERT TO karixo_backend_api WITH CHECK (public.karixo_rls_chat_can_create(request_id, booking_id, customer_id, specialist_id))';
    EXECUTE 'CREATE POLICY karixo_chat_conversations_update_backend ON public.conversations FOR UPDATE TO karixo_backend_api USING (public.karixo_rls_chat_is_participant(id)) WITH CHECK (public.karixo_rls_chat_is_participant(id))';
    EXECUTE 'CREATE POLICY karixo_chat_messages_select_backend ON public.messages FOR SELECT TO karixo_backend_api USING (public.karixo_rls_chat_can_read(conversation_id))';
    EXECUTE 'CREATE POLICY karixo_chat_messages_insert_backend ON public.messages FOR INSERT TO karixo_backend_api WITH CHECK (sender_id = public.karixo_rls_user_id() AND NOT is_read AND read_at IS NULL AND public.karixo_rls_chat_is_participant(conversation_id) AND EXISTS (SELECT 1 FROM public.conversations c WHERE c.id = conversation_id AND c.is_active AND c.status = ''active''))';
    EXECUTE 'CREATE POLICY karixo_chat_messages_update_backend ON public.messages FOR UPDATE TO karixo_backend_api USING (sender_id <> public.karixo_rls_user_id() AND public.karixo_rls_chat_is_participant(conversation_id)) WITH CHECK (sender_id <> public.karixo_rls_user_id() AND public.karixo_rls_chat_is_participant(conversation_id))';
    EXECUTE 'CREATE POLICY karixo_chat_security_logs_staff_read_backend ON public.chat_security_logs FOR SELECT TO karixo_backend_api USING (public.karixo_rls_chat_is_staff_reader())';
    EXECUTE 'CREATE POLICY karixo_chat_security_logs_participant_insert_backend ON public.chat_security_logs FOR INSERT TO karixo_backend_api WITH CHECK (sender_id = public.karixo_rls_user_id() AND public.karixo_rls_chat_is_participant(conversation_id) AND message_content = ''[redacted]'' AND detected_value IS NULL)';
  END IF;
END
$runtime_group$;--> statement-breakpoint
