-- KARIXO Migration 0027: account recovery codes + staff TOTP (P10)
-- Additive, idempotent. No financial tables, no data migration.
--
-- 1) recovery_codes — single-use backup codes for OTP phone login. Only HMAC
--    digests are stored (never plaintext); single-use is enforced by an
--    atomic UPDATE ... WHERE used_at IS NULL RETURNING claim.
-- 2) totp_secrets — one row per enrolled user. The TOTP secret is encrypted
--    at rest with a key derived from OTP_HMAC_SECRET (see src/services/otp/
--    totp.ts); the row only stores the ciphertext + enrollment metadata.
--    Enrollment is PENDING (enabled_at NULL) until the first valid TOTP code
--    is verified — `enabled_at` has no default and is nullable so a fresh
--    enrollment can never be mistaken for an active one.
--    Enrolled staff members are required to present a TOTP code at login
--    (fail-closed, no OTP-only fallback for an enrolled user).

--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "recovery_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL REFERENCES "users"("id") ON DELETE cascade,
	"code_hash" varchar(64) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "idx_recovery_codes_hash_unique"
	ON "recovery_codes" USING btree ("code_hash");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_recovery_codes_user"
	ON "recovery_codes" USING btree ("user_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "totp_secrets" (
	"user_id" text PRIMARY KEY NOT NULL REFERENCES "users"("id") ON DELETE cascade,
	"secret_encrypted" text NOT NULL,
	"enabled_at" timestamp with time zone,
	"last_verified_at" timestamp with time zone
);
