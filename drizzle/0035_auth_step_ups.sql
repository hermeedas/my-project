-- ─── SENSITIVE ACTION STEP-UP ASSURANCE ────────────────────────────────────
-- Phase 7. Server-enforced freshness for sensitive admin/financial actions.
-- A fresh row means "this user re-authenticated with a second factor recently".

CREATE TABLE IF NOT EXISTS "auth_step_ups" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL,
  "method" varchar(20) NOT NULL,
  "assurance" varchar(20) NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "ip_address" varchar(50),
  "user_agent" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "idx_auth_step_ups_user_active"
  ON "auth_step_ups" ("user_id", "expires_at");
CREATE INDEX IF NOT EXISTS "idx_auth_step_ups_expires_at"
  ON "auth_step_ups" ("expires_at");
