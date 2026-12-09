ALTER TABLE "requests" ADD COLUMN "completion_note" text;--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN "completion_evidence" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN "completed_at" timestamp with time zone;
