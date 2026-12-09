-- Escrow/refund records are visible only to the client, assigned specialist,
-- or finance staff. State changes are guarded in PostgreSQL as well as in APIs.
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_escrow_client(p_escrow_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.escrows e JOIN public.client_profiles cp ON cp.id=e.client_id
    JOIN public.users actor ON actor.id=cp.user_id
    WHERE e.id=p_escrow_id AND cp.user_id=public.karixo_rls_user_id() AND actor.is_active
      AND actor.deleted_at IS NULL AND actor.suspended_at IS NULL)
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_can_create_escrow(p_client_id text,p_request_id text,p_specialist_id text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.client_profiles cp JOIN public.users actor ON actor.id=cp.user_id
    JOIN public.requests r ON r.id=p_request_id AND r.user_id=actor.id
    WHERE cp.id=p_client_id AND actor.id=public.karixo_rls_user_id() AND actor.is_active
      AND actor.deleted_at IS NULL AND actor.suspended_at IS NULL AND r.selected_specialist_id=p_specialist_id)
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_escrow_specialist(p_escrow_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.escrows e JOIN public.specialist_profiles sp ON sp.id=e.specialist_id
    JOIN public.users actor ON actor.id=sp.user_id
    WHERE e.id=p_escrow_id AND sp.user_id=public.karixo_rls_user_id() AND actor.is_active
      AND actor.deleted_at IS NULL AND actor.suspended_at IS NULL)
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_refund_specialist(p_refund_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.refunds f JOIN public.requests r ON r.id=f.request_id
    JOIN public.specialist_profiles sp ON sp.id=r.selected_specialist_id JOIN public.users actor ON actor.id=sp.user_id
    WHERE f.id=p_refund_id AND sp.user_id=public.karixo_rls_user_id() AND actor.is_active
      AND actor.deleted_at IS NULL AND actor.suspended_at IS NULL)
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_can_create_escrow(text,text,text) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_escrow_client(uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_escrow_specialist(uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_refund_specialist(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_can_create_escrow(text,text,text) TO karixo_runtime;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_escrow_client(uuid) TO karixo_runtime;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_escrow_specialist(uuid) TO karixo_runtime;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_refund_specialist(uuid) TO karixo_runtime;--> statement-breakpoint
ALTER TABLE public.escrows ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.refunds ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_escrows_select ON public.escrows;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_escrows_insert ON public.escrows;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_escrows_update ON public.escrows;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_refunds_select ON public.refunds;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_refunds_insert ON public.refunds;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_refunds_update ON public.refunds;--> statement-breakpoint
CREATE POLICY karixo_escrows_select ON public.escrows FOR SELECT TO karixo_runtime
  USING (public.karixo_rls_escrow_client(id) OR public.karixo_rls_escrow_specialist(id) OR public.karixo_rls_finance_staff());--> statement-breakpoint
CREATE POLICY karixo_escrows_insert ON public.escrows FOR INSERT TO karixo_runtime
  WITH CHECK (public.karixo_rls_can_create_escrow(client_id,request_id,specialist_id));--> statement-breakpoint
CREATE POLICY karixo_escrows_update ON public.escrows FOR UPDATE TO karixo_runtime
  USING (public.karixo_rls_escrow_client(id) OR public.karixo_rls_escrow_specialist(id) OR public.karixo_rls_finance_staff())
  WITH CHECK (public.karixo_rls_escrow_client(id) OR public.karixo_rls_escrow_specialist(id) OR public.karixo_rls_finance_staff());--> statement-breakpoint
CREATE POLICY karixo_refunds_select ON public.refunds FOR SELECT TO karixo_runtime
  USING (customer_id=public.karixo_rls_user_id() OR public.karixo_rls_refund_specialist(id) OR public.karixo_rls_finance_staff());--> statement-breakpoint
CREATE POLICY karixo_refunds_insert ON public.refunds FOR INSERT TO karixo_runtime
  WITH CHECK (customer_id=public.karixo_rls_user_id());--> statement-breakpoint
CREATE POLICY karixo_refunds_update ON public.refunds FOR UPDATE TO karixo_runtime
  USING (public.karixo_rls_finance_staff()) WITH CHECK (public.karixo_rls_finance_staff());--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_guard_escrow_write()
RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
DECLARE actor text; actor_role text; owner_name text; allowed boolean:=false;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO owner_name FROM pg_catalog.pg_class c WHERE c.oid=TG_RELID;
  IF session_user=owner_name OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname=session_user AND r.rolsuper) THEN
    IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  actor:=public.karixo_rls_user_id();
  SELECT u.role::text INTO actor_role FROM public.users u WHERE u.id=actor AND u.is_active
    AND u.deleted_at IS NULL AND u.suspended_at IS NULL;
  IF TG_OP='INSERT' THEN
    IF actor IS NULL OR actor_role IS NULL OR NEW.status::text<>'held_in_escrow'
       OR NEW.amount<=0 OR NEW.commission_amount<0 OR NEW.settlement_amount<0
       OR NOT EXISTS (SELECT 1 FROM public.client_profiles cp JOIN public.requests r ON r.user_id=cp.user_id
          JOIN public.transactions t ON t.id=NEW.transaction_id JOIN public.payments p ON p.id=t.payment_id
         WHERE cp.id=NEW.client_id AND cp.user_id=actor AND r.id=NEW.request_id AND r.selected_specialist_id=NEW.specialist_id
           AND t.type='payment' AND t.status='paid' AND t.request_id=NEW.request_id
           AND p.user_id=actor AND p.status IN ('paid','held_in_escrow') AND p.amount=NEW.amount
           AND p.settlement_amount=NEW.settlement_amount AND p.commission_amount=NEW.commission_amount) THEN
      RAISE EXCEPTION 'invalid escrow capture binding' USING ERRCODE='42501';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'escrows cannot be deleted' USING ERRCODE='42501'; END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.transaction_id IS DISTINCT FROM OLD.transaction_id
     OR NEW.request_id IS DISTINCT FROM OLD.request_id OR NEW.client_id IS DISTINCT FROM OLD.client_id
     OR NEW.specialist_id IS DISTINCT FROM OLD.specialist_id OR NEW.amount IS DISTINCT FROM OLD.amount
     OR NEW.commission_rate IS DISTINCT FROM OLD.commission_rate OR NEW.commission_amount IS DISTINCT FROM OLD.commission_amount
     OR NEW.settlement_amount IS DISTINCT FROM OLD.settlement_amount OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'escrow capture terms are immutable' USING ERRCODE='42501';
  END IF;
  IF (actor_role IN ('admin','super_admin') OR (actor_role='specialist' AND EXISTS (
      SELECT 1 FROM public.specialist_profiles sp WHERE sp.id=OLD.specialist_id AND sp.user_id=actor)))
     AND OLD.status::text='held_in_escrow' AND NEW.status::text='service_completed'
     AND NEW.release_requested_at IS NOT DISTINCT FROM OLD.release_requested_at
     AND NEW.released_at IS NOT DISTINCT FROM OLD.released_at THEN allowed:=true;
  ELSIF (actor_role IN ('specialist','financial_manager','admin','super_admin'))
     AND (public.karixo_rls_escrow_specialist(OLD.id) OR public.karixo_rls_finance_staff())
     AND OLD.status::text IN ('held_in_escrow','service_completed') AND NEW.status::text='release_requested'
     AND NEW.release_requested_at IS NOT NULL AND NEW.released_at IS NOT DISTINCT FROM OLD.released_at THEN allowed:=true;
  ELSIF public.karixo_rls_finance_staff() AND OLD.status::text IN ('release_requested','service_completed')
     AND NEW.status::text IN ('settled','service_completed') THEN
    allowed:=NEW.release_requested_at IS NOT DISTINCT FROM CASE WHEN NEW.status::text='service_completed' THEN NULL ELSE OLD.release_requested_at END
      AND (NEW.status::text<>'settled' OR NEW.released_at IS NOT NULL);
  ELSIF public.karixo_rls_finance_staff() AND OLD.status::text IN ('held_in_escrow','service_completed','release_requested')
     AND NEW.status::text='refund_processing'
     AND NEW.release_requested_at IS NOT DISTINCT FROM OLD.release_requested_at
     AND NEW.released_at IS NOT DISTINCT FROM OLD.released_at THEN allowed:=true;
  ELSIF public.karixo_rls_finance_staff() AND OLD.status::text='refund_processing' AND NEW.status::text='refunded'
     AND NEW.release_requested_at IS NOT DISTINCT FROM OLD.release_requested_at
     AND NEW.released_at IS NOT DISTINCT FROM OLD.released_at THEN allowed:=true;
  END IF;
  IF NOT allowed THEN RAISE EXCEPTION 'unauthorized escrow state transition' USING ERRCODE='42501'; END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_guard_escrow_write() FROM PUBLIC;--> statement-breakpoint
DROP TRIGGER IF EXISTS karixo_escrow_write_guard ON public.escrows;--> statement-breakpoint
CREATE TRIGGER karixo_escrow_write_guard BEFORE INSERT OR UPDATE OR DELETE ON public.escrows
FOR EACH ROW EXECUTE FUNCTION public.karixo_rls_guard_escrow_write();--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_guard_refund_write()
RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
DECLARE actor text; owner_name text;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO owner_name FROM pg_catalog.pg_class c WHERE c.oid=TG_RELID;
  IF session_user=owner_name OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname=session_user AND r.rolsuper) THEN
    IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  actor:=public.karixo_rls_user_id();
  IF TG_OP='INSERT' THEN
    IF actor IS NULL OR NEW.customer_id IS DISTINCT FROM actor OR NEW.status::text<>'requested'
       OR NEW.amount<=0 OR NEW.currency<>'TOMAN' OR NEW.is_partial
       OR (NEW.amount_minor IS NOT NULL AND NEW.amount<>NEW.amount_minor)
       OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id=actor AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL)
       OR NOT EXISTS (SELECT 1 FROM public.requests r JOIN public.payments p ON p.request_id=r.id
          WHERE r.id=NEW.request_id AND r.user_id=actor AND p.id=NEW.payment_id AND p.user_id=actor
            AND p.currency=NEW.currency AND NEW.amount=p.amount+p.customer_fee_amount
            AND p.status IN ('paid','held_in_escrow','service_completed','release_requested')) THEN
      RAISE EXCEPTION 'invalid refund request binding' USING ERRCODE='42501';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP<>'UPDATE' OR NOT public.karixo_rls_finance_staff() THEN
    RAISE EXCEPTION 'refund updates require finance staff' USING ERRCODE='42501';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.request_id IS DISTINCT FROM OLD.request_id
     OR NEW.payment_id IS DISTINCT FROM OLD.payment_id OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
     OR NEW.amount IS DISTINCT FROM OLD.amount OR NEW.reason IS DISTINCT FROM OLD.reason
     OR NEW.description IS DISTINCT FROM OLD.description OR NEW.fee_adjustment IS DISTINCT FROM OLD.fee_adjustment
     OR NEW.currency IS DISTINCT FROM OLD.currency OR NEW.amount_minor IS DISTINCT FROM OLD.amount_minor
     OR NEW.is_partial IS DISTINCT FROM OLD.is_partial OR NEW.requested_by IS DISTINCT FROM OLD.requested_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'refund request terms are immutable' USING ERRCODE='42501';
  END IF;
  IF NOT ((OLD.status::text IN ('requested','under_review') AND NEW.status::text IN ('under_review','approved','rejected'))
      OR (OLD.status::text='approved' AND NEW.status::text='processing')
      OR (OLD.status::text='processing' AND NEW.status::text='completed')) THEN
    RAISE EXCEPTION 'invalid refund state transition' USING ERRCODE='42501';
  END IF;
  IF NEW.status::text IN ('approved','rejected','completed') AND NEW.reviewed_by IS NULL THEN
    RAISE EXCEPTION 'refund review actor is required' USING ERRCODE='42501';
  END IF;
  IF NEW.status::text='completed' AND (NEW.completed_at IS NULL OR NEW.provider_reference IS NULL) THEN
    RAISE EXCEPTION 'completed refund requires provider evidence' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_guard_refund_write() FROM PUBLIC;--> statement-breakpoint
DROP TRIGGER IF EXISTS karixo_refund_write_guard ON public.refunds;--> statement-breakpoint
CREATE TRIGGER karixo_refund_write_guard BEFORE INSERT OR UPDATE OR DELETE ON public.refunds
FOR EACH ROW EXECUTE FUNCTION public.karixo_rls_guard_refund_write();--> statement-breakpoint
REVOKE ALL ON TABLE public.escrows,public.refunds FROM karixo_runtime;--> statement-breakpoint
GRANT SELECT,INSERT ON public.escrows TO karixo_runtime;--> statement-breakpoint
GRANT UPDATE(status,release_requested_at,released_at,updated_at) ON public.escrows TO karixo_runtime;--> statement-breakpoint
GRANT SELECT,INSERT ON public.refunds TO karixo_runtime;--> statement-breakpoint
GRANT UPDATE(status,reviewed_by,review_note,reviewed_at,completed_at,provider_reference,updated_at) ON public.refunds TO karixo_runtime;--> statement-breakpoint
DO $backend$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    GRANT EXECUTE ON FUNCTION public.karixo_rls_can_create_escrow(text,text,text) TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_escrow_client(uuid) TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_escrow_specialist(uuid) TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_refund_specialist(uuid) TO karixo_backend_api;
    REVOKE ALL ON public.escrows,public.refunds FROM karixo_backend_api;
    GRANT SELECT,INSERT ON public.escrows TO karixo_backend_api;
    GRANT UPDATE(status,release_requested_at,released_at,updated_at) ON public.escrows TO karixo_backend_api;
    GRANT SELECT,INSERT ON public.refunds TO karixo_backend_api;
    GRANT UPDATE(status,reviewed_by,review_note,reviewed_at,completed_at,provider_reference,updated_at) ON public.refunds TO karixo_backend_api;
    EXECUTE 'CREATE POLICY karixo_escrows_select_backend ON public.escrows FOR SELECT TO karixo_backend_api USING (public.karixo_rls_escrow_client(id) OR public.karixo_rls_escrow_specialist(id) OR public.karixo_rls_finance_staff())';
    EXECUTE 'CREATE POLICY karixo_escrows_insert_backend ON public.escrows FOR INSERT TO karixo_backend_api WITH CHECK (public.karixo_rls_can_create_escrow(client_id,request_id,specialist_id))';
    EXECUTE 'CREATE POLICY karixo_escrows_update_backend ON public.escrows FOR UPDATE TO karixo_backend_api USING (public.karixo_rls_escrow_client(id) OR public.karixo_rls_escrow_specialist(id) OR public.karixo_rls_finance_staff()) WITH CHECK (public.karixo_rls_escrow_client(id) OR public.karixo_rls_escrow_specialist(id) OR public.karixo_rls_finance_staff())';
    EXECUTE 'CREATE POLICY karixo_refunds_select_backend ON public.refunds FOR SELECT TO karixo_backend_api USING (customer_id=public.karixo_rls_user_id() OR public.karixo_rls_refund_specialist(id) OR public.karixo_rls_finance_staff())';
    EXECUTE 'CREATE POLICY karixo_refunds_insert_backend ON public.refunds FOR INSERT TO karixo_backend_api WITH CHECK (customer_id=public.karixo_rls_user_id())';
    EXECUTE 'CREATE POLICY karixo_refunds_update_backend ON public.refunds FOR UPDATE TO karixo_backend_api USING (public.karixo_rls_finance_staff()) WITH CHECK (public.karixo_rls_finance_staff())';
  END IF;
END
$backend$;
