-- ─── 0037 · TICKET WORKSPACE (routing / SLA / internal notes) ──────────────
-- Additive only: no DROP, no re-typing, no DELETE. Every statement is
-- idempotent so a partially applied deploy can be re-run safely, and the same
-- DDL is mirrored by `ensureTicketSchema()` for installations that boot
-- without running migrations.

-- ── 1. Ownership: which team owns the ticket ────────────────────────────────
ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "team" varchar(20) NOT NULL DEFAULT 'support';
--> statement-breakpoint

-- ── 2. Assignment + SLA ledger ──────────────────────────────────────────────
ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "assigned_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "first_response_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "resolved_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "closed_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "last_message_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "last_customer_message_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "last_staff_message_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "sla_due_at" timestamp with time zone;
--> statement-breakpoint

-- ── 3. Internal notes on the thread ─────────────────────────────────────────
ALTER TABLE "ticket_messages" ADD COLUMN IF NOT EXISTS "is_internal" boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE "ticket_messages" ADD COLUMN IF NOT EXISTS "author_role" varchar(20);
--> statement-breakpoint

-- ── 4. Queue indexes (list + workload queries) ──────────────────────────────
CREATE INDEX IF NOT EXISTS "idx_tickets_status_updated" ON "tickets" ("status", "updated_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_tickets_assignee_status" ON "tickets" ("assigned_to", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_tickets_team_status" ON "tickets" ("team", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ticket_messages_ticket_created" ON "ticket_messages" ("ticket_id", "created_at");
--> statement-breakpoint

-- ── 5. Backfill the ledger for existing rows ────────────────────────────────
-- (a) team follows the category the ticket already carries.
UPDATE "tickets" SET "team" = 'finance'    WHERE "category" IN ('financial', 'payment', 'refund') AND "team" <> 'finance';
--> statement-breakpoint
UPDATE "tickets" SET "team" = 'moderation' WHERE "category" = 'dispute' AND "team" <> 'moderation';
--> statement-breakpoint

-- (b) a ticket that has staff replies already met its first-response SLA.
UPDATE "tickets" t
SET "first_response_at" = m."first_at"
FROM (
  SELECT tm."ticket_id", MIN(tm."created_at") AS "first_at"
  FROM "ticket_messages" tm
  GROUP BY tm."ticket_id"
) m
WHERE m."ticket_id" = t."id" AND t."first_response_at" IS NULL AND t."assigned_to" IS NOT NULL;
--> statement-breakpoint

-- (c) the last-activity columns back the "unread" badges.
UPDATE "tickets" SET "last_message_at" = "updated_at" WHERE "last_message_at" IS NULL;
--> statement-breakpoint

-- (d) SLA deadline for open tickets only (closed work is not measured).
UPDATE "tickets"
SET "sla_due_at" = "created_at" + CASE
  WHEN "priority" = 'urgent' THEN interval '2 hours'
  WHEN "priority" = 'high'   THEN interval '8 hours'
  WHEN "priority" = 'low'    THEN interval '72 hours'
  ELSE interval '24 hours'
END
WHERE "sla_due_at" IS NULL AND "status" NOT IN ('resolved', 'closed');
