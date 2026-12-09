-- ─── USERNAME + PASSWORD AUTHENTICATION FOR STAFF (0036) ────────────────────
-- Organizational accounts (moderator / support_agent / financial_manager /
-- admin / super_admin) stop using phone + OTP as their only credential and get
-- a dedicated username + password credential pair.
--
-- Design notes:
--   * `users` stays the single authentication subject. Every existing session,
--     foreign key, permission lookup and page guard already keys off `users.id`,
--     so the credential lives here instead of in `system_users`. That avoids a
--     second identity system that could drift out of sync.
--   * `password_hash` already exists on `users` and was never written. It now
--     stores a scrypt verifier (see src/core/security/password.ts):
--         scrypt$1$<N>$<r>$<p>$<base64 salt>$<base64 key>
--     A plaintext password is never stored, logged or returned.
--   * `username` is NULL for every public account (clients/specialists keep
--     phone + OTP) and unique when present — UNIQUE allows multiple NULLs in
--     Postgres, so the public table is unaffected.
--   * `system_users.user_id` links the organizational profile (status, audit
--     target, role assignment) to the identity row, so disabling or resetting a
--     staff member in the panel actually takes effect at login.
--
-- Every statement is idempotent: this file is safe to re-run.

ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "username" varchar(32);
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "password_updated_at" timestamp with time zone;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "failed_login_attempts" integer NOT NULL DEFAULT 0;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "locked_until" timestamp with time zone;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "must_change_password" boolean NOT NULL DEFAULT false;

CREATE UNIQUE INDEX IF NOT EXISTS "idx_users_username_unique" ON "users" ("username");

-- Case-insensitive lookups are unnecessary (usernames are stored lower-cased by
-- normalizeUsername), but this index keeps the admin search fast as staff grow.
CREATE INDEX IF NOT EXISTS "idx_users_staff_login" ON "users" ("role", "is_active");

-- Link organizational profiles to their identity row. Guarded so the migration
-- still succeeds on databases where the RBAC tables were never created.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'system_users'
  ) THEN
    ALTER TABLE "system_users" ADD COLUMN IF NOT EXISTS "user_id" text;
    CREATE UNIQUE INDEX IF NOT EXISTS "idx_system_users_user_id_unique"
      ON "system_users" ("user_id");
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = 'system_users_user_id_users_id_fk'
    ) THEN
      ALTER TABLE "system_users"
        ADD CONSTRAINT "system_users_user_id_users_id_fk"
        FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE SET NULL;
    END IF;
  END IF;
END $$;
