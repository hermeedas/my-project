-- ─── KARIXO FINANCIAL ARCHITECTURE ─────────────────────────────────────────
-- Non-custodial marketplace ledger, fee/payment policies, contracts,
-- milestones, adjustments, reconciliation, risk events.
-- Existing financial rows are preserved. Wallet rows become a cache of
-- specialist payables (opening ledger entries are backfilled).

-- Enum extensions (split; ADD VALUE cannot run in the same transaction as use).
ALTER TYPE "payment_status" ADD VALUE IF NOT EXISTS 'failed';--> statement-breakpoint
ALTER TYPE "payment_status" ADD VALUE IF NOT EXISTS 'refund_requested';--> statement-breakpoint
ALTER TYPE "payment_status" ADD VALUE IF NOT EXISTS 'refund_processing';--> statement-breakpoint
ALTER TYPE "payment_status" ADD VALUE IF NOT EXISTS 'partially_refunded';--> statement-breakpoint
ALTER TYPE "refund_status" ADD VALUE IF NOT EXISTS 'processing';--> statement-breakpoint
ALTER TYPE "refund_status" ADD VALUE IF NOT EXISTS 'failed';--> statement-breakpoint
ALTER TYPE "dispute_status" ADD VALUE IF NOT EXISTS 'evidence_requested';--> statement-breakpoint
ALTER TYPE "dispute_status" ADD VALUE IF NOT EXISTS 'decision_pending';--> statement-breakpoint
ALTER TYPE "dispute_status" ADD VALUE IF NOT EXISTS 'resolved_customer';--> statement-breakpoint
ALTER TYPE "dispute_status" ADD VALUE IF NOT EXISTS 'resolved_specialist';--> statement-breakpoint
ALTER TYPE "dispute_status" ADD VALUE IF NOT EXISTS 'partially_resolved';--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "payment_mode" AS ENUM ('full', 'milestone', 'post_completion');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "contact_unlock_rule" AS ENUM ('on_payment', 'on_contract', 'on_first_milestone', 'never');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "ledger_direction" AS ENUM ('debit', 'credit');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "financial_adjustment_status" AS ENUM ('pending_approval', 'approved', 'rejected', 'posted');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint

ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "currency" varchar(16) NOT NULL DEFAULT 'TOMAN';--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "amount_minor" integer;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "idempotency_key" varchar(180);--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "contract_id" text;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "provider" varchar(50);--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "fee_policy_version" integer;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "customer_fee_amount" numeric(15, 2) NOT NULL DEFAULT '0';--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "specialist_fee_amount" numeric(15, 2) NOT NULL DEFAULT '0';--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "platform_fee_amount" numeric(15, 2) NOT NULL DEFAULT '0';--> statement-breakpoint

UPDATE "payments" SET "amount_minor" = ROUND("amount")::integer WHERE "amount_minor" IS NULL;--> statement-breakpoint
UPDATE "payments" SET "specialist_fee_amount" = "commission_amount" WHERE "specialist_fee_amount" = '0' AND "commission_amount" <> '0';--> statement-breakpoint
UPDATE "payments" SET "platform_fee_amount" = "commission_amount" WHERE "platform_fee_amount" = '0' AND "commission_amount" <> '0';--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "idx_payments_idempotency_key_unique" ON "payments" USING btree ("idempotency_key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_payments_contract_id" ON "payments" USING btree ("contract_id");--> statement-breakpoint

ALTER TABLE "wallets" ADD COLUMN IF NOT EXISTS "currency" varchar(16) NOT NULL DEFAULT 'TOMAN';--> statement-breakpoint

ALTER TABLE "refunds" ADD COLUMN IF NOT EXISTS "requested_by" text;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN IF NOT EXISTS "fee_adjustment" numeric(15, 2) NOT NULL DEFAULT '0';--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN IF NOT EXISTS "provider_reference" varchar(255);--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN IF NOT EXISTS "currency" varchar(16) NOT NULL DEFAULT 'TOMAN';--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN IF NOT EXISTS "amount_minor" integer;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN IF NOT EXISTS "is_partial" boolean NOT NULL DEFAULT false;--> statement-breakpoint
UPDATE "refunds" SET "amount_minor" = ROUND("amount")::integer WHERE "amount_minor" IS NULL;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "refunds" ADD CONSTRAINT "refunds_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "users"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_refunds_requested_by" ON "refunds" USING btree ("requested_by");--> statement-breakpoint

ALTER TABLE "settlements" ADD COLUMN IF NOT EXISTS "contract_id" text;--> statement-breakpoint
ALTER TABLE "settlements" ADD COLUMN IF NOT EXISTS "platform_fee_amount" numeric(15, 2) NOT NULL DEFAULT '0';--> statement-breakpoint
ALTER TABLE "settlements" ADD COLUMN IF NOT EXISTS "currency" varchar(16) NOT NULL DEFAULT 'TOMAN';--> statement-breakpoint
ALTER TABLE "settlements" ADD COLUMN IF NOT EXISTS "amount_minor" integer;--> statement-breakpoint
ALTER TABLE "settlements" ADD COLUMN IF NOT EXISTS "provider_reference" varchar(255);--> statement-breakpoint
UPDATE "settlements" SET "amount_minor" = ROUND("amount")::integer WHERE "amount_minor" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "idx_settlements_transaction_id_unique" ON "settlements" USING btree ("transaction_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_settlements_contract_id" ON "settlements" USING btree ("contract_id");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "fee_policies" (
  "id" text PRIMARY KEY NOT NULL,
  "version" integer NOT NULL,
  "name" varchar(200) NOT NULL,
  "customer_fee_type" varchar(20) NOT NULL DEFAULT 'percentage',
  "customer_fee_value" numeric(15, 2) NOT NULL DEFAULT '0',
  "specialist_fee_type" varchar(20) NOT NULL DEFAULT 'percentage',
  "specialist_fee_value" numeric(15, 2) NOT NULL DEFAULT '10',
  "min_fee" numeric(15, 2) NOT NULL DEFAULT '0',
  "max_fee" numeric(15, 2),
  "category_id" text,
  "service_id" text,
  "currency" varchar(16) NOT NULL DEFAULT 'TOMAN',
  "effective_from" timestamptz NOT NULL DEFAULT now(),
  "effective_until" timestamptz,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_by" text,
  "created_at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "fee_policies" ADD CONSTRAINT "fee_policies_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "fee_policies" ADD CONSTRAINT "fee_policies_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "fee_policies" ADD CONSTRAINT "fee_policies_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "idx_fee_policies_version_unique" ON "fee_policies" USING btree ("version", "category_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_fee_policies_category_id" ON "fee_policies" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_fee_policies_service_id" ON "fee_policies" USING btree ("service_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_fee_policies_created_by" ON "fee_policies" USING btree ("created_by");--> statement-breakpoint

INSERT INTO "fee_policies" ("id", "version", "name", "customer_fee_type", "customer_fee_value", "specialist_fee_type", "specialist_fee_value", "currency", "is_active")
VALUES ('fee_policy_default_v1', 1, 'سیاست کارمزد پیش‌فرض کاریکسو', 'percentage', '0', 'percentage', '10', 'TOMAN', true)
ON CONFLICT ("id") DO NOTHING;--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "payment_policies" (
  "id" text PRIMARY KEY NOT NULL,
  "version" integer NOT NULL DEFAULT 1,
  "name" varchar(200) NOT NULL,
  "payment_mode" "payment_mode" NOT NULL DEFAULT 'full',
  "contact_unlock_rule" "contact_unlock_rule" NOT NULL DEFAULT 'on_payment',
  "milestone_enabled" boolean NOT NULL DEFAULT false,
  "min_payment" numeric(15, 2) NOT NULL DEFAULT '50000',
  "refund_policy_version" integer NOT NULL DEFAULT 1,
  "dispute_window_hours" integer NOT NULL DEFAULT 72,
  "review_window_hours" integer NOT NULL DEFAULT 48,
  "settlement_policy" varchar(40) NOT NULL DEFAULT 'after_acceptance',
  "fee_policy_id" text,
  "category_id" text,
  "service_id" text,
  "is_default" boolean NOT NULL DEFAULT false,
  "is_active" boolean NOT NULL DEFAULT true,
  "currency" varchar(16) NOT NULL DEFAULT 'TOMAN',
  "created_at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "payment_policies" ADD CONSTRAINT "payment_policies_fee_policy_id_fee_policies_id_fk" FOREIGN KEY ("fee_policy_id") REFERENCES "fee_policies"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "payment_policies" ADD CONSTRAINT "payment_policies_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "payment_policies" ADD CONSTRAINT "payment_policies_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_payment_policies_fee_policy_id" ON "payment_policies" USING btree ("fee_policy_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_payment_policies_category_id" ON "payment_policies" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_payment_policies_service_id" ON "payment_policies" USING btree ("service_id");--> statement-breakpoint

INSERT INTO "payment_policies" ("id", "version", "name", "payment_mode", "contact_unlock_rule", "is_default", "is_active", "fee_policy_id")
VALUES ('pay_policy_default_v1', 1, 'پرداخت کامل پس از انتخاب متخصص', 'full', 'on_payment', true, true, 'fee_policy_default_v1')
ON CONFLICT ("id") DO NOTHING;--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "service_contracts" (
  "id" text PRIMARY KEY NOT NULL,
  "request_id" text NOT NULL,
  "offer_id" text,
  "customer_user_id" text NOT NULL,
  "specialist_id" text NOT NULL,
  "total_amount" numeric(15, 2) NOT NULL,
  "amount_minor" integer NOT NULL,
  "currency" varchar(16) NOT NULL DEFAULT 'TOMAN',
  "customer_fee" numeric(15, 2) NOT NULL DEFAULT '0',
  "specialist_fee" numeric(15, 2) NOT NULL DEFAULT '0',
  "platform_fee" numeric(15, 2) NOT NULL DEFAULT '0',
  "customer_payable" numeric(15, 2) NOT NULL,
  "specialist_net" numeric(15, 2) NOT NULL,
  "fee_policy_id" text,
  "fee_policy_version" integer NOT NULL DEFAULT 1,
  "payment_mode" "payment_mode" NOT NULL DEFAULT 'full',
  "contact_unlock_rule" "contact_unlock_rule" NOT NULL DEFAULT 'on_payment',
  "refund_policy_version" integer NOT NULL DEFAULT 1,
  "dispute_policy_version" integer NOT NULL DEFAULT 1,
  "payment_terms" jsonb DEFAULT '{}'::jsonb,
  "status" varchar(40) NOT NULL DEFAULT 'active',
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "service_contracts" ADD CONSTRAINT "service_contracts_request_id_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "requests"("id") ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "service_contracts" ADD CONSTRAINT "service_contracts_offer_id_offers_id_fk" FOREIGN KEY ("offer_id") REFERENCES "offers"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "service_contracts" ADD CONSTRAINT "service_contracts_customer_user_id_users_id_fk" FOREIGN KEY ("customer_user_id") REFERENCES "users"("id");
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "service_contracts" ADD CONSTRAINT "service_contracts_specialist_id_specialist_profiles_id_fk" FOREIGN KEY ("specialist_id") REFERENCES "specialist_profiles"("id");
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "service_contracts_request_id_unique" ON "service_contracts" USING btree ("request_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_service_contracts_offer_id" ON "service_contracts" USING btree ("offer_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_service_contracts_customer_user_id" ON "service_contracts" USING btree ("customer_user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_service_contracts_specialist_id" ON "service_contracts" USING btree ("specialist_id");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "payment_plans" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "contract_id" text NOT NULL,
  "mode" "payment_mode" NOT NULL DEFAULT 'full',
  "created_at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "payment_plans" ADD CONSTRAINT "payment_plans_contract_id_service_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "service_contracts"("id") ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_payment_plans_contract_id" ON "payment_plans" USING btree ("contract_id");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "payment_milestones" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "contract_id" text NOT NULL,
  "plan_id" uuid,
  "sequence" integer NOT NULL,
  "title" varchar(200) NOT NULL,
  "amount" numeric(15, 2) NOT NULL,
  "amount_minor" integer NOT NULL,
  "currency" varchar(16) NOT NULL DEFAULT 'TOMAN',
  "status" varchar(40) NOT NULL DEFAULT 'pending',
  "payment_id" text,
  "due_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "payment_milestones" ADD CONSTRAINT "payment_milestones_contract_id_service_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "service_contracts"("id") ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "payment_milestones" ADD CONSTRAINT "payment_milestones_plan_id_payment_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "payment_plans"("id") ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "payment_milestones" ADD CONSTRAINT "payment_milestones_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "idx_payment_milestones_contract_seq_unique" ON "payment_milestones" USING btree ("contract_id", "sequence");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_payment_milestones_plan_id" ON "payment_milestones" USING btree ("plan_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_payment_milestones_payment_id" ON "payment_milestones" USING btree ("payment_id");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "ledger_entries" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "transaction_id" uuid NOT NULL,
  "contract_id" text,
  "request_id" text,
  "payment_id" text,
  "refund_id" uuid,
  "settlement_id" uuid,
  "actor_id" text,
  "entry_type" varchar(50) NOT NULL,
  "amount" numeric(15, 2) NOT NULL,
  "amount_minor" integer NOT NULL,
  "currency" varchar(16) NOT NULL DEFAULT 'TOMAN',
  "direction" "ledger_direction" NOT NULL,
  "account" varchar(50) NOT NULL,
  "reference" varchar(255),
  "provider_reference" varchar(255),
  "status" varchar(40) NOT NULL DEFAULT 'posted',
  "metadata" jsonb DEFAULT '{}'::jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_request_id_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "requests"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ledger_entries_transaction_id" ON "ledger_entries" USING btree ("transaction_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ledger_entries_contract_id" ON "ledger_entries" USING btree ("contract_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ledger_entries_request_id" ON "ledger_entries" USING btree ("request_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ledger_entries_payment_id" ON "ledger_entries" USING btree ("payment_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ledger_entries_actor_id" ON "ledger_entries" USING btree ("actor_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ledger_entries_entry_type" ON "ledger_entries" USING btree ("entry_type");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ledger_entries_account" ON "ledger_entries" USING btree ("account");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "payment_attempts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "payment_id" text NOT NULL,
  "idempotency_key" varchar(180),
  "provider" varchar(50) NOT NULL DEFAULT 'mock',
  "gateway_ref" varchar(255),
  "status" varchar(40) NOT NULL DEFAULT 'created',
  "amount_minor" integer NOT NULL,
  "currency" varchar(16) NOT NULL DEFAULT 'TOMAN',
  "error_code" varchar(50),
  "created_at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "payment_attempts" ADD CONSTRAINT "payment_attempts_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_payment_attempts_payment_id" ON "payment_attempts" USING btree ("payment_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "idx_payment_attempts_idempotency_unique" ON "payment_attempts" USING btree ("idempotency_key");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "financial_adjustments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" text NOT NULL,
  "requested_by" text NOT NULL,
  "approved_by" text,
  "status" "financial_adjustment_status" NOT NULL DEFAULT 'pending_approval',
  "amount_minor" integer NOT NULL,
  "currency" varchar(16) NOT NULL DEFAULT 'TOMAN',
  "reason" text NOT NULL,
  "ledger_entry_id" uuid,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "posted_at" timestamptz
);--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "financial_adjustments" ADD CONSTRAINT "financial_adjustments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id");
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "financial_adjustments" ADD CONSTRAINT "financial_adjustments_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "users"("id");
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "financial_adjustments" ADD CONSTRAINT "financial_adjustments_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "users"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_financial_adjustments_user_id" ON "financial_adjustments" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_financial_adjustments_requested_by" ON "financial_adjustments" USING btree ("requested_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_financial_adjustments_approved_by" ON "financial_adjustments" USING btree ("approved_by");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "reconciliation_records" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "provider" varchar(50) NOT NULL,
  "karixo_ref" varchar(255),
  "provider_ref" varchar(255),
  "amount_minor" integer,
  "currency" varchar(16) NOT NULL DEFAULT 'TOMAN',
  "match_status" varchar(40) NOT NULL,
  "notes" text,
  "created_at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_reconciliation_records_provider_ref" ON "reconciliation_records" USING btree ("provider_ref");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_reconciliation_records_karixo_ref" ON "reconciliation_records" USING btree ("karixo_ref");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "risk_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" text,
  "entity_type" varchar(50) NOT NULL,
  "entity_id" text,
  "risk_level" varchar(16) NOT NULL,
  "factors" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "action" varchar(40) NOT NULL DEFAULT 'none',
  "created_at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "risk_events" ADD CONSTRAINT "risk_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_risk_events_user_id" ON "risk_events" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_risk_events_entity" ON "risk_events" USING btree ("entity_type", "entity_id");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "financial_audit_logs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "actor_id" text,
  "actor_role" varchar(40),
  "action" varchar(200) NOT NULL,
  "entity_type" varchar(50) NOT NULL,
  "entity_id" text,
  "before_state" jsonb,
  "after_state" jsonb,
  "amount_minor" integer,
  "currency" varchar(16),
  "reason" text,
  "metadata" jsonb DEFAULT '{}'::jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "financial_audit_logs" ADD CONSTRAINT "financial_audit_logs_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_financial_audit_logs_actor_id" ON "financial_audit_logs" USING btree ("actor_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_financial_audit_logs_entity" ON "financial_audit_logs" USING btree ("entity_type", "entity_id");--> statement-breakpoint

-- Backfill wallet balances as opening ledger entries (payable cache, not custody).
INSERT INTO "ledger_entries" (
  "transaction_id", "actor_id", "entry_type", "amount", "amount_minor", "currency",
  "direction", "account", "reference", "status", "metadata"
)
SELECT
  gen_random_uuid(),
  w."user_id",
  'opening_balance',
  w."available_balance",
  ROUND(w."available_balance")::integer,
  COALESCE(w."currency", 'TOMAN'),
  'credit',
  'specialist_payable_settled',
  w."id",
  'posted',
  jsonb_build_object('source', 'wallet_migration', 'field', 'available_balance')
FROM "wallets" w
WHERE ROUND(w."available_balance")::integer > 0
  AND NOT EXISTS (
    SELECT 1 FROM "ledger_entries" e
    WHERE e."actor_id" = w."user_id" AND e."entry_type" = 'opening_balance' AND e."account" = 'specialist_payable_settled'
  );--> statement-breakpoint

INSERT INTO "ledger_entries" (
  "transaction_id", "actor_id", "entry_type", "amount", "amount_minor", "currency",
  "direction", "account", "reference", "status", "metadata"
)
SELECT
  gen_random_uuid(),
  w."user_id",
  'opening_balance',
  w."locked_balance",
  ROUND(w."locked_balance")::integer,
  COALESCE(w."currency", 'TOMAN'),
  'credit',
  'specialist_payable_pending',
  w."id",
  'posted',
  jsonb_build_object('source', 'wallet_migration', 'field', 'locked_balance')
FROM "wallets" w
WHERE ROUND(w."locked_balance")::integer > 0
  AND NOT EXISTS (
    SELECT 1 FROM "ledger_entries" e
    WHERE e."actor_id" = w."user_id" AND e."entry_type" = 'opening_balance' AND e."account" = 'specialist_payable_pending'
  );
