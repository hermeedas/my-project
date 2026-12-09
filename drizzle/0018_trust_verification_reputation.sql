-- TRUST, VERIFICATION & REPUTATION CENTER — FINAL PRODUCTION-GRADE
-- Non-destructive, IF NOT EXISTS, safe migrations

-- Extend verification_status enum with new values
ALTER TYPE "public"."verification_status" ADD VALUE IF NOT EXISTS 'under_review';
ALTER TYPE "public"."verification_status" ADD VALUE IF NOT EXISTS 'verified';
ALTER TYPE "public"."verification_status" ADD VALUE IF NOT EXISTS 'expired';
ALTER TYPE "public"."verification_status" ADD VALUE IF NOT EXISTS 'suspended';
ALTER TYPE "public"."verification_status" ADD VALUE IF NOT EXISTS 'not_started';

-- Verification levels enum
DO $$ BEGIN
  CREATE TYPE "public"."verification_level" AS ENUM('BASIC', 'VERIFIED', 'PROFESSIONALLY_VERIFIED', 'TRUSTED');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

-- Trust levels enum
DO $$ BEGIN
  CREATE TYPE "public"."trust_level" AS ENUM('NEW', 'NORMAL', 'RELIABLE', 'TRUSTED', 'LIMITED', 'SUSPENDED');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

-- Verification events (audit)
CREATE TABLE IF NOT EXISTS "verification_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "specialist_id" text NOT NULL,
  "actor_id" text,
  "actor_role" varchar(20),
  "from_status" "verification_status",
  "to_status" "verification_status" NOT NULL,
  "from_level" "verification_level",
  "to_level" "verification_level",
  "reason" text,
  "metadata" jsonb DEFAULT '{}'::jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE "verification_events" ADD CONSTRAINT "verification_events_specialist_id_specialist_profiles_id_fk" FOREIGN KEY ("specialist_id") REFERENCES "public"."specialist_profiles"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "verification_events" ADD CONSTRAINT "verification_events_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
CREATE INDEX IF NOT EXISTS "idx_verification_events_specialist_id" ON "verification_events" USING btree ("specialist_id");
CREATE INDEX IF NOT EXISTS "idx_verification_events_created_at" ON "verification_events" USING btree ("created_at");

-- Extend verification_documents with missing metadata
ALTER TABLE "verification_documents" ADD COLUMN IF NOT EXISTS "submitted_at" timestamp with time zone DEFAULT now();
ALTER TABLE "verification_documents" ADD COLUMN IF NOT EXISTS "expires_at" timestamp with time zone;
ALTER TABLE "verification_documents" ADD COLUMN IF NOT EXISTS "rejection_reason" text;
ALTER TABLE "verification_documents" ADD COLUMN IF NOT EXISTS "metadata" jsonb DEFAULT '{}'::jsonb;

-- Add verification level to specialist_profiles
ALTER TABLE "specialist_profiles" ADD COLUMN IF NOT EXISTS "verification_level" "verification_level" DEFAULT 'BASIC' NOT NULL;
ALTER TABLE "specialist_profiles" ADD COLUMN IF NOT EXISTS "verification_level_updated_at" timestamp with time zone;
ALTER TABLE "specialist_profiles" ADD COLUMN IF NOT EXISTS "profile_completion_score" integer DEFAULT 0 NOT NULL;
ALTER TABLE "specialist_profiles" ADD COLUMN IF NOT EXISTS "account_age_days" integer DEFAULT 0 NOT NULL;
ALTER TABLE "specialist_profiles" ADD COLUMN IF NOT EXISTS "last_verification_at" timestamp with time zone;

-- Trust engine fields in specialist_profiles (if not exists)
ALTER TABLE "specialist_profiles" ADD COLUMN IF NOT EXISTS "trust_level" "trust_level" DEFAULT 'NEW' NOT NULL;
ALTER TABLE "specialist_profiles" ADD COLUMN IF NOT EXISTS "trust_score_updated_at" timestamp with time zone;
ALTER TABLE "specialist_profiles" ADD COLUMN IF NOT EXISTS "trust_factors" jsonb DEFAULT '{}'::jsonb;

-- Reputation timeline (immutable, auditable)
CREATE TABLE IF NOT EXISTS "reputation_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "specialist_id" text NOT NULL,
  "user_id" text,
  "event_type" varchar(50) NOT NULL,
  "title" varchar(200) NOT NULL,
  "title_fa" varchar(200) NOT NULL,
  "description" text,
  "description_fa" text,
  "related_id" text,
  "related_type" varchar(50),
  "is_public" boolean DEFAULT true NOT NULL,
  "metadata" jsonb DEFAULT '{}'::jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE "reputation_events" ADD CONSTRAINT "reputation_events_specialist_id_specialist_profiles_id_fk" FOREIGN KEY ("specialist_id") REFERENCES "public"."specialist_profiles"("id") ON DELETE cascade ON UPDATE no action;
CREATE INDEX IF NOT EXISTS "idx_reputation_events_specialist_id" ON "reputation_events" USING btree ("specialist_id");
CREATE INDEX IF NOT EXISTS "idx_reputation_events_created_at" ON "reputation_events" USING btree ("created_at");
CREATE INDEX IF NOT EXISTS "idx_reputation_events_event_type" ON "reputation_events" USING btree ("event_type");

-- Verified reviews: add booking and verified fields
ALTER TABLE "reviews" ADD COLUMN IF NOT EXISTS "booking_id" text;
ALTER TABLE "reviews" ADD COLUMN IF NOT EXISTS "is_verified" boolean DEFAULT false NOT NULL;
ALTER TABLE "reviews" ADD COLUMN IF NOT EXISTS "verified_at" timestamp with time zone;
ALTER TABLE "reviews" ADD COLUMN IF NOT EXISTS "transaction_id" uuid;
ALTER TABLE "reviews" ADD COLUMN IF NOT EXISTS "service_id" text;
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE set null ON UPDATE no action;
CREATE INDEX IF NOT EXISTS "idx_reviews_booking_id" ON "reviews" USING btree ("booking_id");
CREATE INDEX IF NOT EXISTS "idx_reviews_is_verified" ON "reviews" USING btree ("is_verified");

-- Dispute fault assignment (Phase 11)
DO $$ BEGIN
  CREATE TYPE "public"."dispute_fault" AS ENUM('customer_fault', 'specialist_fault', 'mutual', 'no_fault', 'unresolved');
EXCEPTION WHEN duplicate_object THEN null;
END $$;
ALTER TABLE "disputes" ADD COLUMN IF NOT EXISTS "fault_type" "dispute_fault";
ALTER TABLE "disputes" ADD COLUMN IF NOT EXISTS "trust_impact_customer" integer DEFAULT 0 NOT NULL;
ALTER TABLE "disputes" ADD COLUMN IF NOT EXISTS "trust_impact_specialist" integer DEFAULT 0 NOT NULL;

-- Appeals (Phase 21)
DO $$ BEGIN
  CREATE TYPE "public"."appeal_status" AS ENUM('PENDING', 'UNDER_REVIEW', 'APPROVED', 'REJECTED');
EXCEPTION WHEN duplicate_object THEN null;
END $$;
CREATE TABLE IF NOT EXISTS "appeals" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" text NOT NULL,
  "specialist_id" text,
  "client_id" text,
  "related_id" text NOT NULL,
  "related_type" varchar(50) NOT NULL,
  "reason" text NOT NULL,
  "evidence" jsonb DEFAULT '[]'::jsonb,
  "status" "appeal_status" DEFAULT 'PENDING' NOT NULL,
  "reviewed_by" text,
  "resolution" text,
  "resolution_reason" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "reviewed_at" timestamp with time zone,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE "appeals" ADD CONSTRAINT "appeals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "appeals" ADD CONSTRAINT "appeals_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
CREATE INDEX IF NOT EXISTS "idx_appeals_user_id" ON "appeals" USING btree ("user_id");
CREATE INDEX IF NOT EXISTS "idx_appeals_status" ON "appeals" USING btree ("status");
CREATE INDEX IF NOT EXISTS "idx_appeals_related_id" ON "appeals" USING btree ("related_id");

-- Extend specialist_trust_badges with description and criteria
ALTER TABLE "specialist_trust_badges" ADD COLUMN IF NOT EXISTS "badge_description" text;
ALTER TABLE "specialist_trust_badges" ADD COLUMN IF NOT EXISTS "badge_description_fa" text;
ALTER TABLE "specialist_trust_badges" ADD COLUMN IF NOT EXISTS "criteria" jsonb DEFAULT '{}'::jsonb;
ALTER TABLE "specialist_trust_badges" ADD COLUMN IF NOT EXISTS "is_active" boolean DEFAULT true NOT NULL;

-- System settings for trust levels (configurable)
INSERT INTO "system_settings" ("id", "key", "value", "description", "category")
VALUES
  (gen_random_uuid(), 'trust.level_trusted_threshold', '90', 'حداقل امتیاز برای TRUSTED', 'business'),
  (gen_random_uuid(), 'trust.level_reliable_threshold', '75', 'حداقل امتیاز برای RELIABLE', 'business'),
  (gen_random_uuid(), 'trust.level_normal_threshold', '50', 'حداقل امتیاز برای NORMAL', 'business'),
  (gen_random_uuid(), 'trust.level_limited_threshold', '25', 'حداقل امتیاز برای LIMITED، کمتر مسدود', 'business'),
  (gen_random_uuid(), 'trust.verification_basic_requirements', '["identity","phone","email","profile"]', 'مدارک مورد نیاز برای BASIC', 'business'),
  (gen_random_uuid(), 'trust.verification_verified_requirements', '["identity","phone","email","profile","professional"]', 'مدارک مورد نیاز برای VERIFIED', 'business'),
  (gen_random_uuid(), 'trust.verification_professional_requirements', '["identity","professional","license","certificate"]', 'مدارک مورد نیاز برای PROFESSIONALLY_VERIFIED', 'business'),
  (gen_random_uuid(), 'trust.badge_successful_projects_threshold', '10', 'حداقل پروژه موفق برای Badge', 'business'),
  (gen_random_uuid(), 'trust.badge_fast_response_threshold', '60', 'حداکثر زمان پاسخ (دقیقه) برای Badge پاسخ سریع', 'business'),
  (gen_random_uuid(), 'trust.badge_high_satisfaction_rating', '4.5', 'حداقل امتیاز برای رضایت بالا', 'business')
ON CONFLICT ("key") DO NOTHING;
