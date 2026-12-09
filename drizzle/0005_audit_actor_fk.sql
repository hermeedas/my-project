ALTER TABLE "admin_activity_logs" DROP CONSTRAINT "admin_activity_logs_system_user_id_system_users_id_fk";
--> statement-breakpoint
ALTER TABLE "admin_activity_logs" ALTER COLUMN "system_user_id" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "admin_activity_logs" ADD CONSTRAINT "admin_activity_logs_system_user_id_users_id_fk" FOREIGN KEY ("system_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;