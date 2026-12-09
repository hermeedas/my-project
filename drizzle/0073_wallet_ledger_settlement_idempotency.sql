-- A settled escrow may only move a given payable into the available wallet once.
--> statement-breakpoint
DO $preflight$
BEGIN
  IF EXISTS (
    SELECT transaction_id
      FROM public.ledger_entries
     WHERE entry_type='settlement_completed'
     GROUP BY transaction_id
    HAVING count(*)<>2
       OR count(DISTINCT account)<>2
       OR count(*) FILTER (WHERE account='specialist_payable_pending' AND direction='debit')<>1
       OR count(*) FILTER (WHERE account='specialist_payable_settled' AND direction='credit')<>1
  ) THEN
    RAISE EXCEPTION 'incomplete or duplicate escrow payable transfers require reconciliation before 0073';
  END IF;
  IF EXISTS (
    SELECT transaction_id,account
      FROM public.ledger_entries
     WHERE entry_type='settlement_completed'
     GROUP BY transaction_id,account
    HAVING count(*)>1
  ) THEN
    RAISE EXCEPTION 'duplicate escrow payable transfer legs require reconciliation before 0073';
  END IF;
END
$preflight$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS idx_ledger_settlement_transfer_unique
  ON public.ledger_entries(transaction_id,account)
  WHERE entry_type='settlement_completed';--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_ledger_release_escrow(p_escrow_id uuid,p_transaction_id uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
DECLARE e public.escrows%ROWTYPE; t public.transactions%ROWTYPE; specialist_user text;
  capture_payment text; transfer_lines integer; pending_debit integer; settled_credit integer; n integer;
BEGIN
  IF NOT public.karixo_rls_finance_staff() THEN RAISE EXCEPTION 'finance staff required' USING ERRCODE='42501'; END IF;
  SELECT * INTO e FROM public.escrows WHERE id=p_escrow_id FOR SHARE;
  SELECT * INTO t FROM public.transactions WHERE id=p_transaction_id FOR SHARE;
  SELECT sp.user_id INTO specialist_user FROM public.specialist_profiles sp WHERE sp.id=e.specialist_id;
  SELECT payment_id INTO capture_payment FROM public.transactions WHERE id=e.transaction_id;
  IF e.id IS NULL OR e.status::text<>'settled' OR e.released_at IS NULL OR t.id IS NULL
     OR t.type<>'settlement' OR t.method::text<>'manual_settlement' OR t.status::text<>'settled'
     OR t.request_id IS DISTINCT FROM e.request_id OR t.user_id IS DISTINCT FROM specialist_user
     OR capture_payment IS NULL OR t.payment_id IS DISTINCT FROM capture_payment
     OR t.amount<>e.settlement_amount OR t.settlement_amount<>e.settlement_amount
     OR t.commission_amount<>e.commission_amount OR t.settled_at IS NULL THEN
    RAISE EXCEPTION 'escrow release does not match settled transaction evidence' USING ERRCODE='42501';
  END IF;
  SELECT p.id INTO capture_payment FROM public.payments p
    JOIN public.client_profiles cp ON cp.user_id=p.user_id AND cp.id=e.client_id
    JOIN public.transactions capture ON capture.id=e.transaction_id AND capture.payment_id=p.id
    WHERE p.request_id=e.request_id AND p.status IN ('paid','held_in_escrow','service_completed','release_requested')
      AND p.settlement_amount=e.settlement_amount ORDER BY p.paid_at DESC LIMIT 1;
  IF capture_payment IS NULL OR NOT public.karixo_ledger_lock_internal(specialist_user,false) THEN RETURN false; END IF;

  -- Retries after a completed release are a no-op. A partial pair is not
  -- recoverable by replay: refuse it and require reconciliation.
  SELECT count(*),
         count(*) FILTER (WHERE account='specialist_payable_pending' AND direction='debit'),
         count(*) FILTER (WHERE account='specialist_payable_settled' AND direction='credit')
    INTO transfer_lines,pending_debit,settled_credit
    FROM public.ledger_entries
   WHERE transaction_id=t.id AND entry_type='settlement_completed';
  IF transfer_lines>0 THEN
    IF transfer_lines=2 AND pending_debit=1 AND settled_credit=1 THEN RETURN false; END IF;
    RAISE EXCEPTION 'partial escrow payable transfer requires reconciliation' USING ERRCODE='23514';
  END IF;

  SELECT count(*) INTO n FROM public.ledger_entries l WHERE l.payment_id=capture_payment
    AND l.actor_id=specialist_user AND l.account='specialist_payable_pending'
    AND l.entry_type='specialist_payable' AND l.direction='credit' AND l.status='posted'
    AND l.amount_minor=round(e.settlement_amount)::integer;
  IF n<>1 THEN RETURN false; END IF;
  IF (SELECT coalesce(sum(CASE WHEN direction='credit' THEN amount_minor ELSE -amount_minor END),0)
      FROM public.ledger_entries WHERE actor_id=specialist_user AND status='posted'
        AND account='specialist_payable_pending') < round(e.settlement_amount)::integer THEN RETURN false; END IF;
  PERFORM public.karixo_ledger_append_internal(t.id,NULL,t.request_id,t.payment_id,NULL,NULL,specialist_user,
    'settlement_completed',round(e.settlement_amount)::integer,'debit','specialist_payable_pending',NULL);
  PERFORM public.karixo_ledger_append_internal(t.id,NULL,t.request_id,t.payment_id,NULL,NULL,specialist_user,
    'settlement_completed',round(e.settlement_amount)::integer,'credit','specialist_payable_settled',NULL);
  PERFORM public.karixo_ledger_refresh_cache_internal(specialist_user);
  RETURN true;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_ledger_release_escrow(uuid,uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_ledger_release_escrow(uuid,uuid) TO karixo_runtime;--> statement-breakpoint
DO $backend$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    GRANT EXECUTE ON FUNCTION public.karixo_ledger_release_escrow(uuid,uuid) TO karixo_backend_api;
  END IF;
END
$backend$;
