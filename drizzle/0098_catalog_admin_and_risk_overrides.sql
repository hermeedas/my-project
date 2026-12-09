-- ─── CATALOG ADMIN AUTHORITY + RISK OVERRIDES ─────────────────────────────
-- Decision (owner-approved): for the specialist selection path and the admin
-- panel, PostgreSQL is the source of truth for the service catalog. The code
-- file src/db/taxonomy.ts remains the initial seed ONLY; nothing it contains
-- is treated as an independent, contradictory runtime reference.
--
-- This migration adds the two tables that make that safe:
--
--   service_risk_overrides     — the ONLY place admin decides (or corrects)
--                                the risk profile of a service. Seeded
--                                taxonomy services keep the deterministic
--                                classifier (src/db/service-risk.ts) unless an
--                                override row exists; services created through
--                                the admin API REQUIRE such a row, so a new
--                                specialty can never enter the system with a
--                                guessed risk level. Overrides never rewrite
--                                qualification history — they govern future
--                                evaluations and display, not past decisions.
--
--   specialist_skills_unmapped — preservation table for legacy free-text
--                                `specialist_profiles.skills` entries that
--                                the deterministic migration could not map to
--                                a canonical service. Nothing is deleted and
--                                nothing is guessed; an admin maps or
--                                discards each row explicitly.
--
-- No existing column is altered. Fully backward compatible.

CREATE TABLE IF NOT EXISTS "service_risk_overrides" (
  "service_id" text PRIMARY KEY,
  "risk_level" varchar(10) NOT NULL,
  "requires_license" boolean NOT NULL DEFAULT false,
  "reason_fa" text NOT NULL,
  "created_by" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "service_risk_overrides_risk_level_check"
    CHECK ("risk_level" IN ('LOW','MEDIUM','HIGH','CRITICAL')),
  CONSTRAINT "service_risk_overrides_reason_nonempty_check"
    CHECK (length(btrim("reason_fa")) > 0)
);
--> statement-breakpoint

ALTER TABLE "service_risk_overrides" ADD CONSTRAINT "sro_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint

ALTER TABLE "service_risk_overrides" ADD CONSTRAINT "sro_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_service_risk_overrides_risk_level" ON "service_risk_overrides" USING btree ("risk_level");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_service_risk_overrides_created_by" ON "service_risk_overrides" USING btree ("created_by");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "specialist_skills_unmapped" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "specialist_id" text NOT NULL,
  "raw_skill" text NOT NULL,
  "status" varchar(20) NOT NULL DEFAULT 'unmapped',
  "mapped_service_id" text,
  "review_note" text,
  "reviewed_by" text,
  "reviewed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "specialist_skills_unmapped_status_check"
    CHECK ("status" IN ('unmapped','mapped','discarded')),
  CONSTRAINT "specialist_skills_unmapped_raw_nonempty_check"
    CHECK (length(btrim("raw_skill")) > 0)
);
--> statement-breakpoint

ALTER TABLE "specialist_skills_unmapped" ADD CONSTRAINT "ssu_specialist_id_specialist_profiles_id_fk" FOREIGN KEY ("specialist_id") REFERENCES "public"."specialist_profiles"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint

ALTER TABLE "specialist_skills_unmapped" ADD CONSTRAINT "ssu_mapped_service_id_services_id_fk" FOREIGN KEY ("mapped_service_id") REFERENCES "public"."services"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint

ALTER TABLE "specialist_skills_unmapped" ADD CONSTRAINT "ssu_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "idx_specialist_skills_unmapped_unique" ON "specialist_skills_unmapped" USING btree ("specialist_id", "raw_skill");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_specialist_skills_unmapped_status" ON "specialist_skills_unmapped" USING btree ("status");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_specialist_skills_unmapped_mapped_service_id" ON "specialist_skills_unmapped" USING btree ("mapped_service_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_specialist_skills_unmapped_reviewed_by" ON "specialist_skills_unmapped" USING btree ("reviewed_by");
--> statement-breakpoint

-- A canonical service id derives deterministically from the slug
-- (svc_<slug with '-'→'_'>). Slugs must therefore stay unique so an admin
-- cannot mint two services that collapse to the same id. Guarded: only add
-- the constraint when existing data is clean (never silently rewrite).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "services" GROUP BY "slug" HAVING count(*) > 1
  ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS "idx_services_slug_unique" ON "services" USING btree ("slug");
  END IF;
END $$;
--> statement-breakpoint

-- RLS: these are management tables. Runtime access goes through the existing
-- server roles (same contract as specialist_service_qualifications in 0031).
ALTER TABLE "service_risk_overrides" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "specialist_skills_unmapped" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
--> statement-breakpoint
-- Same contract as public.categories / public.services (0062): runtime role
-- is fully usable inside the application and every admin mutation is guarded
-- by app-layer RBAC (requireStaffAccess("admin.services.manage")). The
-- tables carry no user PII beyond a specialist id reference.
DROP POLICY IF EXISTS karixo_runtime_access ON public.service_risk_overrides;
CREATE POLICY karixo_runtime_access ON public.service_risk_overrides TO karixo_runtime
  USING (true) WITH CHECK (true);--> statement-breakpoint
DROP POLICY IF EXISTS karixo_runtime_access ON public.specialist_skills_unmapped;
CREATE POLICY karixo_runtime_access ON public.specialist_skills_unmapped TO karixo_runtime
  USING (true) WITH CHECK (true);--> statement-breakpoint
REVOKE ALL ON public.service_risk_overrides FROM PUBLIC,authenticated;--> statement-breakpoint
REVOKE ALL ON public.specialist_skills_unmapped FROM PUBLIC,authenticated;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.service_risk_overrides TO karixo_runtime;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.specialist_skills_unmapped TO karixo_runtime;--> statement-breakpoint
DO $backend_grants$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    REVOKE ALL ON public.service_risk_overrides FROM karixo_backend_api;
    REVOKE ALL ON public.specialist_skills_unmapped FROM karixo_backend_api;
    ALTER TABLE public.service_risk_overrides ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.specialist_skills_unmapped ENABLE ROW LEVEL SECURITY;
  END IF;
END
$backend_grants$;
--> statement-breakpoint

-- Journal entry is appended by hand to drizzle/meta/_journal.json (idx 88).
