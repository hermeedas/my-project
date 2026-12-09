-- Preserve the displayed validity with each historical line. No price or
-- payment state is inferred or changed when upgrading from 0058.
ALTER TABLE identity_invoice_items ADD COLUMN tariff_valid_until timestamptz;
UPDATE identity_invoice_items l SET tariff_valid_until=t.valid_until FROM identity_tariffs t WHERE t.id=l.tariff_id;
ALTER TABLE identity_invoice_items ALTER COLUMN tariff_valid_until SET NOT NULL;
--> statement-breakpoint
CREATE FUNCTION identity_billing_lock_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME='identity_tariffs' THEN
    IF NEW IS DISTINCT FROM OLD THEN
      RAISE EXCEPTION 'publish a new identity tariff version' USING ERRCODE='check_violation';
    END IF;
  ELSIF TG_TABLE_NAME='identity_invoices' THEN
    IF ROW(NEW.total,NEW.currency,NEW.calculated_at,NEW.terms_version,NEW.policy_version,NEW.profile_version,NEW.claim_fingerprint)
      IS DISTINCT FROM ROW(OLD.total,OLD.currency,OLD.calculated_at,OLD.terms_version,OLD.policy_version,OLD.profile_version,OLD.claim_fingerprint)
      OR (OLD.consented_at IS NOT NULL AND NEW.consented_at IS DISTINCT FROM OLD.consented_at) THEN
      RAISE EXCEPTION 'identity invoice snapshot is immutable' USING ERRCODE='check_violation';
    END IF;
  ELSE
    IF ROW(NEW.invoice_id,NEW.operation,NEW.tariff_id,NEW.tariff_version,NEW.label,NEW.unit_amount,NEW.quantity,NEW.failed_charge,NEW.tariff_valid_until)
      IS DISTINCT FROM ROW(OLD.invoice_id,OLD.operation,OLD.tariff_id,OLD.tariff_version,OLD.label,OLD.unit_amount,OLD.quantity,OLD.failed_charge,OLD.tariff_valid_until) THEN
      RAISE EXCEPTION 'identity invoice line snapshot is immutable' USING ERRCODE='check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER identity_invoice_lock_snapshot BEFORE UPDATE ON identity_invoices FOR EACH ROW EXECUTE FUNCTION identity_billing_lock_snapshot();
CREATE TRIGGER identity_line_lock_snapshot BEFORE UPDATE ON identity_invoice_items FOR EACH ROW EXECUTE FUNCTION identity_billing_lock_snapshot();
CREATE TRIGGER identity_tariff_lock_version BEFORE UPDATE ON identity_tariffs FOR EACH ROW EXECUTE FUNCTION identity_billing_lock_snapshot();
