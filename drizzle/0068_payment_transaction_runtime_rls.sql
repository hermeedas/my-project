-- Payment/transaction confidentiality and guarded payment state transitions.
-- The runtime has no direct way to write payment state: narrowly scoped
-- mutations require an application HMAC bound to this PostgreSQL transaction.
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_finance_staff()
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id=public.karixo_rls_user_id()
    AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL
    AND u.role::text IN ('financial_manager','admin','super_admin'))
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_finance_staff() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_finance_staff() TO karixo_runtime;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_authorize_payment_mutation(
  p_payment_id text,p_operation text,p_xid bigint,p_nonce uuid,p_signature text
)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE payload text;
BEGIN
  IF p_payment_id IS NULL OR length(p_payment_id) NOT BETWEEN 1 AND 255 OR p_payment_id ~ '[|[:cntrl:]]'
     OR p_operation NOT IN ('provider_outcome','capture','refund_start','refund_finish')
     OR p_xid IS NULL OR p_xid <> txid_current() OR p_nonce IS NULL
     OR p_signature IS NULL OR p_signature !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'invalid payment mutation proof' USING ERRCODE='42501';
  END IF;
  payload := jsonb_build_array('karixo.payment.mutation.v1',p_xid::text,p_nonce::text,p_payment_id,p_operation)::text;
  IF NOT public.karixo_rls_verify_signature(payload,p_signature) THEN
    RAISE EXCEPTION 'invalid payment mutation signature' USING ERRCODE='42501';
  END IF;
  IF p_operation IN ('refund_start','refund_finish') THEN
    IF NOT public.karixo_rls_finance_staff() THEN RAISE EXCEPTION 'finance staff required' USING ERRCODE='42501'; END IF;
  ELSIF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id=public.karixo_rls_user_id()
      AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL) THEN
    RAISE EXCEPTION 'active payment actor required' USING ERRCODE='42501';
  END IF;
  PERFORM set_config('karixo.payment_mutation',jsonb_build_array('karixo.payment.mutation.v1',p_xid::text,
    p_nonce::text,p_payment_id,p_operation,p_signature)::text,true);
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_authorize_payment_mutation(text,text,bigint,uuid,text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_authorize_payment_mutation(text,text,bigint,uuid,text) TO karixo_runtime;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_guard_payment_write()
RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE proof jsonb; payload text; actor text; allowed boolean := false; table_owner text;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO table_owner FROM pg_catalog.pg_class c WHERE c.oid=TG_RELID;
  -- Schema owner/superuser is the migration and break-glass trust boundary;
  -- production web/worker logins must remain nonowners (checked at rollout).
  IF session_user=table_owner OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname=session_user AND r.rolsuper) THEN
    IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  actor := public.karixo_rls_user_id();
  IF TG_OP='INSERT' THEN
    IF actor IS NULL OR NEW.user_id IS DISTINCT FROM actor OR NEW.status::text <> 'payment_pending'
       OR NEW.amount <= 0 OR NEW.amount_minor IS NULL OR NEW.amount_minor <= 0
       OR NEW.amount <> NEW.amount_minor OR NEW.currency <> 'TOMAN'
       OR NEW.gateway_ref IS NOT NULL OR NEW.paid_at IS NOT NULL
       OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id=actor AND u.is_active
          AND u.deleted_at IS NULL AND u.suspended_at IS NULL)
       OR NOT EXISTS (SELECT 1 FROM public.requests r JOIN public.offers o ON o.id=r.selected_offer_id
          WHERE r.id=NEW.request_id AND r.user_id=actor AND o.status='accepted') THEN
      RAISE EXCEPTION 'invalid payment reservation' USING ERRCODE='42501';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP <> 'UPDATE' THEN RAISE EXCEPTION 'payment rows are append-only' USING ERRCODE='42501'; END IF;
  proof := nullif(current_setting('karixo.payment_mutation',true),'')::jsonb;
  IF proof IS NULL OR jsonb_typeof(proof) <> 'array' THEN
    RAISE EXCEPTION 'payment mutation authorization required' USING ERRCODE='42501';
  END IF;
  IF jsonb_array_length(proof) <> 6 OR proof->>0 <> 'karixo.payment.mutation.v1'
     OR proof->>1 <> txid_current()::text OR proof->>3 <> OLD.id OR proof->>5 !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'payment mutation authorization required' USING ERRCODE='42501';
  END IF;
  payload := jsonb_build_array(proof->>0,proof->>1,proof->>2,proof->>3,proof->>4)::text;
  IF NOT public.karixo_rls_verify_signature(payload,proof->>5) THEN
    RAISE EXCEPTION 'invalid payment mutation authorization' USING ERRCODE='42501';
  END IF;
  IF proof->>4='provider_outcome' THEN
    allowed := OLD.status::text='payment_pending' AND NEW.status::text IN ('created','failed')
      AND OLD.id=NEW.id AND OLD.request_id=NEW.request_id AND OLD.user_id=NEW.user_id
      AND OLD.amount=NEW.amount AND OLD.amount_minor=NEW.amount_minor AND OLD.currency=NEW.currency
      AND OLD.commission_amount=NEW.commission_amount AND OLD.settlement_amount=NEW.settlement_amount
      AND OLD.customer_fee_amount=NEW.customer_fee_amount AND OLD.specialist_fee_amount=NEW.specialist_fee_amount
      AND OLD.platform_fee_amount=NEW.platform_fee_amount AND OLD.idempotency_key=NEW.idempotency_key
      AND OLD.contract_id IS NOT DISTINCT FROM NEW.contract_id AND OLD.fee_policy_version IS NOT DISTINCT FROM NEW.fee_policy_version
      AND OLD.created_at=NEW.created_at AND OLD.paid_at IS NOT DISTINCT FROM NEW.paid_at
      AND ((NEW.status::text='failed' AND NEW.gateway_ref IS NOT DISTINCT FROM OLD.gateway_ref
        AND NEW.gateway_url IS NOT DISTINCT FROM OLD.gateway_url AND NEW.provider IS NOT DISTINCT FROM OLD.provider)
        OR (NEW.status::text='created' AND NEW.gateway_ref IS NOT NULL AND NEW.gateway_ref<>''
          AND NEW.gateway_url IS NOT NULL AND NEW.provider IN ('mock','zarinpal','zibal')))
      AND NEW.paid_at IS NULL;
  ELSIF proof->>4='capture' THEN
    allowed := OLD.status::text IN ('created','payment_pending') AND NEW.status::text='paid'
      AND OLD.id=NEW.id AND OLD.request_id=NEW.request_id AND OLD.user_id=NEW.user_id
      AND OLD.amount=NEW.amount AND OLD.amount_minor=NEW.amount_minor AND OLD.currency=NEW.currency
      AND OLD.commission_amount=NEW.commission_amount AND OLD.settlement_amount=NEW.settlement_amount
      AND OLD.customer_fee_amount=NEW.customer_fee_amount AND OLD.specialist_fee_amount=NEW.specialist_fee_amount
      AND OLD.platform_fee_amount=NEW.platform_fee_amount AND OLD.gateway_ref=NEW.gateway_ref
      AND OLD.gateway_url IS NOT DISTINCT FROM NEW.gateway_url AND OLD.provider IS NOT DISTINCT FROM NEW.provider
      AND OLD.idempotency_key IS NOT DISTINCT FROM NEW.idempotency_key
      AND OLD.contract_id IS NOT DISTINCT FROM NEW.contract_id
      AND OLD.fee_policy_version IS NOT DISTINCT FROM NEW.fee_policy_version AND OLD.created_at=NEW.created_at
      AND NEW.paid_at IS NOT NULL AND NEW.gateway_ref IS NOT NULL;
  ELSIF proof->>4='refund_start' THEN
    allowed := OLD.status::text IN ('paid','held_in_escrow') AND NEW.status::text='refund_processing'
      AND OLD.id=NEW.id AND OLD.request_id=NEW.request_id AND OLD.user_id=NEW.user_id
      AND OLD.amount=NEW.amount AND OLD.amount_minor=NEW.amount_minor AND OLD.currency=NEW.currency
      AND OLD.commission_amount=NEW.commission_amount AND OLD.settlement_amount=NEW.settlement_amount
      AND OLD.customer_fee_amount=NEW.customer_fee_amount AND OLD.specialist_fee_amount=NEW.specialist_fee_amount
      AND OLD.platform_fee_amount=NEW.platform_fee_amount AND OLD.gateway_ref=NEW.gateway_ref
      AND OLD.gateway_url IS NOT DISTINCT FROM NEW.gateway_url AND OLD.provider IS NOT DISTINCT FROM NEW.provider
      AND OLD.idempotency_key IS NOT DISTINCT FROM NEW.idempotency_key
      AND OLD.contract_id IS NOT DISTINCT FROM NEW.contract_id
      AND OLD.fee_policy_version IS NOT DISTINCT FROM NEW.fee_policy_version AND OLD.paid_at=NEW.paid_at
      AND OLD.created_at=NEW.created_at;
  ELSIF proof->>4='refund_finish' THEN
    allowed := OLD.status::text='refund_processing' AND NEW.status::text='refunded'
      AND OLD.id=NEW.id AND OLD.request_id=NEW.request_id AND OLD.user_id=NEW.user_id
      AND OLD.amount=NEW.amount AND OLD.amount_minor=NEW.amount_minor AND OLD.currency=NEW.currency
      AND OLD.commission_amount=NEW.commission_amount AND OLD.settlement_amount=NEW.settlement_amount
      AND OLD.customer_fee_amount=NEW.customer_fee_amount AND OLD.specialist_fee_amount=NEW.specialist_fee_amount
      AND OLD.platform_fee_amount=NEW.platform_fee_amount AND OLD.gateway_ref=NEW.gateway_ref
      AND OLD.gateway_url IS NOT DISTINCT FROM NEW.gateway_url AND OLD.provider IS NOT DISTINCT FROM NEW.provider
      AND OLD.idempotency_key IS NOT DISTINCT FROM NEW.idempotency_key
      AND OLD.contract_id IS NOT DISTINCT FROM NEW.contract_id
      AND OLD.fee_policy_version IS NOT DISTINCT FROM NEW.fee_policy_version AND OLD.paid_at=NEW.paid_at
      AND OLD.created_at=NEW.created_at;
  END IF;
  IF NOT allowed THEN RAISE EXCEPTION 'invalid payment state transition' USING ERRCODE='42501'; END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_guard_payment_write() FROM PUBLIC;--> statement-breakpoint
DROP TRIGGER IF EXISTS karixo_payment_write_guard ON public.payments;--> statement-breakpoint
CREATE TRIGGER karixo_payment_write_guard BEFORE INSERT OR UPDATE OR DELETE ON public.payments
FOR EACH ROW EXECUTE FUNCTION public.karixo_rls_guard_payment_write();--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_payment_by_gateway_ref(p_gateway_ref text)
RETURNS TABLE(id text,user_id text,request_id text,provider text,currency text,gateway_ref text,status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp
AS $function$
  SELECT p.id,p.user_id,p.request_id,p.provider,p.currency,p.gateway_ref,p.status::text
    FROM public.payments p WHERE p.gateway_ref=p_gateway_ref LIMIT 1
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_payment_by_gateway_ref(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_payment_by_gateway_ref(text) TO karixo_runtime;--> statement-breakpoint
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.payment_attempts ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DO $payment_capture_dedup$
BEGIN
  IF EXISTS (SELECT 1 FROM public.transactions WHERE type='payment' AND payment_id IS NOT NULL
      GROUP BY payment_id HAVING count(*)>1) THEN
    RAISE EXCEPTION 'duplicate payment capture transactions require reconciliation before 0068';
  END IF;
END
$payment_capture_dedup$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_payment_capture_unique
  ON public.transactions(payment_id) WHERE type='payment' AND payment_id IS NOT NULL;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_payments_select ON public.payments;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_payments_insert ON public.payments;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_payments_update ON public.payments;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_transactions_select ON public.transactions;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_transactions_insert ON public.transactions;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_transactions_update ON public.transactions;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_payment_attempts_select ON public.payment_attempts;--> statement-breakpoint
CREATE POLICY karixo_payments_select ON public.payments FOR SELECT TO karixo_runtime
 USING (user_id=public.karixo_rls_user_id() OR public.karixo_rls_finance_staff());--> statement-breakpoint
CREATE POLICY karixo_payments_insert ON public.payments FOR INSERT TO karixo_runtime
 WITH CHECK (user_id=public.karixo_rls_user_id());--> statement-breakpoint
CREATE POLICY karixo_payments_update ON public.payments FOR UPDATE TO karixo_runtime
 USING (user_id=public.karixo_rls_user_id() OR public.karixo_rls_finance_staff())
 WITH CHECK (user_id=public.karixo_rls_user_id() OR public.karixo_rls_finance_staff());--> statement-breakpoint
CREATE POLICY karixo_transactions_select ON public.transactions FOR SELECT TO karixo_runtime
 USING (user_id=public.karixo_rls_user_id() OR public.karixo_rls_finance_staff());--> statement-breakpoint
CREATE POLICY karixo_transactions_insert ON public.transactions FOR INSERT TO karixo_runtime
 WITH CHECK ((user_id=public.karixo_rls_user_id() AND type='payment' AND EXISTS (
   SELECT 1 FROM public.payments p WHERE p.id=payment_id AND p.user_id=transactions.user_id
     AND p.request_id=transactions.request_id AND p.status IN ('paid','held_in_escrow')
     AND p.gateway_ref=transactions.gateway_ref AND p.amount=transactions.amount
     AND p.commission_amount=transactions.commission_amount AND p.settlement_amount=transactions.settlement_amount))
   OR (type='settlement' AND public.karixo_rls_finance_staff())
   OR (user_id=public.karixo_rls_user_id() AND type='settlement' AND status='created'
       AND method='manual_settlement' AND amount>0 AND amount=settlement_amount AND commission_amount=0
       AND EXISTS (SELECT 1 FROM public.specialist_profiles sp WHERE sp.user_id=transactions.user_id)));--> statement-breakpoint
CREATE POLICY karixo_transactions_update ON public.transactions FOR UPDATE TO karixo_runtime
 USING (public.karixo_rls_finance_staff()) WITH CHECK (public.karixo_rls_finance_staff());--> statement-breakpoint
CREATE POLICY karixo_payment_attempts_select ON public.payment_attempts FOR SELECT TO karixo_runtime
 USING (EXISTS (SELECT 1 FROM public.payments p WHERE p.id=payment_id AND
   (p.user_id=public.karixo_rls_user_id() OR public.karixo_rls_finance_staff())));--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_guard_transaction_update()
RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp
AS $function$
DECLARE table_owner text;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO table_owner FROM pg_catalog.pg_class c WHERE c.oid=TG_RELID;
  IF session_user=table_owner OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname=session_user AND r.rolsuper) THEN
    RETURN NEW;
  END IF;
  IF OLD.type <> 'settlement' OR NOT public.karixo_rls_finance_staff()
     OR NEW.id IS DISTINCT FROM OLD.id OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.request_id IS DISTINCT FROM OLD.request_id OR NEW.offer_id IS DISTINCT FROM OLD.offer_id
     OR NEW.payment_id IS DISTINCT FROM OLD.payment_id OR NEW.amount IS DISTINCT FROM OLD.amount
     OR NEW.commission_amount IS DISTINCT FROM OLD.commission_amount
     OR NEW.settlement_amount IS DISTINCT FROM OLD.settlement_amount OR NEW.type IS DISTINCT FROM OLD.type
     OR NEW.method IS DISTINCT FROM OLD.method OR NEW.gateway_token IS DISTINCT FROM OLD.gateway_token
     OR NEW.paid_at IS DISTINCT FROM OLD.paid_at OR NEW.refunded_at IS DISTINCT FROM OLD.refunded_at
     OR NEW.metadata IS DISTINCT FROM OLD.metadata THEN
    RAISE EXCEPTION 'financial transaction is immutable or update is unauthorized' USING ERRCODE='42501';
  END IF;
  IF NOT ((OLD.status::text='created' AND NEW.status::text IN ('payment_pending','cancelled'))
      OR (OLD.status::text='payment_pending' AND NEW.status::text='settled')) THEN
    RAISE EXCEPTION 'invalid settlement transaction transition' USING ERRCODE='42501';
  END IF;
  IF NEW.status::text='settled' AND (NEW.gateway_ref IS NULL OR NEW.gateway_ref='' OR NEW.settled_at IS NULL) THEN
    RAISE EXCEPTION 'settled payout requires verified reference and timestamp' USING ERRCODE='42501';
  END IF;
  IF NEW.status::text IN ('payment_pending','cancelled')
     AND (NEW.gateway_ref IS DISTINCT FROM OLD.gateway_ref OR NEW.settled_at IS DISTINCT FROM OLD.settled_at) THEN
    RAISE EXCEPTION 'payout reference is only recorded on completion' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_guard_transaction_update() FROM PUBLIC;--> statement-breakpoint
DROP TRIGGER IF EXISTS karixo_transaction_update_guard ON public.transactions;--> statement-breakpoint
CREATE TRIGGER karixo_transaction_update_guard BEFORE UPDATE ON public.transactions
FOR EACH ROW EXECUTE FUNCTION public.karixo_rls_guard_transaction_update();--> statement-breakpoint
REVOKE ALL ON TABLE public.payments,public.transactions,public.payment_attempts FROM karixo_runtime;--> statement-breakpoint
GRANT SELECT ON TABLE public.payments,public.transactions,public.payment_attempts TO karixo_runtime;--> statement-breakpoint
GRANT INSERT ON TABLE public.payments TO karixo_runtime;--> statement-breakpoint
GRANT UPDATE(status,gateway_ref,gateway_url,provider,paid_at,updated_at) ON public.payments TO karixo_runtime;--> statement-breakpoint
GRANT INSERT ON TABLE public.transactions TO karixo_runtime;--> statement-breakpoint
GRANT UPDATE(status,gateway_ref,settled_at,description,updated_at) ON public.transactions TO karixo_runtime;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_payment_by_gateway_ref(text) TO karixo_runtime;--> statement-breakpoint
DO $worker$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_worker') THEN
    EXECUTE 'DROP POLICY IF EXISTS karixo_worker_payments_minimal_select ON public.payments';
    -- Dedicated noninteractive job group; its ACL exposes only payment id and
    -- request_id for the expiry guard. No payment amounts, owners, refs or state.
    EXECUTE 'CREATE POLICY karixo_worker_payments_minimal_select ON public.payments FOR SELECT TO karixo_worker USING (true)';
  END IF;
END
$worker$;--> statement-breakpoint
DO $backend$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    GRANT EXECUTE ON FUNCTION public.karixo_rls_finance_staff() TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_authorize_payment_mutation(text,text,bigint,uuid,text) TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_payment_by_gateway_ref(text) TO karixo_backend_api;
    REVOKE ALL ON TABLE public.payments,public.transactions,public.payment_attempts FROM karixo_backend_api;
    GRANT SELECT ON TABLE public.payments,public.transactions,public.payment_attempts TO karixo_backend_api;
    GRANT INSERT ON TABLE public.payments,public.transactions TO karixo_backend_api;
    GRANT UPDATE(status,gateway_ref,gateway_url,provider,paid_at,updated_at) ON public.payments TO karixo_backend_api;
    GRANT UPDATE(status,gateway_ref,settled_at,description,updated_at) ON public.transactions TO karixo_backend_api;
    EXECUTE 'CREATE POLICY karixo_payments_select_backend ON public.payments FOR SELECT TO karixo_backend_api USING (user_id=public.karixo_rls_user_id() OR public.karixo_rls_finance_staff())';
    EXECUTE 'CREATE POLICY karixo_payments_insert_backend ON public.payments FOR INSERT TO karixo_backend_api WITH CHECK (user_id=public.karixo_rls_user_id())';
    EXECUTE 'CREATE POLICY karixo_payments_update_backend ON public.payments FOR UPDATE TO karixo_backend_api USING (user_id=public.karixo_rls_user_id() OR public.karixo_rls_finance_staff()) WITH CHECK (user_id=public.karixo_rls_user_id() OR public.karixo_rls_finance_staff())';
    EXECUTE 'CREATE POLICY karixo_transactions_select_backend ON public.transactions FOR SELECT TO karixo_backend_api USING (user_id=public.karixo_rls_user_id() OR public.karixo_rls_finance_staff())';
    EXECUTE 'CREATE POLICY karixo_transactions_insert_backend ON public.transactions FOR INSERT TO karixo_backend_api WITH CHECK ((user_id=public.karixo_rls_user_id() AND type=''payment'' AND EXISTS (SELECT 1 FROM public.payments p WHERE p.id=payment_id AND p.user_id=transactions.user_id AND p.request_id=transactions.request_id AND p.status IN (''paid'',''held_in_escrow'') AND p.gateway_ref=transactions.gateway_ref AND p.amount=transactions.amount AND p.commission_amount=transactions.commission_amount AND p.settlement_amount=transactions.settlement_amount)) OR (type=''settlement'' AND public.karixo_rls_finance_staff()) OR (user_id=public.karixo_rls_user_id() AND type=''settlement'' AND status=''created'' AND method=''manual_settlement'' AND amount>0 AND amount=settlement_amount AND commission_amount=0 AND EXISTS (SELECT 1 FROM public.specialist_profiles sp WHERE sp.user_id=transactions.user_id)))';
    EXECUTE 'CREATE POLICY karixo_transactions_update_backend ON public.transactions FOR UPDATE TO karixo_backend_api USING (public.karixo_rls_finance_staff()) WITH CHECK (public.karixo_rls_finance_staff())';
    EXECUTE 'CREATE POLICY karixo_payment_attempts_select_backend ON public.payment_attempts FOR SELECT TO karixo_backend_api USING (EXISTS (SELECT 1 FROM public.payments p WHERE p.id=payment_id AND (p.user_id=public.karixo_rls_user_id() OR public.karixo_rls_finance_staff())))';
  END IF;
END
$backend$;
