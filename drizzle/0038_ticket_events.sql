-- ─── 0038 · TICKET EVENT LEDGER (per-ticket history / audit trail) ─────────
-- Additive only: one new table + its indexes. No column is dropped, re-typed or
-- deleted anywhere, and every statement is idempotent so a partially applied
-- deploy can be re-run safely. `ensureTicketSchema()` mirrors the same DDL for
-- installations that boot without running migrations.
--
-- Why a dedicated ledger instead of reusing `activity_logs`:
--   `activity_logs` is the staff audit trail (who did what inside the panel).
--   A ticket record has to be shown to the CUSTOMER as well, so it needs an
--   explicit visibility flag and a shape that is safe to serialize to the person
--   who owns the ticket. Keeping the two apart means the privacy decision is
--   made once, at write time, and can never be re-derived incorrectly.

CREATE TABLE IF NOT EXISTS "ticket_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "ticket_id" uuid NOT NULL REFERENCES "tickets"("id") ON DELETE CASCADE,
  -- Who caused the event. NULL for system events (SLA breach sweep, backfill).
  "actor_id" text REFERENCES "users"("id"),
  "actor_role" varchar(20),
  -- created | assigned | claimed | released | status | priority | category |
  -- team | reply | internal_note | sla_breached | reopened
  "type" varchar(40) NOT NULL,
  "from_value" text,
  "to_value" text,
  "note" text,
  -- public → visible to the ticket owner; staff → internal only.
  "visibility" varchar(10) NOT NULL DEFAULT 'staff',
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_ticket_events_ticket_created"
  ON "ticket_events" ("ticket_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ticket_events_actor_created"
  ON "ticket_events" ("actor_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ticket_events_type_created"
  ON "ticket_events" ("type", "created_at");
--> statement-breakpoint

-- Backfill: give every existing ticket at least its creation record so the
-- customer's history view is never empty on a freshly migrated database.
INSERT INTO "ticket_events" ("ticket_id", "actor_id", "actor_role", "type", "to_value", "visibility", "created_at")
SELECT t."id", t."user_id", 'customer', 'created', t."category", 'public', t."created_at"
FROM "tickets" t
WHERE NOT EXISTS (
  SELECT 1 FROM "ticket_events" e WHERE e."ticket_id" = t."id" AND e."type" = 'created'
);
