-- ─── SERVICE-LEVEL QUALIFICATION ───────────────────────────────────────────
-- Identity verification (specialist_profiles.verification_status) is the entry
-- gate ("who you are"). This table is the atomic unit of "what a specialist may
-- do": one row per (specialist_id, service_id) with its own status, evidence
-- path, review trail and (for licensed services) expiry.
--
-- Statuses:
--   pending          evidence submitted, awaiting admin review
--   approved         qualified for this service
--   rejected         evidence reviewed and declined (review_note explains why)
--   suspended        previously approved, now blocked (fraud/expiry/incident)
--   review_required  insufficient data — honest default for legacy rows
-- Paths:
--   documented  official documents / certificates / license
--   experiential  work history, portfolio, references, order history
--   legacy      imported from pre-existing specialist_services claims
--   auto        server-computed (identity-approved + LOW risk)

DO $$ BEGIN
  CREATE TYPE "public"."service_qualification_status" AS ENUM('pending', 'approved', 'rejected', 'suspended', 'review_required');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE "public"."qualification_path" AS ENUM('documented', 'experiential', 'legacy', 'auto');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

CREATE TABLE IF NOT EXISTS "specialist_service_qualifications" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "specialist_id" text NOT NULL,
  "service_id" text NOT NULL,
  "status" "service_qualification_status" DEFAULT 'pending' NOT NULL,
  "path" "qualification_path" DEFAULT 'legacy' NOT NULL,
  "evidence_summary" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "review_note" text,
  "reviewed_by" text,
  "reviewed_at" timestamp with time zone,
  "expires_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

ALTER TABLE "specialist_service_qualifications" ADD CONSTRAINT "ssq_specialist_id_specialist_profiles_id_fk" FOREIGN KEY ("specialist_id") REFERENCES "public"."specialist_profiles"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint

ALTER TABLE "specialist_service_qualifications" ADD CONSTRAINT "ssq_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint

ALTER TABLE "specialist_service_qualifications" ADD CONSTRAINT "ssq_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "idx_ssq_specialist_service_unique" ON "specialist_service_qualifications" USING btree ("specialist_id", "service_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_ssq_specialist_id" ON "specialist_service_qualifications" USING btree ("specialist_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_ssq_service_id" ON "specialist_service_qualifications" USING btree ("service_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_ssq_status" ON "specialist_service_qualifications" USING btree ("status");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_ssq_reviewed_by" ON "specialist_service_qualifications" USING btree ("reviewed_by");
--> statement-breakpoint

-- ─── BACKFILL — never a blind approve/reject ────────────────────────────────
-- Every pre-existing specialist_services claim becomes review_required/legacy:
-- the honest "insufficient data" state. The seed/engine may later refine LOW
-- risk + identity-approved specialists to approved (path auto) — server-side,
-- deterministically, never randomly.
INSERT INTO "specialist_service_qualifications" ("specialist_id", "service_id", "status", "path")
SELECT "specialist_id", "service_id", 'review_required', 'legacy'
FROM "specialist_services"
ON CONFLICT DO NOTHING;
