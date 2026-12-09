-- ─── WEB AUTHN / PASSKEY STORAGE ────────────────────────────────────────────
-- Phase 5 security slice. Admin / Super Admin can use platform passkeys.
-- Only public keys + opaque credential ids are persisted. Challenges are
-- ephemeral (5-minute TTL), single-use, and only a SHA-256 digest is stored.

CREATE TABLE IF NOT EXISTS "user_webauthn_credentials" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL,
  "public_key" text NOT NULL,
  "counter" integer NOT NULL DEFAULT 0,
  "transports" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "device_type" varchar(30) NOT NULL DEFAULT 'singleDevice',
  "backed_up" boolean NOT NULL DEFAULT false,
  "name" varchar(100),
  "revoked_at" timestamp with time zone,
  "last_used_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "idx_user_webauthn_credentials_user_id"
  ON "user_webauthn_credentials" ("user_id");
CREATE INDEX IF NOT EXISTS "idx_user_webauthn_credentials_user_active"
  ON "user_webauthn_credentials" ("user_id", "revoked_at");

CREATE TABLE IF NOT EXISTS "webauthn_challenges" (
  "id" text PRIMARY KEY NOT NULL,
  "challenge_hash" varchar(64) NOT NULL,
  "user_id" text,
  "purpose" varchar(30) NOT NULL DEFAULT 'register',
  "expires_at" timestamp with time zone NOT NULL,
  "consumed_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "idx_webauthn_challenges_hash"
  ON "webauthn_challenges" ("challenge_hash");
CREATE INDEX IF NOT EXISTS "idx_webauthn_challenges_user"
  ON "webauthn_challenges" ("user_id");
CREATE INDEX IF NOT EXISTS "idx_webauthn_challenges_expires_at"
  ON "webauthn_challenges" ("expires_at");
