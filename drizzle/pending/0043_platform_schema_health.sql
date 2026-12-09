-- Candidate-only migration to repair fresh-schema index coverage.
-- It remains outside drizzle/meta/_journal.json until project approval.
-- agent_audit_logs is also provisioned lazily by ensure-auth-schema.ts; this
-- migration makes fresh deploy databases complete before application traffic.

CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_settlements_approved_by"
  ON public."settlements" ("approved_by");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS public."agent_audit_logs" (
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
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_agent_audit_action_type"
  ON public."agent_audit_logs" ("action_type");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_agent_audit_status"
  ON public."agent_audit_logs" ("status");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_agent_audit_created_at"
  ON public."agent_audit_logs" ("created_at");
--> statement-breakpoint

-- The active-rows-only indexes cannot support parent-side FK checks for
-- archived bookings or expired slot reservations. Keep the partial indexes
-- for booking logic, but add complete indexes for the two foreign keys.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_bookings_user_id" ON public."bookings" ("user_id");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_slot_reservations_specialist_id" ON public."slot_reservations" ("specialist_id");
