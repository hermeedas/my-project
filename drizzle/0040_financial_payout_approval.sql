ALTER TABLE "settlements"
  ADD COLUMN IF NOT EXISTS "approved_by" text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'settlements_approved_by_users_id_fk'
  ) THEN
    ALTER TABLE "settlements"
      ADD CONSTRAINT "settlements_approved_by_users_id_fk"
      FOREIGN KEY ("approved_by") REFERENCES "users"("id") ON DELETE SET NULL;
  END IF;
END $$;
