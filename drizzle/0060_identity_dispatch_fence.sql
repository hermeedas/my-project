-- A role round trip must not revive an old subject authorization. Existing
-- invoices deliberately have NULL: payment may be reconciled, but no KYC
-- dispatch or new checkout is authorized by an inferred role snapshot.
ALTER TABLE users ADD COLUMN identity_role_epoch integer NOT NULL DEFAULT 0;
ALTER TABLE identity_invoices ADD COLUMN subject_role_epoch integer, ADD COLUMN verify_claim uuid;
--> statement-breakpoint
CREATE FUNCTION identity_advance_role_epoch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.identity_role_epoch := OLD.identity_role_epoch + CASE WHEN NEW.role IS DISTINCT FROM OLD.role THEN 1 ELSE 0 END;
  RETURN NEW;
END $$;
CREATE TRIGGER identity_advance_role_epoch BEFORE UPDATE OF role,identity_role_epoch ON users
  FOR EACH ROW EXECUTE FUNCTION identity_advance_role_epoch();
--> statement-breakpoint
CREATE FUNCTION identity_freeze_subject_epoch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.subject_role_epoch IS DISTINCT FROM OLD.subject_role_epoch THEN
    RAISE EXCEPTION 'identity subject snapshot is immutable' USING ERRCODE='check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER identity_freeze_subject_epoch BEFORE UPDATE OF subject_role_epoch ON identity_invoices
  FOR EACH ROW EXECUTE FUNCTION identity_freeze_subject_epoch();
