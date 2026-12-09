-- Constrain every Runtime transaction insert to an actual verified capture,
-- completed escrow release, or an initial specialist withdrawal reservation.
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_guard_transaction_insert()
RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
DECLARE owner_name text; actor text;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO owner_name
    FROM pg_catalog.pg_class c WHERE c.oid=TG_RELID;
  -- Explicit migration/break-glass boundary; enrolled runtime logins must
  -- never own this table or be superusers (checked by deployment preflight).
  IF session_user=owner_name OR EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname=session_user AND r.rolsuper) THEN
    RETURN NEW;
  END IF;
  actor:=public.karixo_rls_user_id();
  IF NEW.amount<=0 OR NEW.commission_amount<0 OR NEW.settlement_amount<0
     OR NEW.refunded_at IS NOT NULL OR NEW.gateway_token IS NOT NULL THEN
    RAISE EXCEPTION 'invalid transaction financial values' USING ERRCODE='42501';
  END IF;
  IF NEW.type='payment' THEN
    IF actor IS NULL OR NEW.user_id IS DISTINCT FROM actor OR NEW.status::text<>'paid'
       OR NEW.method::text<>'online_gateway' OR NEW.gateway_ref IS NULL OR NEW.gateway_ref=''
       OR NEW.paid_at IS NULL OR NEW.settled_at IS NOT NULL
       OR NOT EXISTS (SELECT 1 FROM public.payments p
         WHERE p.id=NEW.payment_id AND p.user_id=actor AND p.request_id=NEW.request_id
           AND p.status::text IN ('paid','held_in_escrow') AND p.gateway_ref=NEW.gateway_ref
           AND p.amount=NEW.amount AND p.commission_amount=NEW.commission_amount
           AND p.settlement_amount=NEW.settlement_amount AND p.paid_at IS NOT NULL) THEN
      RAISE EXCEPTION 'payment transaction must match a verified capture' USING ERRCODE='42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.type='settlement' AND NEW.method::text='manual_settlement'
     AND NEW.request_id IS NOT NULL THEN
    IF NOT public.karixo_rls_finance_staff() OR NEW.status::text<>'settled'
       OR NEW.gateway_ref IS NOT NULL OR NEW.paid_at IS NOT NULL OR NEW.settled_at IS NULL
       OR NOT EXISTS (SELECT 1 FROM public.escrows e
          JOIN public.specialist_profiles sp ON sp.id=e.specialist_id
         WHERE e.request_id=NEW.request_id AND e.status::text='settled' AND e.released_at IS NOT NULL
           AND sp.user_id=NEW.user_id AND NEW.amount=e.settlement_amount
           AND NEW.settlement_amount=e.settlement_amount AND NEW.commission_amount=e.commission_amount) THEN
      RAISE EXCEPTION 'settlement transaction must match a completed escrow release' USING ERRCODE='42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.type='settlement' AND NEW.method::text='manual_settlement'
     AND NEW.request_id IS NULL THEN
    IF actor IS NULL OR NEW.user_id IS DISTINCT FROM actor OR NEW.status::text<>'created'
       OR NEW.payment_id IS NOT NULL OR NEW.offer_id IS NOT NULL OR NEW.gateway_ref IS NOT NULL
       OR NEW.paid_at IS NOT NULL OR NEW.settled_at IS NOT NULL
       OR NEW.amount IS DISTINCT FROM NEW.settlement_amount OR NEW.commission_amount<>0
       OR NOT EXISTS (SELECT 1 FROM public.users u JOIN public.specialist_profiles sp ON sp.user_id=u.id
         WHERE u.id=actor AND u.role::text='specialist' AND u.is_active
           AND u.deleted_at IS NULL AND u.suspended_at IS NULL) THEN
      RAISE EXCEPTION 'invalid specialist withdrawal reservation transaction' USING ERRCODE='42501';
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'unsupported financial transaction insert' USING ERRCODE='42501';
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_guard_transaction_insert() FROM PUBLIC;--> statement-breakpoint
DROP TRIGGER IF EXISTS karixo_transaction_insert_guard ON public.transactions;--> statement-breakpoint
CREATE TRIGGER karixo_transaction_insert_guard BEFORE INSERT ON public.transactions
FOR EACH ROW EXECUTE FUNCTION public.karixo_rls_guard_transaction_insert();--> statement-breakpoint
DO $escrow_release_dedup$
BEGIN
  IF EXISTS (SELECT 1 FROM public.transactions WHERE type='settlement'
      AND method::text='manual_settlement' AND request_id IS NOT NULL
      GROUP BY request_id HAVING count(*)>1) THEN
    RAISE EXCEPTION 'duplicate escrow release transactions require reconciliation before 0070';
  END IF;
END
$escrow_release_dedup$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_escrow_release_unique
  ON public.transactions(request_id)
  WHERE type='settlement' AND method='manual_settlement' AND request_id IS NOT NULL;--> statement-breakpoint
DO $payment_reservation_dedup$
BEGIN
  IF EXISTS (SELECT 1 FROM public.payments WHERE status::text IN ('payment_pending','created')
      GROUP BY request_id HAVING count(*)>1) THEN
    RAISE EXCEPTION 'duplicate open payment reservations require reconciliation before 0070';
  END IF;
END
$payment_reservation_dedup$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_one_open_per_request
  ON public.payments(request_id) WHERE status IN ('payment_pending','created');--> statement-breakpoint
DROP POLICY IF EXISTS karixo_transactions_insert ON public.transactions;--> statement-breakpoint
CREATE POLICY karixo_transactions_insert ON public.transactions FOR INSERT TO karixo_runtime
 WITH CHECK (
   (user_id=public.karixo_rls_user_id() AND type='payment'
    AND EXISTS (SELECT 1 FROM public.payments p WHERE p.id=payment_id AND p.user_id=transactions.user_id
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
          AND u.role::text='specialist' AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL))
 );--> statement-breakpoint
DO $backend$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    EXECUTE 'DROP POLICY IF EXISTS karixo_transactions_insert_backend ON public.transactions';
    EXECUTE 'CREATE POLICY karixo_transactions_insert_backend ON public.transactions FOR INSERT TO karixo_backend_api WITH CHECK ((user_id=public.karixo_rls_user_id() AND type=''payment'' AND EXISTS (SELECT 1 FROM public.payments p WHERE p.id=payment_id AND p.user_id=transactions.user_id AND p.request_id=transactions.request_id AND p.status IN (''paid'',''held_in_escrow'') AND p.gateway_ref=transactions.gateway_ref AND p.amount=transactions.amount AND p.commission_amount=transactions.commission_amount AND p.settlement_amount=transactions.settlement_amount)) OR (type=''settlement'' AND method=''manual_settlement'' AND request_id IS NOT NULL AND public.karixo_rls_finance_staff() AND status=''settled'' AND EXISTS (SELECT 1 FROM public.escrows e JOIN public.specialist_profiles sp ON sp.id=e.specialist_id WHERE e.request_id=transactions.request_id AND e.status=''settled'' AND e.released_at IS NOT NULL AND sp.user_id=transactions.user_id AND transactions.amount=e.settlement_amount AND transactions.settlement_amount=e.settlement_amount AND transactions.commission_amount=e.commission_amount)) OR (user_id=public.karixo_rls_user_id() AND type=''settlement'' AND request_id IS NULL AND method=''manual_settlement'' AND status=''created'' AND payment_id IS NULL AND offer_id IS NULL AND gateway_ref IS NULL AND paid_at IS NULL AND settled_at IS NULL AND amount>0 AND amount=settlement_amount AND commission_amount=0 AND EXISTS (SELECT 1 FROM public.users u JOIN public.specialist_profiles sp ON sp.user_id=u.id WHERE u.id=transactions.user_id AND u.id=public.karixo_rls_user_id() AND u.role::text=''specialist'' AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL)))';
  END IF;
END
$backend$;
