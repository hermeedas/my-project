ALTER TYPE "public"."offer_status" ADD VALUE 'expired';--> statement-breakpoint
CREATE TABLE "specialist_bank_cards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"specialist_id" text NOT NULL,
	"bank_name" varchar(100) NOT NULL,
	"card_holder_name" varchar(150) NOT NULL,
	"masked_pan" varchar(20) NOT NULL,
	"pan_hash" varchar(64) NOT NULL,
	"iban" varchar(34) NOT NULL,
	"verification_status" "verification_status" DEFAULT 'pending' NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "specialist_portfolio" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"specialist_id" text NOT NULL,
	"title" varchar(200) NOT NULL,
	"description" text,
	"category_id" text,
	"image_url" text,
	"project_date" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_blocks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"blocker_id" text NOT NULL,
	"blocked_id" text NOT NULL,
	"conversation_id" text,
	"reason" varchar(200),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "specialist_profiles" ADD COLUMN "min_project_price" numeric(15, 2);--> statement-breakpoint
ALTER TABLE "specialist_profiles" ADD COLUMN "hourly_rate" numeric(15, 2);--> statement-breakpoint
ALTER TABLE "specialist_profiles" ADD COLUMN "work_hours" jsonb;--> statement-breakpoint
ALTER TABLE "specialist_profiles" ADD COLUMN "work_history" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "specialist_profiles" ADD COLUMN "trust_score" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "specialist_bank_cards" ADD CONSTRAINT "specialist_bank_cards_specialist_id_specialist_profiles_id_fk" FOREIGN KEY ("specialist_id") REFERENCES "public"."specialist_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "specialist_portfolio" ADD CONSTRAINT "specialist_portfolio_specialist_id_specialist_profiles_id_fk" FOREIGN KEY ("specialist_id") REFERENCES "public"."specialist_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "specialist_portfolio" ADD CONSTRAINT "specialist_portfolio_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_blocks" ADD CONSTRAINT "user_blocks_blocker_id_users_id_fk" FOREIGN KEY ("blocker_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_blocks" ADD CONSTRAINT "user_blocks_blocked_id_users_id_fk" FOREIGN KEY ("blocked_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_blocks" ADD CONSTRAINT "user_blocks_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_bank_cards_specialist_pan_unique" ON "specialist_bank_cards" USING btree ("specialist_id","pan_hash");--> statement-breakpoint
CREATE INDEX "idx_bank_cards_specialist_id" ON "specialist_bank_cards" USING btree ("specialist_id");--> statement-breakpoint
CREATE INDEX "idx_portfolio_specialist_id" ON "specialist_portfolio" USING btree ("specialist_id");--> statement-breakpoint
CREATE UNIQUE INDEX "idx_user_blocks_pair_unique" ON "user_blocks" USING btree ("blocker_id","blocked_id");--> statement-breakpoint
CREATE INDEX "idx_user_blocks_blocked_id" ON "user_blocks" USING btree ("blocked_id");