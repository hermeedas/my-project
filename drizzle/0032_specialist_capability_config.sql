-- ─── SPECIALIST CAPABILITY ENGINE — PHASE 1 (ADDITIVE) ─────────────────────
-- Schema support for the central specialist capability engine. Everything here
-- is additive: no column is dropped or retyped, no enum value is removed, no
-- existing row changes meaning, and no new taxonomy is introduced.
--
--   1. `booking_service_category` gains the three service-specific workflow
--      values (project / shift / multi_day) that the target architecture needs
--      for hourly vs project vs appointment vs multi-day vs shift services.
--   2. `specialist_profiles.onboarding_state` — resumable onboarding progress.
--      UX/PROGRESS ONLY. It is explicitly never an authorization source: every
--      capability is resolved from identity + qualification + tier state, so
--      editing this column can grant nothing.
--   3. `verification_documents.document_type` gets a CHECK constraint so junk
--      types are rejected by the database instead of accumulating silently. The
--      column stays varchar(50). Added NOT VALID: existing rows are not
--      rescanned, so a legacy row with an unexpected type cannot fail a deploy.
--      Run `ALTER TABLE ... VALIDATE CONSTRAINT` once the data has been audited.
--
-- The DERIVED BACKFILL of `service_booking_configs.service_category` /
-- `.booking_mode` is NOT in this file. The derivation lives in TypeScript
-- (`src/db/service-workflow.ts`) over the canonical taxonomy + risk classifier;
-- re-implementing it in SQL would create exactly the second source of truth
-- this migration set exists to remove. `scripts/sync-service-workflow.mjs`
-- applies it idempotently and `scripts/migrate.mjs` runs it after this file.

-- ── 1. Service-specific workflow categories (H-5) ──────────────────────────
ALTER TYPE "public"."booking_service_category" ADD VALUE IF NOT EXISTS 'project' BEFORE 'no_booking';
--> statement-breakpoint
ALTER TYPE "public"."booking_service_category" ADD VALUE IF NOT EXISTS 'shift' BEFORE 'no_booking';
--> statement-breakpoint
ALTER TYPE "public"."booking_service_category" ADD VALUE IF NOT EXISTS 'multi_day' BEFORE 'no_booking';
--> statement-breakpoint

-- ── 2. Resumable onboarding progress (H-3) ─────────────────────────────────
-- Shape (all keys optional; `{}` means "infer from existing data", so legacy
-- specialists are never forced back through onboarding):
--   {
--     "step": "identity" | "services" | "documents" | "complete",
--     "completedSteps": string[],
--     "serviceSelectedAt": ISO-8601 string,
--     "dismissedAt": ISO-8601 string
--   }
ALTER TABLE "specialist_profiles" ADD COLUMN IF NOT EXISTS "onboarding_state" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint

COMMENT ON COLUMN "specialist_profiles"."onboarding_state" IS
  'Resumable onboarding progress {step, completedSteps[], serviceSelectedAt, dismissedAt}. UX ONLY — never an authorization source; capabilities resolve from identity + service qualification + booking tier.';
--> statement-breakpoint

-- ── 3. Document-type integrity (H-2) ───────────────────────────────────────
-- Mirrors DOCUMENT_TYPES in src/db/service-requirements.ts, which is the same
-- list the upload endpoint validates against and the verification form renders.
-- The schema comment on this column used to advertise `business` and `portfolio`
-- types that no route accepted; they are deliberately excluded.
ALTER TABLE "verification_documents" DROP CONSTRAINT IF EXISTS "verification_documents_document_type_check";
--> statement-breakpoint

ALTER TABLE "verification_documents"
  ADD CONSTRAINT "verification_documents_document_type_check"
  CHECK ("document_type" IN ('national_card', 'selfie', 'license', 'certificate'))
  NOT VALID;
--> statement-breakpoint

-- No new index is required: the capability resolver reads a specialist's
-- config rows through the existing idx_service_booking_configs_specialist_id.
