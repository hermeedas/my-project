-- KARIXO Migration 0026: booking timezone + slot reservations (P8)
-- Additive, idempotent. No financial tables, no data migration.
--
-- 1) booking_settings.timezone — IANA name for the specialist's local zone.
--    Existing rows default to 'Asia/Tehran' (the platform convention; existing
--    booking_date/start_time values are calendar values in specialist-local
--    time by convention). ADD COLUMN ... DEFAULT is metadata-only on PG >= 11.
-- 2) slot_reservations — temporary lease table (Cal.diy pattern). A client
--    reserves a slot while filling the booking form; leases expire after a
--    short window. The lease is ADVISORY: the authoritative double-booking
--    guard remains the bookings unique index (idx_bookings_no_double_booking,
--    migration 0014). A partial unique index prevents two clients from leasing
--    the same slot concurrently; expiry never cancels a booking/payment.

--> statement-breakpoint
ALTER TABLE "booking_settings"
	ADD COLUMN IF NOT EXISTS "timezone" varchar(64) NOT NULL DEFAULT 'Asia/Tehran';--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "slot_reservations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"specialist_id" text NOT NULL REFERENCES "specialist_profiles"("id") ON DELETE cascade,
	"booking_date" date NOT NULL,
	"start_time" varchar(5) NOT NULL,
	"reserved_by" text NOT NULL REFERENCES "users"("id") ON DELETE cascade,
	"expires_at" timestamp with time zone NOT NULL,
	"status" varchar(16) DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "idx_slot_reservations_active_unique"
	ON "slot_reservations" USING btree ("specialist_id","booking_date","start_time")
	WHERE (status = 'active');--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_slot_reservations_expires"
	ON "slot_reservations" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_slot_reservations_reserved_by"
	ON "slot_reservations" USING btree ("reserved_by");
