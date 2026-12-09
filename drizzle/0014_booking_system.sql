-- KARIXO SMART BOOKING INFRASTRUCTURE — OPTIONAL APPOINTMENT SYSTEM
-- This migration adds 7 new tables + 3 enums, without altering any existing table.
-- All booking features are optional and fully integrated with existing marketplace.

-- Enums
CREATE TYPE "public"."booking_status" AS ENUM('pending', 'confirmed', 'payment_pending', 'paid', 'in_progress', 'completed', 'cancelled', 'rejected', 'expired', 'disputed', 'no_show');
CREATE TYPE "public"."booking_type" AS ENUM('direct', 'approval_required', 'no_booking');
CREATE TYPE "public"."day_of_week" AS ENUM('saturday', 'sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday');

-- booking_settings: specialist level booking capability (LEVEL 1)
CREATE TABLE "booking_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"specialist_id" text NOT NULL,
	"is_booking_enabled" boolean DEFAULT false NOT NULL,
	"working_days" jsonb DEFAULT '["saturday","sunday","monday","tuesday","wednesday"]'::jsonb NOT NULL,
	"start_time" varchar(5) DEFAULT '09:00' NOT NULL,
	"end_time" varchar(5) DEFAULT '18:00' NOT NULL,
	"slot_duration_minutes" integer DEFAULT 60 NOT NULL,
	"break_duration_minutes" integer DEFAULT 0 NOT NULL,
	"buffer_minutes" integer DEFAULT 15 NOT NULL,
	"daily_capacity" integer DEFAULT 8 NOT NULL,
	"min_advance_hours" integer DEFAULT 12 NOT NULL,
	"max_advance_days" integer DEFAULT 30 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "booking_settings_specialist_id_unique" UNIQUE("specialist_id")
);
ALTER TABLE "booking_settings" ADD CONSTRAINT "booking_settings_specialist_id_specialist_profiles_id_fk" FOREIGN KEY ("specialist_id") REFERENCES "public"."specialist_profiles"("id") ON DELETE cascade ON UPDATE no action;
CREATE INDEX "idx_booking_settings_specialist_id" ON "booking_settings" USING btree ("specialist_id");

-- availability_rules: recurring weekly rules
CREATE TABLE "availability_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"specialist_id" text NOT NULL,
	"day_of_week" "day_of_week" NOT NULL,
	"start_time" varchar(5) NOT NULL,
	"end_time" varchar(5) NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE "availability_rules" ADD CONSTRAINT "availability_rules_specialist_id_specialist_profiles_id_fk" FOREIGN KEY ("specialist_id") REFERENCES "public"."specialist_profiles"("id") ON DELETE cascade ON UPDATE no action;
CREATE INDEX "idx_availability_rules_specialist_id" ON "availability_rules" USING btree ("specialist_id");
CREATE UNIQUE INDEX "idx_availability_rules_specialist_day_unique" ON "availability_rules" USING btree ("specialist_id","day_of_week");

-- availability_exceptions: holidays, vacations
CREATE TABLE "availability_exceptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"specialist_id" text NOT NULL,
	"exception_date" date NOT NULL,
	"is_closed" boolean DEFAULT true NOT NULL,
	"custom_start" varchar(5),
	"custom_end" varchar(5),
	"reason" varchar(200),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE "availability_exceptions" ADD CONSTRAINT "availability_exceptions_specialist_id_specialist_profiles_id_fk" FOREIGN KEY ("specialist_id") REFERENCES "public"."specialist_profiles"("id") ON DELETE cascade ON UPDATE no action;
CREATE INDEX "idx_availability_exceptions_specialist_id" ON "availability_exceptions" USING btree ("specialist_id");
CREATE UNIQUE INDEX "idx_availability_exceptions_specialist_date_unique" ON "availability_exceptions" USING btree ("specialist_id","exception_date");

-- service_booking_configs: LEVEL 2 — per service booking capability
CREATE TABLE "service_booking_configs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"specialist_id" text NOT NULL,
	"service_id" text NOT NULL,
	"booking_type" "booking_type" DEFAULT 'no_booking' NOT NULL,
	"duration_minutes" integer,
	"price_override" numeric(15, 2),
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE "service_booking_configs" ADD CONSTRAINT "service_booking_configs_specialist_id_specialist_profiles_id_fk" FOREIGN KEY ("specialist_id") REFERENCES "public"."specialist_profiles"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "service_booking_configs" ADD CONSTRAINT "service_booking_configs_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE cascade ON UPDATE no action;
CREATE UNIQUE INDEX "idx_service_booking_configs_specialist_service_unique" ON "service_booking_configs" USING btree ("specialist_id","service_id");
CREATE INDEX "idx_service_booking_configs_specialist_id" ON "service_booking_configs" USING btree ("specialist_id");

-- bookings: core reservation table
CREATE TABLE "bookings" (
	"id" text PRIMARY KEY NOT NULL,
	"specialist_id" text NOT NULL,
	"client_id" text NOT NULL,
	"user_id" text NOT NULL,
	"service_id" text NOT NULL,
	"request_id" text,
	"offer_id" text,
	"transaction_id" uuid,
	"booking_date" date NOT NULL,
	"start_time" varchar(5) NOT NULL,
	"end_time" varchar(5) NOT NULL,
	"status" "booking_status" DEFAULT 'pending' NOT NULL,
	"booking_type" "booking_type" DEFAULT 'direct' NOT NULL,
	"price" numeric(15, 2) NOT NULL,
	"commission_amount" numeric(15, 2) DEFAULT '0' NOT NULL,
	"settlement_amount" numeric(15, 2) DEFAULT '0' NOT NULL,
	"cancellation_reason" text,
	"client_notes" text,
	"specialist_notes" text,
	"payment_id" text,
	"escrow_id" uuid,
	"is_paid" boolean DEFAULT false NOT NULL,
	"confirmed_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_specialist_id_specialist_profiles_id_fk" FOREIGN KEY ("specialist_id") REFERENCES "public"."specialist_profiles"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_client_id_client_profiles_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."client_profiles"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_request_id_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."requests"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_offer_id_offers_id_fk" FOREIGN KEY ("offer_id") REFERENCES "public"."offers"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_escrow_id_escrows_id_fk" FOREIGN KEY ("escrow_id") REFERENCES "public"."escrows"("id") ON DELETE set null ON UPDATE no action;
CREATE INDEX "idx_bookings_specialist_id" ON "bookings" USING btree ("specialist_id");
CREATE INDEX "idx_bookings_client_id" ON "bookings" USING btree ("client_id");
CREATE INDEX "idx_bookings_service_id" ON "bookings" USING btree ("service_id");
CREATE INDEX "idx_bookings_date" ON "bookings" USING btree ("booking_date");
CREATE INDEX "idx_bookings_status" ON "bookings" USING btree ("status");
CREATE UNIQUE INDEX "idx_bookings_no_double_booking" ON "bookings" USING btree ("specialist_id","booking_date","start_time") WHERE status NOT IN ('cancelled','rejected','expired');

-- booking_events: audit log for all status changes
CREATE TABLE "booking_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_id" text NOT NULL,
	"actor_id" text,
	"actor_role" varchar(20),
	"from_status" "booking_status",
	"to_status" "booking_status" NOT NULL,
	"action" varchar(50) NOT NULL,
	"description" text,
	"metadata" jsonb DEFAULT '{}'::jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE "booking_events" ADD CONSTRAINT "booking_events_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "booking_events" ADD CONSTRAINT "booking_events_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
CREATE INDEX "idx_booking_events_booking_id" ON "booking_events" USING btree ("booking_id");
CREATE INDEX "idx_booking_events_created_at" ON "booking_events" USING btree ("created_at");

-- cancellation_policies
CREATE TABLE "cancellation_policies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"specialist_id" text,
	"hours_before" integer NOT NULL,
	"fee_percentage" numeric(5,2) DEFAULT '0' NOT NULL,
	"description" varchar(200),
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE "cancellation_policies" ADD CONSTRAINT "cancellation_policies_specialist_id_specialist_profiles_id_fk" FOREIGN KEY ("specialist_id") REFERENCES "public"."specialist_profiles"("id") ON DELETE cascade ON UPDATE no action;

-- specialist_booking_stats: reliability and trust for booking
CREATE TABLE "specialist_booking_stats" (
	"id" text PRIMARY KEY NOT NULL,
	"specialist_id" text NOT NULL,
	"total_bookings" integer DEFAULT 0 NOT NULL,
	"completed_bookings" integer DEFAULT 0 NOT NULL,
	"cancelled_by_specialist" integer DEFAULT 0 NOT NULL,
	"cancelled_by_client" integer DEFAULT 0 NOT NULL,
	"no_show_count" integer DEFAULT 0 NOT NULL,
	"avg_response_minutes" integer DEFAULT 0 NOT NULL,
	"booking_reliability_score" integer DEFAULT 100 NOT NULL,
	"customer_cancellation_score" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "specialist_booking_stats_specialist_id_unique" UNIQUE("specialist_id")
);
ALTER TABLE "specialist_booking_stats" ADD CONSTRAINT "specialist_booking_stats_specialist_id_specialist_profiles_id_fk" FOREIGN KEY ("specialist_id") REFERENCES "public"."specialist_profiles"("id") ON DELETE cascade ON UPDATE no action;
