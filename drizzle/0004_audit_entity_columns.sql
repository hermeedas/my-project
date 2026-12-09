ALTER TABLE "admin_activity_logs" ADD COLUMN "entity_type" varchar(50);--> statement-breakpoint
ALTER TABLE "admin_activity_logs" ADD COLUMN "entity_id" text;