// ─── LOCAL/TEST TICKET SCHEMA REPAIR ──────────────────────────────────────
// This additive repair is retained for local/test fixtures. Production returns
// before issuing DDL; schema changes run only in release using the separate
// MIGRATION_DATABASE_URL. A production schema mismatch must surface as an
// application error rather than elevate the web runtime credential.

import { sql } from "drizzle-orm";
import { db } from "@/db";

let ensured: Promise<void> | null = null;

async function columnExists(table: string, column: string): Promise<boolean> {
  const res = await db.execute(sql`
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = ${table} AND column_name = ${column}
    LIMIT 1
  `);
  return res.rows.length > 0;
}

async function tableExists(table: string): Promise<boolean> {
  const res = await db.execute(sql`
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = ${table}
    LIMIT 1
  `);
  return res.rows.length > 0;
}

const TICKET_COLUMNS: Array<[name: string, ddl: string]> = [
  ["team", `ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "team" varchar(20) NOT NULL DEFAULT 'support'`],
  ["assigned_at", `ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "assigned_at" timestamptz`],
  ["first_response_at", `ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "first_response_at" timestamptz`],
  ["resolved_at", `ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "resolved_at" timestamptz`],
  ["closed_at", `ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "closed_at" timestamptz`],
  ["last_message_at", `ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "last_message_at" timestamptz`],
  [
    "last_customer_message_at",
    `ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "last_customer_message_at" timestamptz`,
  ],
  [
    "last_staff_message_at",
    `ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "last_staff_message_at" timestamptz`,
  ],
  ["sla_due_at", `ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "sla_due_at" timestamptz`],
];

/**
 * The per-ticket history ledger (`drizzle/0038_ticket_events.sql`).
 * Created here as well so an installation that boots without migrations still
 * gets the history — the services write to this table on every mutation.
 */
const TICKET_EVENTS_DDL = [
  `CREATE TABLE IF NOT EXISTS "ticket_events" (
     "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
     "ticket_id" uuid NOT NULL REFERENCES "tickets"("id") ON DELETE CASCADE,
     "actor_id" text REFERENCES "users"("id"),
     "actor_role" varchar(20),
     "type" varchar(40) NOT NULL,
     "from_value" text,
     "to_value" text,
     "note" text,
     "visibility" varchar(10) NOT NULL DEFAULT 'staff',
     "created_at" timestamp with time zone NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS "idx_ticket_events_ticket_created" ON "ticket_events" ("ticket_id", "created_at")`,
  `CREATE INDEX IF NOT EXISTS "idx_ticket_events_actor_created" ON "ticket_events" ("actor_id", "created_at")`,
  `CREATE INDEX IF NOT EXISTS "idx_ticket_events_type_created" ON "ticket_events" ("type", "created_at")`,
];

async function apply(): Promise<void> {
  const hasTickets = await tableExists("tickets");
  const hasMessages = await tableExists("ticket_messages");
  if (!hasTickets) return; // nothing to heal yet — migrations create the tables

  for (const [name, ddl] of TICKET_COLUMNS) {
    if (await columnExists("tickets", name)) continue;
    await db.execute(sql.raw(ddl));
  }

  if (hasMessages) {
    if (!(await columnExists("ticket_messages", "is_internal"))) {
      await db.execute(
        sql`ALTER TABLE "ticket_messages" ADD COLUMN IF NOT EXISTS "is_internal" boolean NOT NULL DEFAULT false`
      );
    }
    if (!(await columnExists("ticket_messages", "author_role"))) {
      await db.execute(
        sql`ALTER TABLE "ticket_messages" ADD COLUMN IF NOT EXISTS "author_role" varchar(20)`
      );
    }
  }

  await db.execute(
    sql`CREATE INDEX IF NOT EXISTS "idx_tickets_status_updated" ON "tickets" ("status", "updated_at")`
  );
  await db.execute(
    sql`CREATE INDEX IF NOT EXISTS "idx_tickets_assignee_status" ON "tickets" ("assigned_to", "status")`
  );
  await db.execute(
    sql`CREATE INDEX IF NOT EXISTS "idx_tickets_team_status" ON "tickets" ("team", "status")`
  );
  if (hasMessages) {
    await db.execute(
      sql`CREATE INDEX IF NOT EXISTS "idx_ticket_messages_ticket_created" ON "ticket_messages" ("ticket_id", "created_at")`
    );
  }

  // History ledger: created for every installation, never only via migrations.
  for (const ddl of TICKET_EVENTS_DDL) {
    await db.execute(sql.raw(ddl));
  }
}

/**
 * Ensures the ticket workspace columns exist. Never throws, resolves on a
 * healthy database in a single round-trip.
 */
export function ensureTicketSchema(): Promise<void> {
  // Schema changes run only through the separately credentialed release
  // migration. An RLS-scoped runtime/test connection never self-heals with DDL.
  if (process.env.NODE_ENV === "production" || process.env.DATABASE_RLS_CONTEXT_ENABLED === "true") {
    return Promise.resolve();
  }
  if (!ensured) {
    ensured = apply().catch((err) => {
      // Allow a retry on the next request and keep the failure observable.
      ensured = null;
      console.warn(
        "[tickets] schema self-heal skipped:",
        err instanceof Error ? err.message : err
      );
    });
  }
  return ensured;
}

/** Test/ops hook: forget the cached result after a manual migration. */
export function resetTicketSchemaCache(): void {
  ensured = null;
}
