-- KARIXO FINAL BOOKING TRUST & MARKETPLACE SAFETY HARDENING
-- Phase 1-9: Permission, Deposit, Anti-Circumvention, Customer Reliability, Risk Engine, Trust Badge
-- Non-destructive, IF NOT EXISTS

-- Customer booking stats (Phase 4)
CREATE TABLE IF NOT EXISTS "customer_booking_stats" (
	"id" text PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"user_id" text NOT NULL,
	"total_bookings" integer DEFAULT 0 NOT NULL,
	"completed_bookings" integer DEFAULT 0 NOT NULL,
	"cancelled_by_customer" integer DEFAULT 0 NOT NULL,
	"no_show_count" integer DEFAULT 0 NOT NULL,
	"fake_bookings_count" integer DEFAULT 0 NOT NULL,
	"total_spent" numeric(15,2) DEFAULT '0' NOT NULL,
	"avg_rating" numeric(3,2) DEFAULT '0' NOT NULL,
	"reliability_score" integer DEFAULT 100 NOT NULL,
	"trust_level" varchar(20) DEFAULT 'normal' NOT NULL,
	"active_bookings_count" integer DEFAULT 0 NOT NULL,
	"is_limited" boolean DEFAULT false NOT NULL,
	"is_blocked" boolean DEFAULT false NOT NULL,
	"limited_reason" varchar(200),
	"last_booking_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_booking_stats_client_id_unique" UNIQUE("client_id"),
	CONSTRAINT "customer_booking_stats_user_id_unique" UNIQUE("user_id")
);
ALTER TABLE "customer_booking_stats" ADD CONSTRAINT "customer_booking_stats_client_id_client_profiles_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."client_profiles"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "customer_booking_stats" ADD CONSTRAINT "customer_booking_stats_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
CREATE INDEX IF NOT EXISTS "idx_customer_booking_stats_client_id" ON "customer_booking_stats" USING btree ("client_id");
CREATE INDEX IF NOT EXISTS "idx_customer_booking_stats_user_id" ON "customer_booking_stats" USING btree ("user_id");

-- Deposit fields for bookings (Phase 2)
ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "deposit_amount" numeric(15,2) DEFAULT '0';
ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "deposit_paid" boolean DEFAULT false NOT NULL;
ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "deposit_paid_at" timestamp with time zone;
ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "remaining_amount" numeric(15,2) DEFAULT '0';
ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "is_deposit_required" boolean DEFAULT false NOT NULL;

-- Deposit config for service_booking_configs (Phase 2)
ALTER TABLE "service_booking_configs" ADD COLUMN IF NOT EXISTS "is_deposit_required" boolean DEFAULT false NOT NULL;
ALTER TABLE "service_booking_configs" ADD COLUMN IF NOT EXISTS "deposit_percentage" integer DEFAULT 0;
ALTER TABLE "service_booking_configs" ADD COLUMN IF NOT EXISTS "deposit_amount" numeric(15,2) DEFAULT '0';

-- Risk assessment fields for bookings (Phase 5)
ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "risk_level" varchar(10) DEFAULT 'LOW';
ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "risk_score" integer DEFAULT 0;
ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "risk_reasons" jsonb DEFAULT '[]'::jsonb;

-- Permission level for specialist booking (Phase 1)
ALTER TABLE "specialist_booking_stats" ADD COLUMN IF NOT EXISTS "permission_level" varchar(20) DEFAULT 'new' NOT NULL;
ALTER TABLE "specialist_booking_stats" ADD COLUMN IF NOT EXISTS "verified_at" timestamp with time zone;
ALTER TABLE "specialist_booking_stats" ADD COLUMN IF NOT EXISTS "can_direct_booking" boolean DEFAULT false NOT NULL;

-- Chat circumvention logs (Phase 3)
CREATE TABLE IF NOT EXISTS "chat_security_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conversation_id" text NOT NULL,
	"booking_id" text,
	"request_id" text,
	"sender_id" text NOT NULL,
	"message_content" text NOT NULL,
	"detected_type" varchar(50) NOT NULL,
	"detected_value" varchar(500),
	"risk_level" varchar(10) DEFAULT 'MEDIUM' NOT NULL,
	"action_taken" varchar(20) DEFAULT 'flag' NOT NULL,
	"is_before_contract" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE "chat_security_logs" ADD CONSTRAINT "chat_security_logs_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "chat_security_logs" ADD CONSTRAINT "chat_security_logs_sender_id_users_id_fk" FOREIGN KEY ("sender_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
CREATE INDEX IF NOT EXISTS "idx_chat_security_logs_conversation_id" ON "chat_security_logs" USING btree ("conversation_id");
CREATE INDEX IF NOT EXISTS "idx_chat_security_logs_sender_id" ON "chat_security_logs" USING btree ("sender_id");
CREATE INDEX IF NOT EXISTS "idx_chat_security_logs_detected_type" ON "chat_security_logs" USING btree ("detected_type");

-- Booking risk assessments log (Phase 5)
CREATE TABLE IF NOT EXISTS "booking_risk_assessments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_id" text NOT NULL,
	"specialist_id" text NOT NULL,
	"client_id" text NOT NULL,
	"customer_risk_score" integer NOT NULL,
	"specialist_risk_score" integer NOT NULL,
	"overall_risk_level" varchar(10) NOT NULL,
	"customer_reasons" jsonb DEFAULT '[]'::jsonb,
	"specialist_reasons" jsonb DEFAULT '[]'::jsonb,
	"action_taken" varchar(20) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE "booking_risk_assessments" ADD CONSTRAINT "booking_risk_assessments_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;
CREATE INDEX IF NOT EXISTS "idx_booking_risk_assessments_booking_id" ON "booking_risk_assessments" USING btree ("booking_id");

-- Trust badges cache (Phase 6)
CREATE TABLE IF NOT EXISTS "specialist_trust_badges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"specialist_id" text NOT NULL,
	"badge_type" varchar(50) NOT NULL,
	"badge_label" varchar(100) NOT NULL,
	"badge_label_fa" varchar(100) NOT NULL,
	"is_earned" boolean DEFAULT false NOT NULL,
	"earned_at" timestamp with time zone,
	"metadata" jsonb DEFAULT '{}'::jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "specialist_trust_badges_specialist_id_badge_type_unique" UNIQUE("specialist_id","badge_type")
);
ALTER TABLE "specialist_trust_badges" ADD CONSTRAINT "specialist_trust_badges_specialist_id_specialist_profiles_id_fk" FOREIGN KEY ("specialist_id") REFERENCES "public"."specialist_profiles"("id") ON DELETE cascade ON UPDATE no action;
CREATE INDEX IF NOT EXISTS "idx_specialist_trust_badges_specialist_id" ON "specialist_trust_badges" USING btree ("specialist_id");

-- System settings for new safety features
INSERT INTO "system_settings" ("id", "key", "value", "description", "category")
VALUES 
  (gen_random_uuid(), 'booking.deposit_default_percentage', '30', 'درصد پیش‌پرداخت پیش‌فرض برای خدمات پرریسک (عروس، عکاسی)', 'business'),
  (gen_random_uuid(), 'booking.new_specialist_direct_booking_allowed', 'false', 'آیا متخصص جدید می‌تواند رزرو مستقیم فعال کند؟', 'business'),
  (gen_random_uuid(), 'booking.verified_min_trust_score', '60', 'حداقل Trust Score برای فعال‌سازی رزرو', 'business'),
  (gen_random_uuid(), 'booking.trusted_min_completed_jobs', '10', 'حداقل پروژه موفق برای Trusted Specialist', 'business'),
  (gen_random_uuid(), 'booking.customer_max_fake_bookings', '3', 'حداکثر رزرو جعلی قبل از مسدودسازی مشتری', 'business'),
  (gen_random_uuid(), 'chat.circumvention_strict_mode', 'false', 'حالت سختگیرانه تشخیص دور زدن — false = فقط Flag + Warning', 'business')
ON CONFLICT ("key") DO NOTHING;
