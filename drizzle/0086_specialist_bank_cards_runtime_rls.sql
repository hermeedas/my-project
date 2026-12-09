-- Bank destinations, IBANs, masked PANs and PAN hashes are private to the
-- specialist; finance staff may read them only for payout review.
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_specialist_bank_card_owner(p_specialist_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.specialist_profiles sp JOIN public.users u ON u.id=sp.user_id
    WHERE sp.id=p_specialist_id AND u.id=public.karixo_rls_user_id()
      AND u.role::text='specialist' AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL
  )
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_specialist_bank_card_owner(text) FROM PUBLIC,authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_specialist_bank_card_owner(text) TO karixo_runtime;--> statement-breakpoint
ALTER TABLE public.specialist_bank_cards ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_specialist_bank_cards_runtime_select ON public.specialist_bank_cards;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_specialist_bank_cards_runtime_insert ON public.specialist_bank_cards;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_specialist_bank_cards_runtime_update ON public.specialist_bank_cards;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_specialist_bank_cards_runtime_delete ON public.specialist_bank_cards;--> statement-breakpoint
CREATE POLICY karixo_specialist_bank_cards_runtime_select ON public.specialist_bank_cards FOR SELECT TO karixo_runtime
  USING (public.karixo_rls_specialist_bank_card_owner(specialist_id) OR public.karixo_rls_finance_staff());--> statement-breakpoint
CREATE POLICY karixo_specialist_bank_cards_runtime_insert ON public.specialist_bank_cards FOR INSERT TO karixo_runtime
  WITH CHECK (public.karixo_rls_specialist_bank_card_owner(specialist_id));--> statement-breakpoint
CREATE POLICY karixo_specialist_bank_cards_runtime_update ON public.specialist_bank_cards FOR UPDATE TO karixo_runtime
  USING (public.karixo_rls_specialist_bank_card_owner(specialist_id))
  WITH CHECK (public.karixo_rls_specialist_bank_card_owner(specialist_id));--> statement-breakpoint
CREATE POLICY karixo_specialist_bank_cards_runtime_delete ON public.specialist_bank_cards FOR DELETE TO karixo_runtime
  USING (public.karixo_rls_specialist_bank_card_owner(specialist_id));--> statement-breakpoint
REVOKE ALL ON TABLE public.specialist_bank_cards FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
GRANT SELECT ON TABLE public.specialist_bank_cards TO karixo_runtime;--> statement-breakpoint
GRANT INSERT (specialist_id,bank_name,card_holder_name,masked_pan,pan_hash,iban,verification_status,is_default,verified_at,created_at,updated_at)
  ON TABLE public.specialist_bank_cards TO karixo_runtime;--> statement-breakpoint
GRANT UPDATE (is_default,updated_at) ON TABLE public.specialist_bank_cards TO karixo_runtime;--> statement-breakpoint
GRANT DELETE ON TABLE public.specialist_bank_cards TO karixo_runtime;--> statement-breakpoint
DO $bank_cards_backend$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    REVOKE ALL ON TABLE public.specialist_bank_cards FROM karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_specialist_bank_card_owner(text) TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_finance_staff() TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_user_id() TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_set_user_identity(text,bigint,uuid,bigint,text) TO karixo_backend_api;
    GRANT SELECT ON TABLE public.specialist_bank_cards TO karixo_backend_api;
    GRANT INSERT (specialist_id,bank_name,card_holder_name,masked_pan,pan_hash,iban,verification_status,is_default,verified_at,created_at,updated_at)
      ON TABLE public.specialist_bank_cards TO karixo_backend_api;
    GRANT UPDATE (is_default,updated_at) ON TABLE public.specialist_bank_cards TO karixo_backend_api;
    GRANT DELETE ON TABLE public.specialist_bank_cards TO karixo_backend_api;
    EXECUTE 'CREATE POLICY karixo_specialist_bank_cards_backend_select ON public.specialist_bank_cards FOR SELECT TO karixo_backend_api USING (public.karixo_rls_specialist_bank_card_owner(specialist_id) OR public.karixo_rls_finance_staff())';
    EXECUTE 'CREATE POLICY karixo_specialist_bank_cards_backend_insert ON public.specialist_bank_cards FOR INSERT TO karixo_backend_api WITH CHECK (public.karixo_rls_specialist_bank_card_owner(specialist_id))';
    EXECUTE 'CREATE POLICY karixo_specialist_bank_cards_backend_update ON public.specialist_bank_cards FOR UPDATE TO karixo_backend_api USING (public.karixo_rls_specialist_bank_card_owner(specialist_id)) WITH CHECK (public.karixo_rls_specialist_bank_card_owner(specialist_id))';
    EXECUTE 'CREATE POLICY karixo_specialist_bank_cards_backend_delete ON public.specialist_bank_cards FOR DELETE TO karixo_backend_api USING (public.karixo_rls_specialist_bank_card_owner(specialist_id))';
  END IF;
END
$bank_cards_backend$;
