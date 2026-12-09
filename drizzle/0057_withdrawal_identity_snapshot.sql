-- Do not backfill: past requests did not bind an identity/account proof.
ALTER TABLE public.settlements ADD COLUMN identity_payout_snapshot jsonb;
--> statement-breakpoint
ALTER TABLE public.specialist_bank_cards ADD COLUMN destination_revision integer NOT NULL DEFAULT 1;
--> statement-breakpoint
CREATE FUNCTION public.karixo_bump_destination_revision() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  NEW.destination_revision := OLD.destination_revision;
  IF (OLD.specialist_id, OLD.iban, OLD.pan_hash, OLD.card_holder_name, OLD.bank_name, OLD.verification_status, OLD.verified_at)
     IS DISTINCT FROM
     (NEW.specialist_id, NEW.iban, NEW.pan_hash, NEW.card_holder_name, NEW.bank_name, NEW.verification_status, NEW.verified_at) THEN
    NEW.destination_revision := OLD.destination_revision + 1;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER karixo_bump_destination_revision BEFORE UPDATE ON public.specialist_bank_cards
  FOR EACH ROW EXECUTE FUNCTION public.karixo_bump_destination_revision();
