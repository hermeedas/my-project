-- Route all runtime ledger/cache writes through evidence-bound operations.
--> statement-breakpoint
DO $preflight$
BEGIN
  IF EXISTS (SELECT 1 FROM public.ledger_entries WHERE currency<>'TOMAN' OR amount_minor<=0 OR amount<>amount_minor) THEN
    RAISE EXCEPTION 'legacy ledger amount/currency anomalies require reconciliation before 0072';
  END IF;
  IF EXISTS (SELECT 1 FROM public.ledger_entries WHERE entry_type NOT IN
      ('payment_succeeded','platform_fee','specialist_payable','settlement_completed','refund_completed',
       'payout_requested','payout_reversed','opening_balance','adjustment','reversal','dispute_hold')) THEN
    RAISE EXCEPTION 'unknown ledger entry types require reconciliation before 0072';
  END IF;
  IF EXISTS (SELECT 1 FROM public.ledger_entries WHERE account NOT IN
      ('customer_payment','specialist_payable_pending','specialist_payable_settled','platform_revenue',
       'refund_clearing','payout_clearing','adjustment','opening_balance')) THEN
    RAISE EXCEPTION 'unknown ledger accounts require reconciliation before 0072';
  END IF;
  IF EXISTS (SELECT 1 FROM public.ledger_entries WHERE payment_id IS NOT NULL
      AND entry_type IN ('payment_succeeded','platform_fee','specialist_payable')
      GROUP BY payment_id,account,entry_type HAVING count(*)>1) THEN
    RAISE EXCEPTION 'duplicate payment ledger entries require reconciliation before 0072';
  END IF;
  IF EXISTS (SELECT 1 FROM public.ledger_entries WHERE refund_id IS NOT NULL
      AND entry_type='refund_completed' GROUP BY refund_id,account HAVING count(*)>1) THEN
    RAISE EXCEPTION 'duplicate refund ledger entries require reconciliation before 0072';
  END IF;
  IF EXISTS (SELECT 1 FROM public.ledger_entries WHERE settlement_id IS NOT NULL
      AND entry_type IN ('payout_requested','payout_reversed') GROUP BY settlement_id,entry_type HAVING count(*)>1) THEN
    RAISE EXCEPTION 'duplicate payout ledger entries require reconciliation before 0072';
  END IF;
END
$preflight$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS idx_ledger_payment_operation_unique
  ON public.ledger_entries(payment_id,account,entry_type)
  WHERE payment_id IS NOT NULL AND entry_type IN ('payment_succeeded','platform_fee','specialist_payable');--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS idx_ledger_refund_operation_unique
  ON public.ledger_entries(refund_id,account,entry_type)
  WHERE refund_id IS NOT NULL AND entry_type='refund_completed';--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS idx_ledger_settlement_operation_unique
  ON public.ledger_entries(settlement_id,account,entry_type)
  WHERE settlement_id IS NOT NULL AND entry_type IN ('payout_requested','payout_reversed');--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_ledger_lock_internal(p_user_id text,p_create boolean)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
BEGIN
  IF p_user_id IS NULL OR p_user_id='' THEN RETURN false; END IF;
  IF p_create THEN
    INSERT INTO public.wallets(id,user_id,currency) VALUES ('wal_'||p_user_id,p_user_id,'TOMAN')
      ON CONFLICT(user_id) DO NOTHING;
  END IF;
  PERFORM 1 FROM public.wallets WHERE user_id=p_user_id FOR UPDATE;
  RETURN FOUND;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_ledger_refresh_cache_internal(p_user_id text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
DECLARE settled numeric; pending numeric; invalid boolean;
BEGIN
  SELECT coalesce(sum(CASE WHEN direction='credit' THEN amount_minor::numeric ELSE -amount_minor::numeric END)
         FILTER (WHERE account='specialist_payable_settled'),0),
         coalesce(sum(CASE WHEN direction='credit' THEN amount_minor::numeric ELSE -amount_minor::numeric END)
         FILTER (WHERE account='specialist_payable_pending'),0),
         coalesce(bool_or(currency<>'TOMAN' OR amount_minor<=0 OR amount<>amount_minor),false)
    INTO settled,pending,invalid
    FROM public.ledger_entries WHERE actor_id=p_user_id AND status='posted'
      AND account IN ('specialist_payable_settled','specialist_payable_pending');
  IF invalid OR settled<0 OR pending<0 THEN
    RAISE EXCEPTION 'payable ledger cannot produce a valid nonnegative cache' USING ERRCODE='23514';
  END IF;
  UPDATE public.wallets SET available_balance=settled,locked_balance=pending,currency='TOMAN',updated_at=clock_timestamp()
    WHERE user_id=p_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'payable cache row missing' USING ERRCODE='23514'; END IF;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_ledger_append_internal(
  p_transaction_id uuid,p_contract_id text,p_request_id text,p_payment_id text,p_refund_id uuid,p_settlement_id uuid,
  p_actor_id text,p_entry_type text,p_amount_minor integer,p_direction public.ledger_direction,p_account text,p_provider_reference text
)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
DECLARE entry_id uuid;
BEGIN
  IF p_transaction_id IS NULL OR p_actor_id IS NULL OR p_amount_minor IS NULL OR p_amount_minor<=0
     OR p_entry_type NOT IN ('payment_succeeded','platform_fee','specialist_payable','settlement_completed',
       'refund_completed','payout_requested','payout_reversed') THEN
    RAISE EXCEPTION 'invalid ledger operation' USING ERRCODE='23514';
  END IF;
  INSERT INTO public.ledger_entries(transaction_id,contract_id,request_id,payment_id,refund_id,settlement_id,actor_id,
      entry_type,amount,amount_minor,currency,direction,account,provider_reference,status,metadata)
    VALUES(p_transaction_id,p_contract_id,p_request_id,p_payment_id,p_refund_id,p_settlement_id,p_actor_id,
      p_entry_type,p_amount_minor,p_amount_minor,'TOMAN',p_direction,p_account,p_provider_reference,'posted','{}'::jsonb)
    RETURNING id INTO entry_id;
  RETURN entry_id;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_ledger_guard_insert()
RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
DECLARE owner_name text;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO owner_name FROM pg_catalog.pg_class c WHERE c.oid=TG_RELID;
  IF session_user=owner_name OR EXISTS(SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname=session_user AND r.rolsuper) THEN
    RETURN NEW;
  END IF;
  IF NEW.status<>'posted' OR NEW.currency<>'TOMAN' OR NEW.amount_minor<=0 OR NEW.amount<>NEW.amount_minor
     OR NEW.metadata IS DISTINCT FROM '{}'::jsonb OR NEW.reference IS NOT NULL THEN
    RAISE EXCEPTION 'runtime ledger rows must be posted exact-TOMAN events' USING ERRCODE='42501';
  END IF;
  IF NOT ((NEW.entry_type='payment_succeeded' AND NEW.account='customer_payment' AND NEW.direction='credit'
       AND NEW.payment_id IS NOT NULL AND NEW.request_id IS NOT NULL AND NEW.refund_id IS NULL AND NEW.settlement_id IS NULL)
    OR (NEW.entry_type='platform_fee' AND NEW.account='platform_revenue' AND NEW.direction='credit'
       AND NEW.payment_id IS NOT NULL AND NEW.request_id IS NOT NULL AND NEW.refund_id IS NULL AND NEW.settlement_id IS NULL)
    OR (NEW.entry_type='specialist_payable' AND NEW.account='specialist_payable_pending' AND NEW.direction='credit'
       AND NEW.payment_id IS NOT NULL AND NEW.request_id IS NOT NULL AND NEW.refund_id IS NULL AND NEW.settlement_id IS NULL)
    OR (NEW.entry_type='settlement_completed' AND NEW.account IN ('specialist_payable_pending','specialist_payable_settled')
       AND NEW.request_id IS NOT NULL AND NEW.payment_id IS NOT NULL AND NEW.refund_id IS NULL AND NEW.settlement_id IS NULL)
    OR (NEW.entry_type='refund_completed' AND NEW.account IN ('specialist_payable_pending','platform_revenue')
       AND NEW.request_id IS NOT NULL AND NEW.payment_id IS NOT NULL AND NEW.refund_id IS NOT NULL AND NEW.settlement_id IS NULL)
    OR (NEW.entry_type='payout_requested' AND NEW.account='specialist_payable_settled' AND NEW.direction='debit'
       AND NEW.settlement_id IS NOT NULL AND NEW.request_id IS NULL AND NEW.payment_id IS NULL AND NEW.refund_id IS NULL)
    OR (NEW.entry_type='payout_reversed' AND NEW.account='specialist_payable_settled' AND NEW.direction='credit'
       AND NEW.settlement_id IS NOT NULL AND NEW.request_id IS NULL AND NEW.payment_id IS NULL AND NEW.refund_id IS NULL)) THEN
    RAISE EXCEPTION 'ledger account/type/direction binding is invalid' USING ERRCODE='42501';
  END IF;
  IF NEW.entry_type IN ('payment_succeeded','platform_fee','specialist_payable') AND NOT EXISTS (
    SELECT 1 FROM public.payments p JOIN public.transactions t ON t.id=NEW.transaction_id
      JOIN public.requests r ON r.id=p.request_id JOIN public.specialist_profiles sp ON sp.id=r.selected_specialist_id
    WHERE p.id=NEW.payment_id AND p.request_id=NEW.request_id AND t.payment_id=p.id AND t.request_id=p.request_id
      AND t.type='payment' AND t.status='paid' AND p.status IN ('paid','held_in_escrow')
      AND t.user_id=p.user_id AND t.amount=p.amount AND t.commission_amount=p.commission_amount
      AND t.settlement_amount=p.settlement_amount AND t.gateway_ref=p.gateway_ref
      AND NEW.actor_id=CASE WHEN NEW.entry_type='specialist_payable' THEN sp.user_id ELSE p.user_id END
      AND NEW.provider_reference IS NOT DISTINCT FROM CASE WHEN NEW.entry_type='specialist_payable' THEN NULL ELSE p.gateway_ref END
      AND NEW.amount_minor=CASE NEW.entry_type WHEN 'payment_succeeded' THEN round((p.amount+coalesce(p.customer_fee_amount,0)))::integer
        WHEN 'platform_fee' THEN round(coalesce(p.platform_fee_amount,p.commission_amount))::integer
        ELSE round(p.settlement_amount)::integer END) THEN
    RAISE EXCEPTION 'payment ledger row is not backed by a verified capture' USING ERRCODE='42501';
  END IF;
  IF NEW.entry_type='settlement_completed' AND NOT EXISTS (
    SELECT 1 FROM public.escrows e JOIN public.transactions t ON t.id=NEW.transaction_id
      JOIN public.specialist_profiles sp ON sp.id=e.specialist_id
    WHERE e.request_id=NEW.request_id AND e.status='settled' AND e.released_at IS NOT NULL
      AND t.request_id=e.request_id AND t.user_id=sp.user_id AND t.type='settlement' AND t.status='settled'
      AND t.method='manual_settlement' AND t.amount=e.settlement_amount AND t.settlement_amount=e.settlement_amount
      AND NEW.payment_id IS NOT DISTINCT FROM t.payment_id AND NEW.actor_id=sp.user_id
      AND NEW.amount_minor=round(e.settlement_amount)::integer
      AND ((NEW.account='specialist_payable_pending' AND NEW.direction='debit')
        OR (NEW.account='specialist_payable_settled' AND NEW.direction='credit'))) THEN
    RAISE EXCEPTION 'settlement ledger row is not backed by a completed escrow release' USING ERRCODE='42501';
  END IF;
  IF NEW.entry_type='refund_completed' AND NOT EXISTS (
    SELECT 1 FROM public.refunds f JOIN public.payments p ON p.id=f.payment_id
      JOIN public.escrows e ON e.request_id=f.request_id JOIN public.specialist_profiles sp ON sp.id=e.specialist_id
      JOIN public.transactions t ON t.payment_id=p.id AND t.type='payment' AND t.status='paid'
    WHERE f.id=NEW.refund_id AND f.request_id=NEW.request_id AND f.payment_id=NEW.payment_id
      AND f.status IN ('processing','completed') AND p.status IN ('refund_processing','refunded')
      AND e.status IN ('refund_processing','refunded') AND NEW.transaction_id=t.id
      AND ((NEW.account='specialist_payable_pending' AND NEW.actor_id=sp.user_id AND NEW.direction='debit'
          AND NEW.amount_minor=round(p.settlement_amount)::integer)
        OR (NEW.account='platform_revenue' AND NEW.actor_id=f.customer_id AND NEW.direction='debit'
          AND NEW.amount_minor=round(coalesce(p.platform_fee_amount,p.commission_amount))::integer))) THEN
    RAISE EXCEPTION 'refund ledger row is not backed by a captured refund' USING ERRCODE='42501';
  END IF;
  IF NEW.entry_type IN ('payout_requested','payout_reversed') AND NOT EXISTS (
    SELECT 1 FROM public.settlements s JOIN public.transactions t ON t.id=s.transaction_id
      JOIN public.specialist_profiles sp ON sp.id=s.specialist_id
    WHERE s.id=NEW.settlement_id AND s.transaction_id=NEW.transaction_id AND sp.user_id=NEW.actor_id
      AND t.user_id=sp.user_id AND t.type='settlement' AND t.method='manual_settlement'
      AND t.amount=s.amount AND t.settlement_amount=s.amount AND round(s.amount)::integer=NEW.amount_minor
      AND ((NEW.entry_type='payout_requested' AND s.status IN ('pending','processing','completed')
          AND t.status IN ('created','payment_pending','settled'))
        OR (NEW.entry_type='payout_reversed' AND s.status='failed' AND t.status='cancelled'))) THEN
    RAISE EXCEPTION 'payout ledger row is not backed by the withdrawal lifecycle' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_ledger_guard_mutation()
RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_class c WHERE c.oid=TG_RELID
      AND session_user=pg_catalog.pg_get_userbyid(c.relowner))
     OR EXISTS(SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname=session_user AND r.rolsuper) THEN
    IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'ledger history is append-only; post an audited compensating entry' USING ERRCODE='42501';
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_ledger_guard_insert() FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_ledger_guard_mutation() FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_ledger_lock_internal(text,boolean) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_ledger_refresh_cache_internal(text) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_ledger_append_internal(uuid,text,text,text,uuid,uuid,text,text,integer,public.ledger_direction,text,text) FROM PUBLIC;--> statement-breakpoint
DROP TRIGGER IF EXISTS karixo_ledger_insert_guard ON public.ledger_entries;--> statement-breakpoint
CREATE TRIGGER karixo_ledger_insert_guard BEFORE INSERT ON public.ledger_entries
FOR EACH ROW EXECUTE FUNCTION public.karixo_ledger_guard_insert();--> statement-breakpoint
DROP TRIGGER IF EXISTS karixo_ledger_immutable ON public.ledger_entries;--> statement-breakpoint
CREATE TRIGGER karixo_ledger_immutable BEFORE UPDATE OR DELETE ON public.ledger_entries
FOR EACH ROW EXECUTE FUNCTION public.karixo_ledger_guard_mutation();--> statement-breakpoint
ALTER TABLE public.ledger_entries ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.wallets ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_ledger_read ON public.ledger_entries;--> statement-breakpoint
CREATE POLICY karixo_ledger_read ON public.ledger_entries FOR SELECT TO karixo_runtime
  USING (actor_id=public.karixo_rls_user_id() OR public.karixo_rls_finance_staff());--> statement-breakpoint
DROP POLICY IF EXISTS karixo_wallet_read ON public.wallets;--> statement-breakpoint
CREATE POLICY karixo_wallet_read ON public.wallets FOR SELECT TO karixo_runtime
  USING (user_id=public.karixo_rls_user_id() OR public.karixo_rls_finance_staff());--> statement-breakpoint
REVOKE ALL ON public.ledger_entries,public.wallets FROM PUBLIC,karixo_runtime,authenticated;--> statement-breakpoint
DO $anon_revoke$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='anon') THEN
    REVOKE ALL ON public.ledger_entries,public.wallets FROM anon;
  END IF;
END
$anon_revoke$;--> statement-breakpoint
GRANT SELECT ON public.ledger_entries,public.wallets TO karixo_runtime;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_lock_payable_account(p_user_id text,p_create boolean DEFAULT false)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
BEGIN
  IF p_user_id IS NULL OR p_user_id='' OR NOT (p_user_id=public.karixo_rls_user_id() OR public.karixo_rls_finance_staff()) THEN
    RAISE EXCEPTION 'payable account access denied' USING ERRCODE='42501';
  END IF;
  RETURN public.karixo_ledger_lock_internal(p_user_id,p_create);
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_lock_payable_account(text,boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_lock_payable_account(text,boolean) TO karixo_runtime;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_ledger_capture_payment(p_payment_id text,p_transaction_id uuid)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
DECLARE p public.payments%ROWTYPE; t public.transactions%ROWTYPE; specialist_user text; request_id text;
  payable_minor integer; customer_minor integer; fee_minor integer;
BEGIN
  SELECT * INTO p FROM public.payments WHERE id=p_payment_id FOR SHARE;
  IF NOT FOUND OR p.user_id IS DISTINCT FROM public.karixo_rls_user_id() THEN
    RAISE EXCEPTION 'payment capture actor mismatch' USING ERRCODE='42501';
  END IF;
  SELECT * INTO t FROM public.transactions WHERE id=p_transaction_id AND payment_id=p.id FOR SHARE;
  IF NOT FOUND OR p.status::text<>'paid' OR p.paid_at IS NULL OR p.gateway_ref IS NULL OR btrim(p.gateway_ref)=''
     OR p.currency<>'TOMAN' OR t.status::text<>'paid' OR t.type<>'payment' OR t.method::text<>'online_gateway'
     OR t.user_id<>p.user_id OR t.request_id IS DISTINCT FROM p.request_id OR t.amount<>p.amount
     OR t.commission_amount<>p.commission_amount OR t.settlement_amount<>p.settlement_amount
     OR t.gateway_ref IS DISTINCT FROM p.gateway_ref OR t.paid_at IS DISTINCT FROM p.paid_at
     OR t.payment_id IS DISTINCT FROM p.id THEN
    RAISE EXCEPTION 'payment ledger capture lacks verified source records' USING ERRCODE='42501';
  END IF;
  SELECT r.selected_specialist_id,sp.user_id INTO request_id,specialist_user
    FROM public.requests r JOIN public.specialist_profiles sp ON sp.id=r.selected_specialist_id
    WHERE r.id=p.request_id AND r.user_id=p.user_id;
  IF specialist_user IS NULL THEN RAISE EXCEPTION 'capture specialist binding missing' USING ERRCODE='23514'; END IF;
  customer_minor:=round(p.amount+coalesce(p.customer_fee_amount,0))::integer;
  fee_minor:=round(coalesce(p.platform_fee_amount,p.commission_amount))::integer;
  payable_minor:=round(p.settlement_amount)::integer;
  IF customer_minor<=0 OR fee_minor<0 OR payable_minor<=0 OR p.amount<>round(p.amount)
     OR p.settlement_amount<>round(p.settlement_amount) OR p.commission_amount<>round(p.commission_amount)
     OR p.customer_fee_amount<>round(p.customer_fee_amount) OR p.platform_fee_amount<>round(p.platform_fee_amount)
     OR payable_minor+fee_minor<>customer_minor THEN
    RAISE EXCEPTION 'payment capture amounts do not reconcile' USING ERRCODE='23514';
  END IF;
  IF NOT public.karixo_ledger_lock_internal(specialist_user,true) THEN
    RAISE EXCEPTION 'specialist payable lock unavailable' USING ERRCODE='23514';
  END IF;
  PERFORM public.karixo_ledger_append_internal(t.id,p.contract_id,p.request_id,p.id,NULL,NULL,p.user_id,
    'payment_succeeded',customer_minor,'credit','customer_payment',p.gateway_ref);
  IF fee_minor>0 THEN
    PERFORM public.karixo_ledger_append_internal(t.id,p.contract_id,p.request_id,p.id,NULL,NULL,p.user_id,
      'platform_fee',fee_minor,'credit','platform_revenue',p.gateway_ref);
  END IF;
  PERFORM public.karixo_ledger_append_internal(t.id,p.contract_id,p.request_id,p.id,NULL,NULL,specialist_user,
    'specialist_payable',payable_minor,'credit','specialist_payable_pending',NULL);
  PERFORM public.karixo_ledger_refresh_cache_internal(specialist_user);
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_ledger_capture_payment(text,uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_ledger_capture_payment(text,uuid) TO karixo_runtime;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_ledger_release_escrow(p_escrow_id uuid,p_transaction_id uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
DECLARE e public.escrows%ROWTYPE; t public.transactions%ROWTYPE; specialist_user text; capture_payment text; n integer;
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
CREATE OR REPLACE FUNCTION public.karixo_ledger_complete_refund(
  p_refund_id uuid,p_user_id text,p_payment_id text,p_capture_transaction_id uuid,p_amount_minor integer
)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
DECLARE f public.refunds%ROWTYPE; p public.payments%ROWTYPE; e public.escrows%ROWTYPE; specialist_user text;
  payable_minor integer; fee_minor integer; pending_minor numeric; n integer; capture_tx_id uuid;
BEGIN
  IF NOT public.karixo_rls_finance_staff() THEN RAISE EXCEPTION 'finance staff required' USING ERRCODE='42501'; END IF;
  SELECT * INTO f FROM public.refunds WHERE id=p_refund_id FOR SHARE;
  SELECT * INTO p FROM public.payments WHERE id=f.payment_id FOR SHARE;
  SELECT * INTO e FROM public.escrows WHERE request_id=f.request_id FOR SHARE;
  SELECT sp.user_id INTO specialist_user FROM public.specialist_profiles sp WHERE sp.id=e.specialist_id;
  IF f.id IS NULL OR f.status::text<>'processing' OR p.id IS NULL OR p.status::text<>'refund_processing'
     OR e.id IS NULL OR e.status::text<>'refund_processing' OR f.payment_id IS DISTINCT FROM p.id
     OR f.customer_id IS DISTINCT FROM p.user_id OR p.id IS DISTINCT FROM p_payment_id
     OR f.request_id IS DISTINCT FROM p.request_id OR f.currency<>'TOMAN' OR p.currency<>'TOMAN'
     OR p_user_id IS DISTINCT FROM specialist_user OR p_amount_minor<>round(p.settlement_amount)::integer THEN
    RAISE EXCEPTION 'refund payable evidence mismatch' USING ERRCODE='42501';
  END IF;
  SELECT t.id INTO capture_tx_id FROM public.transactions t
    WHERE t.payment_id=p.id AND t.type='payment' AND t.status='paid' AND t.user_id=p.user_id
      AND t.request_id=p.request_id ORDER BY t.created_at DESC LIMIT 1;
  IF capture_tx_id IS NULL OR capture_tx_id IS DISTINCT FROM p_capture_transaction_id THEN
    RAISE EXCEPTION 'refund capture transaction mismatch' USING ERRCODE='42501';
  END IF;
  SELECT count(*) INTO n FROM public.ledger_entries WHERE payment_id=p.id AND actor_id=specialist_user
    AND account='specialist_payable_pending' AND entry_type='specialist_payable' AND direction='credit'
    AND status='posted' AND amount_minor=round(p.settlement_amount)::integer;
  IF n<>1 OR NOT public.karixo_ledger_lock_internal(specialist_user,false) THEN RETURN false; END IF;
  SELECT coalesce(sum(CASE WHEN direction='credit' THEN amount_minor ELSE -amount_minor END),0) INTO pending_minor
    FROM public.ledger_entries WHERE actor_id=specialist_user AND status='posted' AND account='specialist_payable_pending';
  payable_minor:=round(p.settlement_amount)::integer;
  IF pending_minor<payable_minor THEN RETURN false; END IF;
  fee_minor:=round(coalesce(p.platform_fee_amount,p.commission_amount))::integer;
  PERFORM public.karixo_ledger_append_internal(p_capture_transaction_id,p.contract_id,p.request_id,p.id,f.id,NULL,
    specialist_user,'refund_completed',payable_minor,'debit','specialist_payable_pending',NULL);
  IF fee_minor>0 THEN
    PERFORM public.karixo_ledger_append_internal(p_capture_transaction_id,p.contract_id,p.request_id,p.id,f.id,NULL,
      f.customer_id,'refund_completed',fee_minor,'debit','platform_revenue',f.provider_reference);
  END IF;
  PERFORM public.karixo_ledger_refresh_cache_internal(specialist_user);
  RETURN true;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_ledger_complete_refund(uuid,text,text,uuid,integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_ledger_complete_refund(uuid,text,text,uuid,integer) TO karixo_runtime;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_ledger_reserve_withdrawal(p_settlement_id uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
DECLARE s public.settlements%ROWTYPE; t public.transactions%ROWTYPE; specialist_user text; amount_minor integer; available numeric;
BEGIN
  SELECT * INTO s FROM public.settlements WHERE id=p_settlement_id FOR SHARE;
  SELECT sp.user_id INTO specialist_user FROM public.specialist_profiles sp WHERE sp.id=s.specialist_id;
  SELECT * INTO t FROM public.transactions WHERE id=s.transaction_id FOR SHARE;
  IF s.id IS NULL OR specialist_user IS DISTINCT FROM public.karixo_rls_user_id() OR s.status::text<>'pending'
     OR t.id IS NULL OR t.user_id<>specialist_user OR t.type<>'settlement' OR t.method::text<>'manual_settlement'
     OR t.status::text<>'created' OR t.request_id IS NOT NULL OR t.payment_id IS NOT NULL
     OR t.amount<>s.amount OR t.settlement_amount<>s.amount OR t.commission_amount<>0
     OR s.currency<>'TOMAN' OR s.platform_fee_amount<>0 OR round(s.amount)<>s.amount
     OR s.amount_minor IS DISTINCT FROM round(s.amount)::integer THEN
    RAISE EXCEPTION 'withdrawal reservation evidence mismatch' USING ERRCODE='42501';
  END IF;
  amount_minor:=round(s.amount)::integer;
  IF amount_minor<50000 OR amount_minor>1000000000 THEN RAISE EXCEPTION 'withdrawal amount out of bounds' USING ERRCODE='42501'; END IF;
  IF NOT public.karixo_ledger_lock_internal(specialist_user,false) THEN RETURN false; END IF;
  SELECT coalesce(sum(CASE WHEN l.direction='credit' THEN l.amount_minor::numeric ELSE -l.amount_minor::numeric END),0)
    INTO available FROM public.ledger_entries l WHERE l.actor_id=specialist_user AND l.status='posted'
      AND l.account='specialist_payable_settled';
  IF available<amount_minor THEN RETURN false; END IF;
  PERFORM public.karixo_ledger_append_internal(t.id,NULL,NULL,NULL,NULL,s.id,specialist_user,
    'payout_requested',amount_minor,'debit','specialist_payable_settled',NULL);
  PERFORM public.karixo_ledger_refresh_cache_internal(specialist_user);
  RETURN true;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_ledger_reserve_withdrawal(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_ledger_reserve_withdrawal(uuid) TO karixo_runtime;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_ledger_reverse_withdrawal(p_settlement_id uuid)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
DECLARE s public.settlements%ROWTYPE; t public.transactions%ROWTYPE; specialist_user text; expected_amount integer;
BEGIN
  IF NOT public.karixo_rls_finance_staff() THEN RAISE EXCEPTION 'finance staff required' USING ERRCODE='42501'; END IF;
  SELECT * INTO s FROM public.settlements WHERE id=p_settlement_id FOR SHARE;
  SELECT sp.user_id INTO specialist_user FROM public.specialist_profiles sp WHERE sp.id=s.specialist_id;
  SELECT * INTO t FROM public.transactions WHERE id=s.transaction_id FOR SHARE;
  IF s.id IS NULL OR s.status::text<>'failed' OR t.id IS NULL OR t.status::text<>'cancelled'
     OR t.user_id IS DISTINCT FROM specialist_user OR t.amount<>s.amount OR t.settlement_amount<>s.amount THEN
    RAISE EXCEPTION 'withdrawal reversal is not backed by rejected payout evidence' USING ERRCODE='42501';
  END IF;
  expected_amount:=round(s.amount)::integer;
  IF NOT EXISTS (SELECT 1 FROM public.ledger_entries l WHERE l.settlement_id=s.id AND l.entry_type='payout_requested'
      AND l.account='specialist_payable_settled' AND l.direction='debit' AND l.actor_id=specialist_user
      AND l.amount_minor=expected_amount AND l.status='posted') THEN
    RAISE EXCEPTION 'withdrawal reservation ledger row missing' USING ERRCODE='23514';
  END IF;
  IF NOT public.karixo_ledger_lock_internal(specialist_user,false) THEN RAISE EXCEPTION 'wallet cache row missing' USING ERRCODE='23514'; END IF;
  PERFORM public.karixo_ledger_append_internal(t.id,NULL,NULL,NULL,NULL,s.id,specialist_user,
    'payout_reversed',expected_amount,'credit','specialist_payable_settled',NULL);
  PERFORM public.karixo_ledger_refresh_cache_internal(specialist_user);
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_ledger_reverse_withdrawal(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_ledger_reverse_withdrawal(uuid) TO karixo_runtime;--> statement-breakpoint
DO $backend_grants$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    REVOKE ALL ON public.ledger_entries,public.wallets FROM karixo_backend_api;
    GRANT SELECT ON public.ledger_entries,public.wallets TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_lock_payable_account(text,boolean) TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_ledger_capture_payment(text,uuid) TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_ledger_release_escrow(uuid,uuid) TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_ledger_complete_refund(uuid,text,text,uuid,integer) TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_ledger_reserve_withdrawal(uuid) TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_ledger_reverse_withdrawal(uuid) TO karixo_backend_api;
    DROP POLICY IF EXISTS karixo_ledger_read_backend ON public.ledger_entries;
    CREATE POLICY karixo_ledger_read_backend ON public.ledger_entries FOR SELECT TO karixo_backend_api
      USING (actor_id=public.karixo_rls_user_id() OR public.karixo_rls_finance_staff());
    DROP POLICY IF EXISTS karixo_wallet_read_backend ON public.wallets;
    CREATE POLICY karixo_wallet_read_backend ON public.wallets FOR SELECT TO karixo_backend_api
      USING (user_id=public.karixo_rls_user_id() OR public.karixo_rls_finance_staff());
  END IF;
END
$backend_grants$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_ledger_assert_source_complete()
RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
DECLARE owner_name text; source_payment public.payments%ROWTYPE; specialist_user text;
  customer_minor integer; fee_minor integer; payable_minor integer; expected_lines integer; actual_lines integer;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO owner_name FROM pg_catalog.pg_class c WHERE c.oid=TG_RELID;
  IF session_user=owner_name OR EXISTS(SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname=session_user AND r.rolsuper) THEN
    RETURN NULL;
  END IF;
  IF TG_TABLE_NAME='payments' THEN
    IF NEW.status::text<>'paid' OR OLD.status::text='paid' THEN RETURN NULL; END IF;
    SELECT * INTO source_payment FROM public.payments WHERE id=NEW.id;
    SELECT sp.user_id INTO specialist_user FROM public.requests r JOIN public.specialist_profiles sp ON sp.id=r.selected_specialist_id
      WHERE r.id=source_payment.request_id AND r.user_id=source_payment.user_id;
    IF specialist_user IS NULL THEN RAISE EXCEPTION 'paid payment has no selected specialist' USING ERRCODE='23514'; END IF;
    customer_minor:=round(source_payment.amount+coalesce(source_payment.customer_fee_amount,0))::integer;
    fee_minor:=round(coalesce(source_payment.platform_fee_amount,source_payment.commission_amount))::integer;
    payable_minor:=round(source_payment.settlement_amount)::integer;
    SELECT count(*) INTO actual_lines FROM public.ledger_entries l WHERE l.payment_id=source_payment.id
      AND l.entry_type IN ('payment_succeeded','platform_fee','specialist_payable');
    expected_lines:=2+CASE WHEN fee_minor>0 THEN 1 ELSE 0 END;
    IF actual_lines<>expected_lines OR NOT EXISTS(SELECT 1 FROM public.transactions t WHERE t.payment_id=source_payment.id
        AND t.type='payment' AND t.status='paid' AND t.request_id=source_payment.request_id
        AND t.user_id=source_payment.user_id AND t.gateway_ref=source_payment.gateway_ref)
       OR NOT EXISTS(SELECT 1 FROM public.ledger_entries l WHERE l.payment_id=source_payment.id AND l.actor_id=source_payment.user_id
         AND l.entry_type='payment_succeeded' AND l.account='customer_payment' AND l.direction='credit'
         AND l.amount_minor=customer_minor AND l.currency=source_payment.currency AND l.provider_reference=source_payment.gateway_ref)
       OR NOT EXISTS(SELECT 1 FROM public.ledger_entries l WHERE l.payment_id=source_payment.id AND l.actor_id=specialist_user
         AND l.entry_type='specialist_payable' AND l.account='specialist_payable_pending' AND l.direction='credit'
         AND l.amount_minor=payable_minor AND l.currency=source_payment.currency)
       OR (fee_minor>0 AND NOT EXISTS(SELECT 1 FROM public.ledger_entries l WHERE l.payment_id=source_payment.id
         AND l.actor_id=source_payment.user_id AND l.entry_type='platform_fee' AND l.account='platform_revenue'
         AND l.direction='credit' AND l.amount_minor=fee_minor AND l.currency=source_payment.currency)) THEN
      RAISE EXCEPTION 'paid payment has incomplete or mismatched ledger entries' USING ERRCODE='23514';
    END IF;
  ELSIF TG_TABLE_NAME='escrows' THEN
    IF NEW.status::text<>'settled' OR OLD.status::text='settled' THEN RETURN NULL; END IF;
    IF NOT EXISTS(SELECT 1 FROM public.transactions t JOIN public.specialist_profiles sp ON sp.user_id=t.user_id
        WHERE t.type='settlement' AND t.method='manual_settlement' AND t.status='settled'
          AND t.request_id=NEW.request_id AND t.amount=NEW.settlement_amount AND t.settlement_amount=NEW.settlement_amount
          AND t.commission_amount=NEW.commission_amount AND t.settled_at IS NOT NULL
          AND EXISTS(SELECT 1 FROM public.ledger_entries l WHERE l.transaction_id=t.id AND l.request_id=NEW.request_id
            AND l.actor_id=sp.user_id AND l.entry_type='settlement_completed' AND l.account='specialist_payable_pending'
            AND l.direction='debit' AND l.amount_minor=round(NEW.settlement_amount)::integer)
          AND EXISTS(SELECT 1 FROM public.ledger_entries l WHERE l.transaction_id=t.id AND l.request_id=NEW.request_id
            AND l.actor_id=sp.user_id AND l.entry_type='settlement_completed' AND l.account='specialist_payable_settled'
            AND l.direction='credit' AND l.amount_minor=round(NEW.settlement_amount)::integer)) THEN
      RAISE EXCEPTION 'settled escrow lacks a paired payable ledger transfer' USING ERRCODE='23514';
    END IF;
  ELSIF TG_TABLE_NAME='refunds' THEN
    IF NEW.status::text<>'completed' OR OLD.status::text='completed' THEN RETURN NULL; END IF;
    IF NOT EXISTS(SELECT 1 FROM public.payments p JOIN public.escrows e ON e.request_id=p.request_id
        JOIN public.specialist_profiles sp ON sp.id=e.specialist_id
        WHERE p.id=NEW.payment_id AND p.status='refunded' AND e.status='refunded'
          AND EXISTS(SELECT 1 FROM public.ledger_entries l WHERE l.refund_id=NEW.id AND l.payment_id=p.id
            AND l.actor_id=sp.user_id AND l.entry_type='refund_completed' AND l.account='specialist_payable_pending'
            AND l.direction='debit' AND l.amount_minor=round(p.settlement_amount)::integer)
          AND (round(coalesce(p.platform_fee_amount,p.commission_amount))=0 OR EXISTS(
            SELECT 1 FROM public.ledger_entries l WHERE l.refund_id=NEW.id AND l.payment_id=p.id
              AND l.actor_id=NEW.customer_id AND l.entry_type='refund_completed' AND l.account='platform_revenue'
              AND l.direction='debit' AND l.amount_minor=round(coalesce(p.platform_fee_amount,p.commission_amount))::integer))) THEN
      RAISE EXCEPTION 'completed refund lacks paired payable/revenue reversal entries' USING ERRCODE='23514';
    END IF;
  ELSIF TG_TABLE_NAME='settlements' THEN
    IF NEW.status::text NOT IN ('pending','processing','completed','failed') THEN RETURN NULL; END IF;
    IF NOT EXISTS(SELECT 1 FROM public.specialist_profiles sp JOIN public.transactions t ON t.id=NEW.transaction_id
        WHERE sp.id=NEW.specialist_id AND t.user_id=sp.user_id
          AND EXISTS(SELECT 1 FROM public.ledger_entries l WHERE l.settlement_id=NEW.id AND l.transaction_id=t.id
            AND l.actor_id=sp.user_id AND l.entry_type='payout_requested' AND l.account='specialist_payable_settled'
            AND l.direction='debit' AND l.status='posted' AND l.amount_minor=round(NEW.amount)::integer)
          AND ((NEW.status::text='failed' AND EXISTS(SELECT 1 FROM public.ledger_entries l
              WHERE l.settlement_id=NEW.id AND l.transaction_id=t.id AND l.actor_id=sp.user_id
                AND l.entry_type='payout_reversed' AND l.account='specialist_payable_settled'
                AND l.direction='credit' AND l.status='posted' AND l.amount_minor=round(NEW.amount)::integer))
            OR (NEW.status::text<>'failed' AND NOT EXISTS(SELECT 1 FROM public.ledger_entries l
              WHERE l.settlement_id=NEW.id AND l.entry_type='payout_reversed')))) THEN
      RAISE EXCEPTION 'withdrawal status lacks its unique ledger reservation/reversal' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NULL;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_ledger_assert_source_complete() FROM PUBLIC;--> statement-breakpoint
DROP TRIGGER IF EXISTS karixo_payment_ledger_complete ON public.payments;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER karixo_payment_ledger_complete AFTER UPDATE ON public.payments
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.karixo_ledger_assert_source_complete();--> statement-breakpoint
DROP TRIGGER IF EXISTS karixo_escrow_ledger_complete ON public.escrows;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER karixo_escrow_ledger_complete AFTER UPDATE ON public.escrows
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.karixo_ledger_assert_source_complete();--> statement-breakpoint
DROP TRIGGER IF EXISTS karixo_refund_ledger_complete ON public.refunds;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER karixo_refund_ledger_complete AFTER UPDATE ON public.refunds
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.karixo_ledger_assert_source_complete();--> statement-breakpoint
DROP TRIGGER IF EXISTS karixo_withdrawal_ledger_complete ON public.settlements;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER karixo_withdrawal_ledger_complete AFTER INSERT OR UPDATE ON public.settlements
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.karixo_ledger_assert_source_complete();
