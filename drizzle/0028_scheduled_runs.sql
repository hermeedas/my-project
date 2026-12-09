-- KARIXO Migration 0028: scheduled_runs audit table (P2 scheduled jobs)
-- Additive, idempotent. No FKs, no financial tables, no data migration.
-- Records one row per maintenance job execution (auto-release, OTP cleanup,
-- request expiry, retention cleanup) so scheduled runs are observable via
-- the existing admin audit surfaces instead of being invisible.

CREATE TABLE IF NOT EXISTS "scheduled_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_name" varchar(64) NOT NULL,
	"trigger" varchar(16) NOT NULL DEFAULT 'scheduled',
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"success" boolean DEFAULT true NOT NULL,
	"processed_count" integer DEFAULT 0 NOT NULL,
	"error_message" text,
	"metadata" jsonb DEFAULT '{}'::jsonb
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_scheduled_runs_job_started"
	ON "scheduled_runs" USING btree ("job_name","started_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_scheduled_runs_started"
	ON "scheduled_runs" USING btree ("started_at");
