-- Saved payment-method metadata is personal financial data. Keep every
-- read/write tied to the verified account and constrain updates to defaults.
--> statement-breakpoint
ALTER TABLE public.payment_methods ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_payment_methods_runtime_select ON public.payment_methods;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_payment_methods_runtime_insert ON public.payment_methods;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_payment_methods_runtime_update ON public.payment_methods;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_payment_methods_runtime_delete ON public.payment_methods;--> statement-breakpoint
CREATE POLICY karixo_payment_methods_runtime_select ON public.payment_methods FOR SELECT TO karixo_runtime
  USING (user_id=public.karixo_rls_user_id());--> statement-breakpoint
CREATE POLICY karixo_payment_methods_runtime_insert ON public.payment_methods FOR INSERT TO karixo_runtime
  WITH CHECK (user_id=public.karixo_rls_user_id());--> statement-breakpoint
CREATE POLICY karixo_payment_methods_runtime_update ON public.payment_methods FOR UPDATE TO karixo_runtime
  USING (user_id=public.karixo_rls_user_id()) WITH CHECK (user_id=public.karixo_rls_user_id());--> statement-breakpoint
CREATE POLICY karixo_payment_methods_runtime_delete ON public.payment_methods FOR DELETE TO karixo_runtime
  USING (user_id=public.karixo_rls_user_id());--> statement-breakpoint
REVOKE ALL ON TABLE public.payment_methods FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
GRANT SELECT ON TABLE public.payment_methods TO karixo_runtime;--> statement-breakpoint
GRANT INSERT (user_id,bank_name,card_holder_name,masked_pan,pan_hash,verification_status,is_default,created_at,updated_at)
  ON TABLE public.payment_methods TO karixo_runtime;--> statement-breakpoint
GRANT UPDATE (is_default,updated_at) ON TABLE public.payment_methods TO karixo_runtime;--> statement-breakpoint
GRANT DELETE ON TABLE public.payment_methods TO karixo_runtime;--> statement-breakpoint
DO $payment_methods_backend$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    REVOKE ALL ON TABLE public.payment_methods FROM karixo_backend_api;
    GRANT SELECT ON TABLE public.payment_methods TO karixo_backend_api;
    GRANT INSERT (user_id,bank_name,card_holder_name,masked_pan,pan_hash,verification_status,is_default,created_at,updated_at)
      ON TABLE public.payment_methods TO karixo_backend_api;
    GRANT UPDATE (is_default,updated_at) ON TABLE public.payment_methods TO karixo_backend_api;
    GRANT DELETE ON TABLE public.payment_methods TO karixo_backend_api;
    EXECUTE 'CREATE POLICY karixo_payment_methods_backend_select ON public.payment_methods FOR SELECT TO karixo_backend_api USING (user_id=public.karixo_rls_user_id())';
    EXECUTE 'CREATE POLICY karixo_payment_methods_backend_insert ON public.payment_methods FOR INSERT TO karixo_backend_api WITH CHECK (user_id=public.karixo_rls_user_id())';
    EXECUTE 'CREATE POLICY karixo_payment_methods_backend_update ON public.payment_methods FOR UPDATE TO karixo_backend_api USING (user_id=public.karixo_rls_user_id()) WITH CHECK (user_id=public.karixo_rls_user_id())';
    EXECUTE 'CREATE POLICY karixo_payment_methods_backend_delete ON public.payment_methods FOR DELETE TO karixo_backend_api USING (user_id=public.karixo_rls_user_id())';
  END IF;
END
$payment_methods_backend$;
