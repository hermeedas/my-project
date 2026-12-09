-- KARIXO BOOKING HARDENING — PRODUCTION ENTERPRISE UPGRADE
-- Phase 1-12: Trust, Secure Escrow, Proof of Service, Booking Types, Cancellation, Anti-Abuse, Chat

-- Add new enum values to booking_status (non-destructive)
ALTER TYPE "public"."booking_status" ADD VALUE IF NOT EXISTS 'waiting_confirmation';
ALTER TYPE "public"."booking_status" ADD VALUE IF NOT EXISTS 'customer_confirmed';
ALTER TYPE "public"."booking_status" ADD VALUE IF NOT EXISTS 'waiting_settlement';
ALTER TYPE "public"."booking_status" ADD VALUE IF NOT EXISTS 'settled';

-- New enums for Phase 4 & 5
DO $$ BEGIN
  CREATE TYPE "public"."booking_service_category" AS ENUM('appointment', 'consultation', 'inspection', 'project_meeting', 'no_booking');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE "public"."booking_mode" AS ENUM('direct_booking', 'approval_required', 'consultation_only', 'disabled');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

-- Add new columns to bookings (Phase 2,3,4,5)
ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "confirmation_deadline" timestamp with time zone;
ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "auto_release_at" timestamp with time zone;
ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "customer_confirmed_at" timestamp with time zone;
ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "check_in_at" timestamp with time zone;
ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "check_in_location" jsonb;
ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "qr_code" varchar(100);
ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "service_category" "booking_service_category" DEFAULT 'appointment' NOT NULL;
ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "booking_mode" "booking_mode" DEFAULT 'direct_booking' NOT NULL;

-- Add new columns to service_booking_configs (Phase 4,5)
ALTER TABLE "service_booking_configs" ADD COLUMN IF NOT EXISTS "service_category" "booking_service_category" DEFAULT 'appointment' NOT NULL;
ALTER TABLE "service_booking_configs" ADD COLUMN IF NOT EXISTS "booking_mode" "booking_mode" DEFAULT 'direct_booking' NOT NULL;

-- Add booking_id to conversations (Phase 8 Chat Integration)
ALTER TABLE "conversations" ADD COLUMN IF NOT EXISTS "booking_id" text;
DO $$ BEGIN
  ALTER TABLE "conversations" ADD CONSTRAINT "conversations_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;
CREATE INDEX IF NOT EXISTS "idx_conversations_booking_id" ON "conversations" USING btree ("booking_id");

-- Enhance specialist_booking_stats (Phase 1 Trust Engine)
ALTER TABLE "specialist_booking_stats" ADD COLUMN IF NOT EXISTS "delayed_start_count" integer DEFAULT 0 NOT NULL;
ALTER TABLE "specialist_booking_stats" ADD COLUMN IF NOT EXISTS "avg_rating" numeric(3,2) DEFAULT '0' NOT NULL;
ALTER TABLE "specialist_booking_stats" ADD COLUMN IF NOT EXISTS "total_reviews" integer DEFAULT 0 NOT NULL;
ALTER TABLE "specialist_booking_stats" ADD COLUMN IF NOT EXISTS "trust_level" varchar(20) DEFAULT 'normal' NOT NULL;
ALTER TABLE "specialist_booking_stats" ADD COLUMN IF NOT EXISTS "active_bookings_count" integer DEFAULT 0 NOT NULL;
ALTER TABLE "specialist_booking_stats" ADD COLUMN IF NOT EXISTS "last_booking_at" timestamp with time zone;

-- System settings for Safety Window (Phase 2 Secure Escrow)
INSERT INTO "system_settings" ("id", "key", "value", "description", "category")
VALUES 
  (gen_random_uuid(), 'booking.auto_release_hours', '24', 'ساعت انتظار تایید مشتری قبل از آزادسازی خودکار وجه رزرو (Safety Window)', 'business'),
  (gen_random_uuid(), 'booking.max_active_per_customer', '5', 'حداکثر رزرو فعال همزمان برای هر مشتری', 'business'),
  (gen_random_uuid(), 'booking.spam_threshold', '3', 'آستانه تشخیص رزرو اسپم در ساعت', 'business')
ON CONFLICT ("key") DO NOTHING;

-- Index for anti-abuse: active bookings per customer
CREATE INDEX IF NOT EXISTS "idx_bookings_user_active" ON "bookings" USING btree ("user_id", "status") WHERE status IN ('pending','confirmed','payment_pending','paid','in_progress','waiting_confirmation');

-- Index for chat integration
CREATE INDEX IF NOT EXISTS "idx_bookings_customer_confirmed" ON "bookings" USING btree ("customer_confirmed_at");
