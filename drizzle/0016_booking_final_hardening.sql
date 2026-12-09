-- FINAL HARDENING — Trust, No Show Rules, Dispute Rate, Booking Limits
-- Non-destructive, IF NOT EXISTS

ALTER TABLE "specialist_booking_stats" ADD COLUMN IF NOT EXISTS "dispute_count" integer DEFAULT 0 NOT NULL;
ALTER TABLE "specialist_booking_stats" ADD COLUMN IF NOT EXISTS "last_no_show_at" timestamp with time zone;
ALTER TABLE "specialist_booking_stats" ADD COLUMN IF NOT EXISTS "is_booking_limited" boolean DEFAULT false NOT NULL;
ALTER TABLE "specialist_booking_stats" ADD COLUMN IF NOT EXISTS "is_booking_disabled" boolean DEFAULT false NOT NULL;
ALTER TABLE "specialist_booking_stats" ADD COLUMN IF NOT EXISTS "limited_reason" varchar(200);

-- Add index for active bookings limit check
CREATE INDEX IF NOT EXISTS "idx_bookings_user_status_active" ON "bookings" USING btree ("user_id") WHERE status IN ('pending','confirmed','payment_pending','paid','in_progress','waiting_confirmation');

-- Add index for specialist dispute tracking
CREATE INDEX IF NOT EXISTS "idx_bookings_specialist_status_disputed" ON "bookings" USING btree ("specialist_id", "status") WHERE status = 'disputed';

-- Ensure conversation booking_id index exists (from 0015, but ensure)
CREATE INDEX IF NOT EXISTS "idx_conversations_booking_id_final" ON "conversations" USING btree ("booking_id");

-- System settings for No Show policy
INSERT INTO "system_settings" ("id", "key", "value", "description", "category")
VALUES 
  (gen_random_uuid(), 'booking.no_show_warning_threshold', '1', 'تعداد No Show برای هشدار', 'business'),
  (gen_random_uuid(), 'booking.no_show_limit_threshold', '3', 'تعداد No Show برای محدود کردن رزرو', 'business'),
  (gen_random_uuid(), 'booking.no_show_disable_threshold', '5', 'تعداد No Show برای غیرفعال کردن رزرو', 'business'),
  (gen_random_uuid(), 'booking.dispute_impact_score', '20', 'میزان کاهش امتیاز اعتماد برای هر اختلاف', 'business')
ON CONFLICT ("key") DO NOTHING;
