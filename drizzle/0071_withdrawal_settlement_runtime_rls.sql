-- Owner-scoped settlement rows and an atomic withdrawal lifecycle.
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_settlement_owner(p_specialist_id text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.specialist_profiles sp JOIN public.users u ON u.id=sp.user_id
    WHERE sp.id=p_specialist_id AND u.id=public.karixo_rls_user_id()
      AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL)
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_can_create_settlement(p_specialist_id text,p_transaction_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.specialist_profiles sp JOIN public.users u ON u.id=sp.user_id
    WHERE sp.id=p_specialist_id AND u.id=public.karixo_rls_user_id() AND u.role::text='specialist'
      AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL)
    AND EXISTS (SELECT 1 FROM public.transactions t JOIN public.specialist_profiles sp ON sp.user_id=t.user_id
      WHERE t.id=p_transaction_id AND sp.id=p_specialist_id AND t.type='settlement'
        AND t.method::text='manual_settlement' AND t.status::text='created'
        AND t.request_id IS NULL AND t.payment_id IS NULL AND t.amount=t.settlement_amount AND t.commission_amount=0)
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_settlement_owner(text) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_can_create_settlement(text,uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_settlement_owner(text) TO karixo_runtime;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_can_create_settlement(text,uuid) TO karixo_runtime;--> statement-breakpoint
ALTER TABLE public.settlements ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_settlements_select ON public.settlements;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_settlements_insert ON public.settlements;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_settlements_update ON public.settlements;--> statement-breakpoint
CREATE POLICY karixo_settlements_select ON public.settlements FOR SELECT TO karixo_runtime
  USING (public.karixo_rls_settlement_owner(specialist_id) OR public.karixo_rls_finance_staff());--> statement-breakpoint
CREATE POLICY karixo_settlements_insert ON public.settlements FOR INSERT TO karixo_runtime
  WITH CHECK (public.karixo_rls_can_create_settlement(specialist_id,transaction_id));--> statement-breakpoint
CREATE POLICY karixo_settlements_update ON public.settlements FOR UPDATE TO karixo_runtime
  USING (public.karixo_rls_finance_staff()) WITH CHECK (public.karixo_rls_finance_staff());--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_guard_settlement_write()
RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
DECLARE owner_name text; actor text; actor_role text; linked public.transactions%ROWTYPE; card_id uuid;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO owner_name FROM pg_catalog.pg_class c WHERE c.oid=TG_RELID;
  IF session_user=owner_name OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname=session_user AND r.rolsuper) THEN
    IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  actor:=public.karixo_rls_user_id();
  SELECT u.role::text INTO actor_role FROM public.users u WHERE u.id=actor AND u.is_active
    AND u.deleted_at IS NULL AND u.suspended_at IS NULL;
  IF TG_OP='INSERT' THEN
    IF actor_role<>'specialist' OR NOT EXISTS (SELECT 1 FROM public.specialist_profiles sp
        WHERE sp.id=NEW.specialist_id AND sp.user_id=actor)
       OR NEW.status::text<>'pending' OR NEW.amount<=0 OR NEW.amount_minor IS NULL
       OR NEW.amount<>NEW.amount_minor OR NEW.currency<>'TOMAN' OR NEW.platform_fee_amount<>0
       OR NEW.approved_by IS NOT NULL OR NEW.provider_reference IS NOT NULL OR NEW.processed_at IS NOT NULL
       OR NEW.bank_info IS NULL OR jsonb_typeof(NEW.bank_info)<>'object' OR (SELECT count(*) FROM jsonb_object_keys(NEW.bank_info))<>5
       OR NOT (NEW.bank_info ? 'cardId' AND NEW.bank_info ? 'iban' AND NEW.bank_info ? 'bankName'
         AND NEW.bank_info ? 'cardHolderName' AND NEW.bank_info ? 'maskedPan')
       OR NEW.identity_payout_snapshot IS NOT NULL AND NOT (
          jsonb_typeof(NEW.identity_payout_snapshot)='object'
          AND coalesce(NEW.identity_payout_snapshot->>'profileVersion','') ~ '^[1-9][0-9]*$'
          AND coalesce(NEW.identity_payout_snapshot->>'destinationVersion','') ~ '^[1-9][0-9]*$'
          AND coalesce(NEW.identity_payout_snapshot->>'accountCaseId','')<>'' ) THEN
      RAISE EXCEPTION 'invalid payout reservation' USING ERRCODE='42501';
    END IF;
    BEGIN card_id:=(NEW.bank_info->>'cardId')::uuid;
    EXCEPTION WHEN others THEN RAISE EXCEPTION 'invalid payout destination binding' USING ERRCODE='42501'; END;
    IF NOT EXISTS (SELECT 1 FROM public.specialist_bank_cards b WHERE b.id=card_id
        AND b.specialist_id=NEW.specialist_id AND b.iban=NEW.bank_info->>'iban'
        AND b.bank_name=NEW.bank_info->>'bankName'
        AND b.card_holder_name=NEW.bank_info->>'cardHolderName'
        AND b.masked_pan=NEW.bank_info->>'maskedPan'
        AND b.verification_status::text='approved') THEN
      RAISE EXCEPTION 'payout destination must be an approved specialist account' USING ERRCODE='42501';
    END IF;
    SELECT * INTO linked FROM public.transactions t WHERE t.id=NEW.transaction_id;
    IF NOT FOUND OR linked.user_id<>actor OR linked.type<>'settlement' OR linked.method::text<>'manual_settlement'
       OR linked.status::text<>'created' OR linked.request_id IS NOT NULL OR linked.payment_id IS NOT NULL
       OR linked.amount<>NEW.amount OR linked.settlement_amount<>NEW.amount OR linked.commission_amount<>0
       OR NEW.amount<50000 OR NEW.amount>1000000000 THEN
      RAISE EXCEPTION 'payout must bind to its immutable withdrawal reservation' USING ERRCODE='42501';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'settlement records cannot be deleted' USING ERRCODE='42501'; END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.specialist_id IS DISTINCT FROM OLD.specialist_id
     OR NEW.transaction_id IS DISTINCT FROM OLD.transaction_id OR NEW.amount IS DISTINCT FROM OLD.amount
     OR NEW.bank_info IS DISTINCT FROM OLD.bank_info OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.contract_id IS DISTINCT FROM OLD.contract_id OR NEW.platform_fee_amount IS DISTINCT FROM OLD.platform_fee_amount
     OR NEW.currency IS DISTINCT FROM OLD.currency OR NEW.amount_minor IS DISTINCT FROM OLD.amount_minor
     OR NEW.identity_payout_snapshot IS DISTINCT FROM OLD.identity_payout_snapshot THEN
    RAISE EXCEPTION 'payout reservation terms and destination are immutable' USING ERRCODE='42501';
  END IF;
  IF NOT public.karixo_rls_finance_staff() THEN
    RAISE EXCEPTION 'finance staff required for payout decision' USING ERRCODE='42501';
  END IF;
  IF OLD.status::text='pending' AND NEW.status::text='processing' THEN
    IF OLD.approved_by IS NOT NULL OR NEW.approved_by IS DISTINCT FROM actor
       OR NEW.processed_at IS NOT NULL OR NEW.provider_reference IS NOT NULL THEN
      RAISE EXCEPTION 'payout approval evidence is invalid' USING ERRCODE='42501';
    END IF;
  ELSIF OLD.status::text='pending' AND NEW.status::text='failed' THEN
    IF OLD.approved_by IS NOT NULL OR NEW.approved_by IS NOT NULL
       OR NEW.processed_at IS NULL OR NEW.provider_reference IS NOT NULL THEN
      RAISE EXCEPTION 'payout rejection evidence is invalid' USING ERRCODE='42501';
    END IF;
  ELSIF OLD.status::text='processing' AND NEW.status::text='completed' THEN
    IF OLD.approved_by IS NULL OR OLD.approved_by=actor OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
       OR NEW.processed_at IS NULL OR NEW.provider_reference IS NULL OR btrim(NEW.provider_reference)=''
       OR NEW.provider_reference<>btrim(NEW.provider_reference) OR length(NEW.provider_reference)>255
       OR NEW.provider_reference ~ '[[:cntrl:]]' THEN
      RAISE EXCEPTION 'payout completion requires independent reviewer and transfer evidence' USING ERRCODE='42501';
    END IF;
  ELSE
    RAISE EXCEPTION 'invalid withdrawal state transition' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_guard_settlement_write() FROM PUBLIC;--> statement-breakpoint
DROP TRIGGER IF EXISTS karixo_settlement_write_guard ON public.settlements;--> statement-breakpoint
CREATE TRIGGER karixo_settlement_write_guard BEFORE INSERT OR UPDATE OR DELETE ON public.settlements
FOR EACH ROW EXECUTE FUNCTION public.karixo_rls_guard_settlement_write();--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_check_settlement_transaction_pair()
RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
DECLARE s public.settlements%ROWTYPE; t public.transactions%ROWTYPE; specialist_user text; expected text;
BEGIN
  SELECT * INTO s FROM public.settlements WHERE id=NEW.id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO t FROM public.transactions WHERE id=s.transaction_id;
  SELECT sp.user_id INTO specialist_user FROM public.specialist_profiles sp WHERE sp.id=s.specialist_id;
  expected:=CASE s.status::text WHEN 'pending' THEN 'created' WHEN 'processing' THEN 'payment_pending'
    WHEN 'completed' THEN 'settled' WHEN 'failed' THEN 'cancelled' ELSE NULL END;
  IF expected IS NULL OR t.id IS NULL OR t.user_id IS DISTINCT FROM specialist_user
     OR t.type<>'settlement' OR t.method::text<>'manual_settlement' OR t.status::text<>expected
     OR t.request_id IS NOT NULL OR t.payment_id IS NOT NULL OR t.amount<>s.amount
     OR t.settlement_amount<>s.amount OR t.commission_amount<>0 THEN
    RAISE EXCEPTION 'withdrawal status and transaction ledger are inconsistent' USING ERRCODE='23514';
  END IF;
  IF s.status::text='completed' AND (t.gateway_ref IS DISTINCT FROM s.provider_reference
      OR t.settled_at IS DISTINCT FROM s.processed_at) THEN
    RAISE EXCEPTION 'completed payout reference/timestamp must match the transaction' USING ERRCODE='23514';
  END IF;
  IF s.status::text<>'completed' AND (t.gateway_ref IS NOT NULL OR t.settled_at IS NOT NULL) THEN
    RAISE EXCEPTION 'uncompleted payout cannot carry settlement evidence' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_check_settlement_transaction_pair() FROM PUBLIC;--> statement-breakpoint
DROP TRIGGER IF EXISTS karixo_settlement_transaction_pair ON public.settlements;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER karixo_settlement_transaction_pair
AFTER INSERT OR UPDATE ON public.settlements DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.karixo_rls_check_settlement_transaction_pair();--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_check_transaction_settlement_pair()
RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
DECLARE s public.settlements%ROWTYPE; t public.transactions%ROWTYPE; specialist_user text; expected text;
BEGIN
  SELECT * INTO t FROM public.transactions WHERE id=NEW.id;
  IF NOT FOUND OR t.type<>'settlement' OR t.method::text<>'manual_settlement' OR t.request_id IS NOT NULL THEN
    RETURN NULL;
  END IF;
  SELECT * INTO s FROM public.settlements WHERE transaction_id=t.id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT sp.user_id INTO specialist_user FROM public.specialist_profiles sp WHERE sp.id=s.specialist_id;
  expected:=CASE s.status::text WHEN 'pending' THEN 'created' WHEN 'processing' THEN 'payment_pending'
    WHEN 'completed' THEN 'settled' WHEN 'failed' THEN 'cancelled' ELSE NULL END;
  IF expected IS NULL OR t.user_id IS DISTINCT FROM specialist_user OR t.status::text<>expected
     OR t.payment_id IS NOT NULL OR t.amount<>s.amount OR t.settlement_amount<>s.amount
     OR t.commission_amount<>0 THEN
    RAISE EXCEPTION 'withdrawal status and transaction ledger are inconsistent' USING ERRCODE='23514';
  END IF;
  IF s.status::text='completed' AND (t.gateway_ref IS DISTINCT FROM s.provider_reference
      OR t.settled_at IS DISTINCT FROM s.processed_at) THEN
    RAISE EXCEPTION 'completed payout reference/timestamp must match the transaction' USING ERRCODE='23514';
  END IF;
  IF s.status::text<>'completed' AND (t.gateway_ref IS NOT NULL OR t.settled_at IS NOT NULL) THEN
    RAISE EXCEPTION 'uncompleted payout cannot carry settlement evidence' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_check_transaction_settlement_pair() FROM PUBLIC;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER karixo_transaction_settlement_pair
AFTER UPDATE ON public.transactions DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.karixo_rls_check_transaction_settlement_pair();--> statement-breakpoint
DO $reference_dedup$
BEGIN
  IF EXISTS (SELECT 1 FROM public.settlements WHERE provider_reference IS NOT NULL
      GROUP BY provider_reference HAVING count(*)>1) THEN
    RAISE EXCEPTION 'duplicate payout references require reconciliation before 0071';
  END IF;
END
$reference_dedup$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS idx_settlements_provider_reference_unique
  ON public.settlements(provider_reference) WHERE provider_reference IS NOT NULL;--> statement-breakpoint
REVOKE ALL ON public.settlements FROM karixo_runtime;--> statement-breakpoint
GRANT SELECT,INSERT ON public.settlements TO karixo_runtime;--> statement-breakpoint
GRANT UPDATE(status,processed_at,provider_reference,approved_by,updated_at) ON public.settlements TO karixo_runtime;--> statement-breakpoint
DO $backend$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    GRANT EXECUTE ON FUNCTION public.karixo_rls_settlement_owner(text) TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_can_create_settlement(text,uuid) TO karixo_backend_api;
    REVOKE ALL ON public.settlements FROM karixo_backend_api;
    GRANT SELECT,INSERT ON public.settlements TO karixo_backend_api;
    GRANT UPDATE(status,processed_at,provider_reference,approved_by,updated_at) ON public.settlements TO karixo_backend_api;
    EXECUTE 'DROP POLICY IF EXISTS karixo_settlements_select_backend ON public.settlements';
    EXECUTE 'DROP POLICY IF EXISTS karixo_settlements_insert_backend ON public.settlements';
    EXECUTE 'DROP POLICY IF EXISTS karixo_settlements_update_backend ON public.settlements';
    EXECUTE 'CREATE POLICY karixo_settlements_select_backend ON public.settlements FOR SELECT TO karixo_backend_api USING (public.karixo_rls_settlement_owner(specialist_id) OR public.karixo_rls_finance_staff())';
    EXECUTE 'CREATE POLICY karixo_settlements_insert_backend ON public.settlements FOR INSERT TO karixo_backend_api WITH CHECK (public.karixo_rls_can_create_settlement(specialist_id,transaction_id))';
    EXECUTE 'CREATE POLICY karixo_settlements_update_backend ON public.settlements FOR UPDATE TO karixo_backend_api USING (public.karixo_rls_finance_staff()) WITH CHECK (public.karixo_rls_finance_staff())';
  END IF;
END
$backend$;
