// ─── LOCAL/TEST AUTH SCHEMA REPAIR ─────────────────────────────────────────
// The historical idempotent repair below remains available to local and test
// runs that exercise an incompletely migrated fixture. Production deliberately
// returns before executing any DDL: schema changes are release-only and use
// MIGRATION_DATABASE_URL, never the web process's DATABASE_URL. Production
// must fail visibly on schema drift rather than silently elevating runtime.

import { sql } from "drizzle-orm";
import { db } from "@/db";
import { safeServiceErrorCode } from "@/core/observability/error-code";

let ensured: Promise<void> | null = null;

/** Creates the `user_role` enum if it does not exist (idempotent). */
async function ensureUserRoleEnum(): Promise<void> {
  const res = await db.execute(sql`SELECT 1 FROM pg_type WHERE typname = 'user_role'`);
  if (res.rows.length === 0) {
    await db.execute(sql`CREATE TYPE "public"."user_role" AS ENUM(
      'guest','client','specialist','moderator','support_agent',
      'financial_manager','admin','super_admin'
    );`);
  }
}

/** Creates the `users` table if it does not exist (idempotent). */
async function ensureUsersTable(): Promise<void> {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "users" (
      "id" text PRIMARY KEY NOT NULL,
      "phone" varchar(15) NOT NULL,
      "email" varchar(255),
      "first_name" varchar(100),
      "last_name" varchar(100),
      "avatar_url" text,
      "role" "user_role" DEFAULT 'client' NOT NULL,
      "is_active" boolean DEFAULT true NOT NULL,
      "is_verified" boolean DEFAULT false NOT NULL,
      "last_login_at" timestamp with time zone,
      "phone_verified_at" timestamp with time zone,
      "email_verified_at" timestamp with time zone,
      "accepted_terms" boolean DEFAULT false NOT NULL,
      "terms_version" varchar(20),
      "terms_accepted_at" timestamp with time zone,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL,
      "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
      CONSTRAINT "users_phone_unique" UNIQUE("phone")
    );
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS "idx_users_phone" ON "users" ("phone");`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS "idx_users_role" ON "users" ("role");`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS "idx_users_created_at" ON "users" ("created_at");`);
}

/** Creates the `sessions` table if it does not exist (idempotent). */
async function ensureSessionsTable(): Promise<void> {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "sessions" (
      "id" text PRIMARY KEY NOT NULL,
      "user_id" text NOT NULL,
      "token_hash" varchar(64) NOT NULL,
      "expires_at" timestamp with time zone NOT NULL,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL,
      "last_used_at" timestamp with time zone DEFAULT now() NOT NULL,
      "revoked_at" timestamp with time zone,
      "ip_address" varchar(50),
      "user_agent" text
    );
  `);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS "idx_sessions_token_hash_unique" ON "sessions" ("token_hash");`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS "idx_sessions_user_id" ON "sessions" ("user_id");`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS "idx_sessions_expires_at" ON "sessions" ("expires_at");`);
  // FK is best-effort: the auth flow works regardless; it only adds cascade deletes.
  await db.execute(sql`ALTER TABLE "sessions" DROP CONSTRAINT IF EXISTS "sessions_user_id_users_id_fk"`);
  await db.execute(sql`ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk"
    FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade`);
}

/** Adds the terms columns when the users table pre-exists without them. */
async function ensureTermsColumns(): Promise<void> {
  await db.execute(
    sql`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "accepted_terms" boolean DEFAULT false NOT NULL`
  );
  await db.execute(
    sql`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "terms_version" varchar(20)`
  );
  await db.execute(
    sql`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "terms_accepted_at" timestamp with time zone`
  );
}

/** Account-lifecycle columns used by session / OTP blockers. */
async function ensureAccountLifecycleColumns(): Promise<void> {
  await db.execute(sql`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "deleted_at" timestamp with time zone`);
  await db.execute(sql`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "suspended_at" timestamp with time zone`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS "idx_users_deleted_at" ON "users" ("deleted_at")`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS "idx_users_suspended_at" ON "users" ("suspended_at")`);
}

/**
 * Username + password credentials for organizational accounts (migration 0036).
 *
 * Staff login reads/writes these columns on every attempt, so a drifted
 * database (migration not applied at deploy time) would otherwise 500 the whole
 * staff entry. Idempotent and non-destructive: existing rows keep
 * `username = NULL` (public accounts) and cannot accidentally match a login.
 */
async function ensureStaffCredentialColumns(): Promise<void> {
  await db.execute(sql`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "username" varchar(32)`);
  await db.execute(
    sql`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "must_change_password" boolean NOT NULL DEFAULT false`
  );
  await db.execute(
    sql`CREATE UNIQUE INDEX IF NOT EXISTS "idx_users_username_unique" ON "users" ("username")`
  );
  await db.execute(
    sql`CREATE INDEX IF NOT EXISTS "idx_users_staff_login" ON "users" ("role", "is_active")`
  );

  // `system_users` is created by the RBAC migrations; link it when it exists.
  await db
    .execute(sql`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name = 'system_users'
        ) THEN
          ALTER TABLE "system_users" ADD COLUMN IF NOT EXISTS "user_id" text;
          CREATE UNIQUE INDEX IF NOT EXISTS "idx_system_users_user_id_unique"
            ON "system_users" ("user_id");
        END IF;
      END $$
    `)
    .catch(() => undefined);
}

/** HMAC-backed OTP challenges. Idempotent on both fresh and drifted databases. */
async function ensureOtpChallengesTable(): Promise<void> {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "otp_challenges" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "phone" varchar(15) NOT NULL,
      "code_hash" varchar(64) NOT NULL,
      "purpose" varchar(30) NOT NULL DEFAULT 'login',
      "expires_at" timestamp with time zone NOT NULL,
      "attempts" integer NOT NULL DEFAULT 0,
      "max_attempts" integer NOT NULL DEFAULT 5,
      "consumed_at" timestamp with time zone,
      "locked_until" timestamp with time zone,
      "created_at" timestamp with time zone NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`ALTER TABLE "otp_challenges" ADD COLUMN IF NOT EXISTS "code_hash" varchar(64)`);
  await db.execute(sql`DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='otp_challenges' AND column_name='code') THEN
    UPDATE public.otp_challenges SET consumed_at=COALESCE(consumed_at,now()) WHERE code IS NOT NULL;
    ALTER TABLE public.otp_challenges DROP COLUMN code;
  END IF; END $$`);
  await db.execute(sql`
    UPDATE "otp_challenges"
    SET consumed_at = COALESCE(consumed_at, now()),
        code_hash = COALESCE(code_hash, 'invalidated')
    WHERE code_hash IS NULL
  `);
  // NOT NULL only after every row has a digest — skip if the column is already constrained.
  await db.execute(sql`
    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'otp_challenges'
          AND column_name = 'code_hash' AND is_nullable = 'YES'
      ) THEN
        ALTER TABLE "otp_challenges" ALTER COLUMN "code_hash" SET NOT NULL;
      END IF;
    END $$
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS "idx_otp_challenges_phone" ON "otp_challenges" ("phone")`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS "idx_otp_challenges_expires_at" ON "otp_challenges" ("expires_at")`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS "idx_otp_challenges_phone_active" ON "otp_challenges" ("phone", "expires_at")`);
}

async function ensureUserAuthCredentialsTable(): Promise<void> {
  await db.execute(sql`CREATE TABLE IF NOT EXISTS public.user_auth_credentials (
    user_id text PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
    password_hash varchar(255), password_updated_at timestamptz,
    failed_login_attempts integer NOT NULL DEFAULT 0, locked_until timestamptz,
    updated_at timestamptz NOT NULL DEFAULT now())`);
}

async function ensureStoredFilesTable(): Promise<void> {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "stored_files" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "owner_user_id" text NOT NULL,
      "bucket" varchar(40) NOT NULL,
      "object_key" text NOT NULL,
      "folder" varchar(40) NOT NULL,
      "content_type" varchar(100) NOT NULL,
      "byte_size" integer NOT NULL,
      "visibility" varchar(20) NOT NULL DEFAULT 'private',
      "created_at" timestamp with time zone NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS "idx_stored_files_object_key_unique" ON "stored_files" ("object_key")`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS "idx_stored_files_owner_user_id" ON "stored_files" ("owner_user_id")`);
}

async function ensureRateLimitBucketsTable(): Promise<void> {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "rate_limit_buckets" (
      "bucket_key" text PRIMARY KEY,
      "window_start" timestamp with time zone NOT NULL,
      "hit_count" integer NOT NULL DEFAULT 0,
      "updated_at" timestamp with time zone NOT NULL DEFAULT now()
    )
  `);
}

/** Creates the `agent_audit_logs` table if it does not exist (idempotent). */
async function ensureAgentAuditLogsTable(): Promise<void> {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "agent_audit_logs" (
      "id" text PRIMARY KEY NOT NULL,
      "action_type" varchar(50) NOT NULL,
      "user_id" text,
      "entity_type" varchar(50),
      "entity_id" text,
      "input_summary" text NOT NULL,
      "output_summary" text NOT NULL,
      "reasoning" text,
      "confidence_score" integer DEFAULT 90 NOT NULL,
      "status" varchar(30) DEFAULT 'auto_executed' NOT NULL,
      "reviewed_by" text,
      "review_note" text,
      "metadata" jsonb DEFAULT '{}'::jsonb,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL,
      "updated_at" timestamp with time zone DEFAULT now() NOT NULL
    );
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS "idx_agent_audit_action_type" ON "agent_audit_logs" ("action_type");`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS "idx_agent_audit_status" ON "agent_audit_logs" ("status");`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS "idx_agent_audit_created_at" ON "agent_audit_logs" ("created_at");`);
}

/** Sensitive-action step-up assurance (Phase 7). Idempotent. */
async function ensureStepUpTable(): Promise<void> {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "auth_step_ups" (
      "id" text PRIMARY KEY NOT NULL,
      "user_id" text NOT NULL,
      "method" varchar(20) NOT NULL,
      "assurance" varchar(20) NOT NULL,
      "expires_at" timestamp with time zone NOT NULL,
      "ip_address" varchar(50),
      "user_agent" text,
      "created_at" timestamp with time zone NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS "idx_auth_step_ups_user_active" ON "auth_step_ups" ("user_id", "expires_at")`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS "idx_auth_step_ups_expires_at" ON "auth_step_ups" ("expires_at")`);
}

/** WebAuthn/passkey storage (Phase 5). Idempotent; FK is best-effort. */
async function ensureWebAuthnTables(): Promise<void> {
  await db.execute(sql`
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
    )
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS "idx_user_webauthn_credentials_user_id" ON "user_webauthn_credentials" ("user_id")`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS "idx_user_webauthn_credentials_user_active" ON "user_webauthn_credentials" ("user_id", "revoked_at")`);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "webauthn_challenges" (
      "id" text PRIMARY KEY NOT NULL,
      "challenge_hash" varchar(64) NOT NULL,
      "user_id" text,
      "purpose" varchar(30) NOT NULL DEFAULT 'register',
      "expires_at" timestamp with time zone NOT NULL,
      "consumed_at" timestamp with time zone,
      "created_at" timestamp with time zone NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS "idx_webauthn_challenges_hash" ON "webauthn_challenges" ("challenge_hash")`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS "idx_webauthn_challenges_user" ON "webauthn_challenges" ("user_id")`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS "idx_webauthn_challenges_expires_at" ON "webauthn_challenges" ("expires_at")`);
}

async function applyAuthSchema(): Promise<void> {
  // Order matters: the enum must exist before the users table references it.
  await ensureUserRoleEnum();
  await ensureUsersTable();
  await ensureSessionsTable();
  await ensureTermsColumns();
  await ensureStaffCredentialColumns();
  await ensureUserAuthCredentialsTable();
  await ensureAgentAuditLogsTable();
  await ensureWebAuthnTables();
  await ensureStepUpTable();
}

/**
 * Ensures the auth-critical schema exists and has the columns the auth flow
 * reads/writes. Cached per instance; retried on the next request if it ever
 * fails. Never throws.
 */
export async function ensureAuthSchema(): Promise<void> {
  // Production schema changes belong to the separately credentialed release
  // migration. Never let an auth request run DDL under DATABASE_URL.
  if (process.env.NODE_ENV === "production") return;
  // The managed release is an independently checked catalog. The runtime
  // role must not be able to repair or lock the schema on an auth request.
  if (process.env.KARIXO_MANAGED_RUNTIME === "true") return;
  if (!ensured) {
    ensured = applyAuthSchema().catch((err) => {
      // Allow a retry on the next request instead of caching the failure.
      ensured = null;
      console.error(
        "[auth-schema] self-heal failed:",
        { code: safeServiceErrorCode(err) }
      );
    });
  }
  await ensured;
}
