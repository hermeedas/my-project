-- Apply explicitly to the approved target as table owner, NOT from build/start.
-- karixo_backend_api is a NOLOGIN capability group assigned only to the
-- enrolled Web role. Row access still requires the signed transaction identity.
BEGIN;
SET LOCAL lock_timeout = '3s';
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='karixo_backend_api' AND NOT (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb)) THEN
    RAISE EXCEPTION 'safe backend group is required';
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname IN ('anon','authenticated') AND pg_has_role(oid,'karixo_backend_api','MEMBER')) THEN
    RAISE EXCEPTION 'browser role may not inherit backend group';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles r WHERE r.rolname='karixo_runtime'
      AND (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb)) THEN
    RAISE EXCEPTION 'Runtime must not have administrative or RLS-bypass attributes';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles r WHERE r.rolname='karixo_runtime'
      AND EXISTS (SELECT 1 FROM pg_roles privileged WHERE (privileged.rolsuper OR privileged.rolbypassrls)
        AND pg_has_role(r.oid,privileged.oid,'MEMBER'))) THEN
    RAISE EXCEPTION 'Runtime may not inherit or SET ROLE into a privileged role';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles r JOIN pg_roles worker ON worker.rolname='karixo_worker'
      WHERE r.rolname='karixo_runtime' AND pg_has_role(r.oid,worker.oid,'MEMBER')) THEN
    RAISE EXCEPTION 'Runtime may not SET ROLE into the cross-request worker capability';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      JOIN pg_roles owner_role ON owner_role.oid=c.relowner
      WHERE n.nspname='public' AND c.relname IN ('payments','transactions','payment_attempts','escrows','refunds','settlements')
        AND owner_role.rolname IN ('karixo_runtime','karixo_backend_api')) THEN
    RAISE EXCEPTION 'Runtime/backend group may not own protected financial tables';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles r JOIN pg_roles owner_role ON pg_has_role(r.oid,owner_role.oid,'MEMBER')
      WHERE r.rolname IN ('karixo_runtime','karixo_backend_api') AND EXISTS (
        SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND c.relname IN ('payments','transactions','payment_attempts','escrows','refunds','settlements')
          AND c.relowner=owner_role.oid)) THEN
    RAISE EXCEPTION 'Runtime/backend group may not SET ROLE into protected financial table owners';
  END IF;
  IF to_regprocedure('public.karixo_rls_chat_can_read(text)') IS NULL
     OR to_regprocedure('public.karixo_rls_set_user_identity(text,bigint,uuid,bigint,text)') IS NULL
     OR to_regprocedure('public.karixo_rls_create_notification(uuid,text,public.notification_type,text,text,text,jsonb,text,uuid,bigint,text)') IS NULL
     OR to_regprocedure('public.karixo_rls_notification_staff_scope(text,uuid)') IS NULL
     OR to_regprocedure('public.karixo_rls_append_financial_audit(uuid,text,text,text,text,text,jsonb,jsonb,integer,text,text,jsonb,uuid,bigint,text)') IS NULL
     OR to_regprocedure('public.karixo_rls_finance_staff()') IS NULL
     OR to_regprocedure('public.karixo_rls_authorize_payment_mutation(text,text,bigint,uuid,text)') IS NULL
     OR to_regprocedure('public.karixo_rls_payment_by_gateway_ref(text)') IS NULL
     OR to_regprocedure('public.karixo_rls_can_create_escrow(text,text,text)') IS NULL
     OR to_regprocedure('public.karixo_rls_guard_escrow_write()') IS NULL
     OR to_regprocedure('public.karixo_rls_guard_refund_write()') IS NULL
     OR to_regprocedure('public.karixo_rls_guard_transaction_insert()') IS NULL
     OR to_regprocedure('public.karixo_rls_guard_settlement_write()') IS NULL
     OR to_regprocedure('public.karixo_rls_check_settlement_transaction_pair()') IS NULL
     OR to_regprocedure('public.karixo_rls_check_transaction_settlement_pair()') IS NULL
     OR to_regclass('public.idx_settlements_provider_reference_unique') IS NULL
     OR to_regclass('public.idx_settlements_transaction_id_unique') IS NULL
     OR to_regclass('public.idx_transactions_escrow_release_unique') IS NULL
     OR to_regclass('public.idx_payments_one_open_per_request') IS NULL THEN
    RAISE EXCEPTION 'transaction-bound chat, notification and finance RLS migrations must be applied before backend grants';
  END IF;
END $$;
DROP POLICY IF EXISTS karixo_backend_messages ON public.messages;
DROP POLICY IF EXISTS karixo_chat_conversations_select_backend ON public.conversations;
DROP POLICY IF EXISTS karixo_chat_conversations_insert_backend ON public.conversations;
DROP POLICY IF EXISTS karixo_chat_conversations_update_backend ON public.conversations;
DROP POLICY IF EXISTS karixo_chat_messages_select_backend ON public.messages;
DROP POLICY IF EXISTS karixo_chat_messages_insert_backend ON public.messages;
DROP POLICY IF EXISTS karixo_chat_messages_update_backend ON public.messages;
DROP POLICY IF EXISTS karixo_chat_security_logs_staff_read_backend ON public.chat_security_logs;
DROP POLICY IF EXISTS karixo_chat_security_logs_participant_insert_backend ON public.chat_security_logs;
DROP POLICY IF EXISTS karixo_backend_notifications ON public.notifications;
DROP POLICY IF EXISTS karixo_notifications_owner_select_backend ON public.notifications;
DROP POLICY IF EXISTS karixo_notifications_owner_update_backend ON public.notifications;
DROP POLICY IF EXISTS karixo_staff_notifications_role_read_backend ON public.staff_notifications;
DROP POLICY IF EXISTS karixo_staff_notifications_role_update_backend ON public.staff_notifications;
DROP POLICY IF EXISTS karixo_payments_select_backend ON public.payments;
DROP POLICY IF EXISTS karixo_payments_insert_backend ON public.payments;
DROP POLICY IF EXISTS karixo_payments_update_backend ON public.payments;
DROP POLICY IF EXISTS karixo_transactions_select_backend ON public.transactions;
DROP POLICY IF EXISTS karixo_transactions_insert_backend ON public.transactions;
DROP POLICY IF EXISTS karixo_transactions_update_backend ON public.transactions;
DROP POLICY IF EXISTS karixo_payment_attempts_select_backend ON public.payment_attempts;
GRANT EXECUTE ON FUNCTION public.karixo_rls_set_user_identity(text,bigint,uuid,bigint,text) TO karixo_backend_api;
GRANT EXECUTE ON FUNCTION public.karixo_rls_user_id() TO karixo_backend_api;
GRANT EXECUTE ON FUNCTION public.karixo_rls_chat_is_staff_reader() TO karixo_backend_api;
GRANT EXECUTE ON FUNCTION public.karixo_rls_chat_is_participant(text) TO karixo_backend_api;
GRANT EXECUTE ON FUNCTION public.karixo_rls_chat_can_read(text) TO karixo_backend_api;
GRANT EXECUTE ON FUNCTION public.karixo_rls_chat_can_create(text,text,text,text) TO karixo_backend_api;
CREATE POLICY karixo_chat_conversations_select_backend ON public.conversations FOR SELECT TO karixo_backend_api
  USING (public.karixo_rls_chat_can_read(id));
CREATE POLICY karixo_chat_conversations_insert_backend ON public.conversations FOR INSERT TO karixo_backend_api
  WITH CHECK (public.karixo_rls_chat_can_create(request_id, booking_id, customer_id, specialist_id));
CREATE POLICY karixo_chat_conversations_update_backend ON public.conversations FOR UPDATE TO karixo_backend_api
  USING (public.karixo_rls_chat_is_participant(id)) WITH CHECK (public.karixo_rls_chat_is_participant(id));
CREATE POLICY karixo_chat_messages_select_backend ON public.messages FOR SELECT TO karixo_backend_api
  USING (public.karixo_rls_chat_can_read(conversation_id));
CREATE POLICY karixo_chat_messages_insert_backend ON public.messages FOR INSERT TO karixo_backend_api
  WITH CHECK (sender_id = public.karixo_rls_user_id() AND NOT is_read AND read_at IS NULL
    AND public.karixo_rls_chat_is_participant(conversation_id)
    AND EXISTS (SELECT 1 FROM public.conversations c WHERE c.id = conversation_id AND c.is_active AND c.status = 'active'));
CREATE POLICY karixo_chat_messages_update_backend ON public.messages FOR UPDATE TO karixo_backend_api
  USING (sender_id <> public.karixo_rls_user_id() AND public.karixo_rls_chat_is_participant(conversation_id))
  WITH CHECK (sender_id <> public.karixo_rls_user_id() AND public.karixo_rls_chat_is_participant(conversation_id));
CREATE POLICY karixo_chat_security_logs_staff_read_backend ON public.chat_security_logs FOR SELECT TO karixo_backend_api
  USING (public.karixo_rls_chat_is_staff_reader());
CREATE POLICY karixo_chat_security_logs_participant_insert_backend ON public.chat_security_logs FOR INSERT TO karixo_backend_api
  WITH CHECK (sender_id = public.karixo_rls_user_id() AND public.karixo_rls_chat_is_participant(conversation_id)
    AND message_content = '[redacted]' AND detected_value IS NULL);
REVOKE ALL ON public.notifications, public.staff_notifications FROM karixo_backend_api;
GRANT SELECT ON public.notifications, public.staff_notifications TO karixo_backend_api;
GRANT UPDATE (is_read, read_at) ON public.notifications TO karixo_backend_api;
GRANT UPDATE (is_read) ON public.staff_notifications TO karixo_backend_api;
REVOKE ALL ON public.financial_audit_logs FROM karixo_backend_api;
GRANT EXECUTE ON FUNCTION public.karixo_rls_append_financial_audit(uuid,text,text,text,text,text,jsonb,jsonb,integer,text,text,jsonb,uuid,bigint,text) TO karixo_backend_api;
GRANT EXECUTE ON FUNCTION public.karixo_rls_notification_staff_scope(text,uuid) TO karixo_backend_api;
GRANT EXECUTE ON FUNCTION public.karixo_rls_create_notification(uuid,text,public.notification_type,text,text,text,jsonb,text,uuid,bigint,text) TO karixo_backend_api;
CREATE POLICY karixo_notifications_owner_select_backend ON public.notifications FOR SELECT TO karixo_backend_api
  USING (user_id = public.karixo_rls_user_id());
CREATE POLICY karixo_notifications_owner_update_backend ON public.notifications FOR UPDATE TO karixo_backend_api
  USING (user_id = public.karixo_rls_user_id())
  WITH CHECK (user_id = public.karixo_rls_user_id() AND is_read AND read_at IS NOT NULL);
CREATE POLICY karixo_staff_notifications_role_read_backend ON public.staff_notifications FOR SELECT TO karixo_backend_api
  USING (public.karixo_rls_notification_staff_scope(target_role_key,target_user_id));
CREATE POLICY karixo_staff_notifications_role_update_backend ON public.staff_notifications FOR UPDATE TO karixo_backend_api
  USING (public.karixo_rls_notification_staff_scope(target_role_key,target_user_id))
  WITH CHECK (public.karixo_rls_notification_staff_scope(target_role_key,target_user_id) AND is_read);
GRANT EXECUTE ON FUNCTION public.karixo_rls_finance_staff() TO karixo_backend_api;
GRANT EXECUTE ON FUNCTION public.karixo_rls_authorize_payment_mutation(text,text,bigint,uuid,text) TO karixo_backend_api;
GRANT EXECUTE ON FUNCTION public.karixo_rls_payment_by_gateway_ref(text) TO karixo_backend_api;
GRANT EXECUTE ON FUNCTION public.karixo_rls_can_create_escrow(text,text,text) TO karixo_backend_api;
GRANT EXECUTE ON FUNCTION public.karixo_rls_escrow_client(uuid) TO karixo_backend_api;
GRANT EXECUTE ON FUNCTION public.karixo_rls_escrow_specialist(uuid) TO karixo_backend_api;
GRANT EXECUTE ON FUNCTION public.karixo_rls_refund_specialist(uuid) TO karixo_backend_api;
REVOKE ALL ON public.escrows,public.refunds FROM karixo_backend_api;
GRANT SELECT,INSERT ON public.escrows TO karixo_backend_api;
GRANT UPDATE(status,release_requested_at,released_at,updated_at) ON public.escrows TO karixo_backend_api;
GRANT SELECT,INSERT ON public.refunds TO karixo_backend_api;
GRANT UPDATE(status,reviewed_by,review_note,reviewed_at,completed_at,provider_reference,updated_at) ON public.refunds TO karixo_backend_api;
GRANT EXECUTE ON FUNCTION public.karixo_rls_settlement_owner(text) TO karixo_backend_api;
GRANT EXECUTE ON FUNCTION public.karixo_rls_can_create_settlement(text,uuid) TO karixo_backend_api;
REVOKE ALL ON public.settlements FROM karixo_backend_api;
GRANT SELECT,INSERT ON public.settlements TO karixo_backend_api;
GRANT UPDATE(status,processed_at,provider_reference,approved_by,updated_at) ON public.settlements TO karixo_backend_api;
DROP POLICY IF EXISTS karixo_settlements_select_backend ON public.settlements;
DROP POLICY IF EXISTS karixo_settlements_insert_backend ON public.settlements;
DROP POLICY IF EXISTS karixo_settlements_update_backend ON public.settlements;
CREATE POLICY karixo_settlements_select_backend ON public.settlements FOR SELECT TO karixo_backend_api
  USING (public.karixo_rls_settlement_owner(specialist_id) OR public.karixo_rls_finance_staff());
CREATE POLICY karixo_settlements_insert_backend ON public.settlements FOR INSERT TO karixo_backend_api
  WITH CHECK (public.karixo_rls_can_create_settlement(specialist_id,transaction_id));
CREATE POLICY karixo_settlements_update_backend ON public.settlements FOR UPDATE TO karixo_backend_api
  USING (public.karixo_rls_finance_staff()) WITH CHECK (public.karixo_rls_finance_staff());
DROP POLICY IF EXISTS karixo_escrows_select_backend ON public.escrows;
DROP POLICY IF EXISTS karixo_escrows_insert_backend ON public.escrows;
DROP POLICY IF EXISTS karixo_escrows_update_backend ON public.escrows;
DROP POLICY IF EXISTS karixo_refunds_select_backend ON public.refunds;
DROP POLICY IF EXISTS karixo_refunds_insert_backend ON public.refunds;
DROP POLICY IF EXISTS karixo_refunds_update_backend ON public.refunds;
CREATE POLICY karixo_escrows_select_backend ON public.escrows FOR SELECT TO karixo_backend_api
  USING (public.karixo_rls_escrow_client(id) OR public.karixo_rls_escrow_specialist(id) OR public.karixo_rls_finance_staff());
CREATE POLICY karixo_escrows_insert_backend ON public.escrows FOR INSERT TO karixo_backend_api
  WITH CHECK (public.karixo_rls_can_create_escrow(client_id,request_id,specialist_id));
CREATE POLICY karixo_escrows_update_backend ON public.escrows FOR UPDATE TO karixo_backend_api
  USING (public.karixo_rls_escrow_client(id) OR public.karixo_rls_escrow_specialist(id) OR public.karixo_rls_finance_staff())
  WITH CHECK (public.karixo_rls_escrow_client(id) OR public.karixo_rls_escrow_specialist(id) OR public.karixo_rls_finance_staff());
CREATE POLICY karixo_refunds_select_backend ON public.refunds FOR SELECT TO karixo_backend_api
  USING (customer_id=public.karixo_rls_user_id() OR public.karixo_rls_refund_specialist(id) OR public.karixo_rls_finance_staff());
CREATE POLICY karixo_refunds_insert_backend ON public.refunds FOR INSERT TO karixo_backend_api
  WITH CHECK (customer_id=public.karixo_rls_user_id());
CREATE POLICY karixo_refunds_update_backend ON public.refunds FOR UPDATE TO karixo_backend_api
  USING (public.karixo_rls_finance_staff()) WITH CHECK (public.karixo_rls_finance_staff());
CREATE POLICY karixo_payments_select_backend ON public.payments FOR SELECT TO karixo_backend_api
  USING (user_id=public.karixo_rls_user_id() OR public.karixo_rls_finance_staff());
CREATE POLICY karixo_payments_insert_backend ON public.payments FOR INSERT TO karixo_backend_api
  WITH CHECK (user_id=public.karixo_rls_user_id());
CREATE POLICY karixo_payments_update_backend ON public.payments FOR UPDATE TO karixo_backend_api
  USING (user_id=public.karixo_rls_user_id() OR public.karixo_rls_finance_staff())
  WITH CHECK (user_id=public.karixo_rls_user_id() OR public.karixo_rls_finance_staff());
CREATE POLICY karixo_transactions_select_backend ON public.transactions FOR SELECT TO karixo_backend_api
  USING (user_id=public.karixo_rls_user_id() OR public.karixo_rls_finance_staff());
CREATE POLICY karixo_transactions_insert_backend ON public.transactions FOR INSERT TO karixo_backend_api
  WITH CHECK ((user_id=public.karixo_rls_user_id() AND type='payment' AND EXISTS (
    SELECT 1 FROM public.payments p WHERE p.id=payment_id AND p.user_id=transactions.user_id
      AND p.request_id=transactions.request_id AND p.status IN ('paid','held_in_escrow')
      AND p.gateway_ref=transactions.gateway_ref AND p.amount=transactions.amount
      AND p.commission_amount=transactions.commission_amount AND p.settlement_amount=transactions.settlement_amount))
    OR (type='settlement' AND method='manual_settlement' AND request_id IS NOT NULL
      AND public.karixo_rls_finance_staff() AND status='settled'
      AND EXISTS (SELECT 1 FROM public.escrows e JOIN public.specialist_profiles sp ON sp.id=e.specialist_id
        WHERE e.request_id=transactions.request_id AND e.status='settled' AND e.released_at IS NOT NULL
          AND sp.user_id=transactions.user_id AND transactions.amount=e.settlement_amount
          AND transactions.settlement_amount=e.settlement_amount
          AND transactions.commission_amount=e.commission_amount))
    OR (user_id=public.karixo_rls_user_id() AND type='settlement' AND request_id IS NULL
      AND method='manual_settlement' AND status='created' AND payment_id IS NULL AND offer_id IS NULL
      AND gateway_ref IS NULL AND paid_at IS NULL AND settled_at IS NULL
      AND amount>0 AND amount=settlement_amount AND commission_amount=0
      AND EXISTS (SELECT 1 FROM public.users u JOIN public.specialist_profiles sp ON sp.user_id=u.id
        WHERE u.id=transactions.user_id AND u.id=public.karixo_rls_user_id()
          AND u.role::text='specialist' AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL)));
CREATE POLICY karixo_transactions_update_backend ON public.transactions FOR UPDATE TO karixo_backend_api
  USING (public.karixo_rls_finance_staff()) WITH CHECK (public.karixo_rls_finance_staff());
CREATE POLICY karixo_payment_attempts_select_backend ON public.payment_attempts FOR SELECT TO karixo_backend_api
  USING (EXISTS (SELECT 1 FROM public.payments p WHERE p.id=payment_id
    AND (p.user_id=public.karixo_rls_user_id() OR public.karixo_rls_finance_staff())));
REVOKE ALL ON public.payments,public.transactions,public.payment_attempts FROM karixo_backend_api;
GRANT SELECT ON public.payments,public.transactions,public.payment_attempts TO karixo_backend_api;
GRANT INSERT ON public.payments,public.transactions TO karixo_backend_api;
GRANT UPDATE (status,gateway_ref,gateway_url,provider,paid_at,updated_at) ON public.payments TO karixo_backend_api;
GRANT UPDATE (status,gateway_ref,settled_at,description,updated_at) ON public.transactions TO karixo_backend_api;
REVOKE ALL ON public.conversations, public.messages FROM karixo_backend_api;
GRANT SELECT, INSERT ON public.conversations TO karixo_backend_api;
GRANT UPDATE (last_message_preview, last_message_at, updated_at) ON public.conversations TO karixo_backend_api;
GRANT SELECT ON public.messages TO karixo_backend_api;
GRANT INSERT (id, conversation_id, sender_id, content, message_type, attachment_url, attachment_type, is_read, read_at, created_at) ON public.messages TO karixo_backend_api;
GRANT UPDATE (is_read, read_at) ON public.messages TO karixo_backend_api;
REVOKE ALL ON public.chat_security_logs FROM karixo_backend_api;
GRANT SELECT ON public.chat_security_logs TO karixo_backend_api;
GRANT INSERT (id, conversation_id, booking_id, request_id, sender_id, message_content, detected_type, detected_value, risk_level, action_taken, is_before_contract, created_at)
  ON public.chat_security_logs TO karixo_backend_api;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid='public.messages'::regclass AND attname='delivered_at' AND NOT attisdropped) THEN
    GRANT UPDATE (delivered_at) ON public.messages TO karixo_backend_api;
  END IF;
END $$;
-- Preserve notifications separately; this policy is not a chat-message bypass.
-- A later notifications RLS slice will replace it with owner-bound operations.
COMMIT;
