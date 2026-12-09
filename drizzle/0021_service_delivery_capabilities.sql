-- ─── SERVICE DELIVERY CAPABILITIES ─────────────────────────────────────────
-- Extends existing service_booking_configs (per specialist × service).
-- Empty delivery_modes keeps current specialists marketplace-eligible.

ALTER TABLE "service_booking_configs" ADD COLUMN IF NOT EXISTS "delivery_modes" jsonb NOT NULL DEFAULT '[]'::jsonb;--> statement-breakpoint
ALTER TABLE "service_booking_configs" ADD COLUMN IF NOT EXISTS "requires_visit" boolean NOT NULL DEFAULT false;--> statement-breakpoint
ALTER TABLE "service_booking_configs" ADD COLUMN IF NOT EXISTS "requires_scheduling" boolean NOT NULL DEFAULT false;--> statement-breakpoint
ALTER TABLE "service_booking_configs" ADD COLUMN IF NOT EXISTS "accepts_urgent" boolean NOT NULL DEFAULT false;--> statement-breakpoint
ALTER TABLE "service_booking_configs" ADD COLUMN IF NOT EXISTS "service_area_city_ids" jsonb NOT NULL DEFAULT '[]'::jsonb;--> statement-breakpoint
ALTER TABLE "service_booking_configs" ADD COLUMN IF NOT EXISTS "service_radius_km" integer;--> statement-breakpoint
ALTER TABLE "service_booking_configs" ADD COLUMN IF NOT EXISTS "allows_outside_area" boolean NOT NULL DEFAULT false;--> statement-breakpoint
ALTER TABLE "service_booking_configs" ADD COLUMN IF NOT EXISTS "customer_prerequisites" text;--> statement-breakpoint
ALTER TABLE "service_booking_configs" ADD COLUMN IF NOT EXISTS "accepts_milestone_work" boolean NOT NULL DEFAULT false;--> statement-breakpoint
