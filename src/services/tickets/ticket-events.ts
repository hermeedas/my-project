// ─── KARIXO TICKET EVENT LEDGER ────────────────────────────────────────────
// The single writer for "what happened to this ticket".
//
// Every mutation the ticket system performs (create, claim, assign, release,
// status/priority/category/team change, public reply, internal note, SLA breach,
// re-open) records one row here, and both surfaces read it back through the same
// serializer:
//
//   • the customer sees the `public` rows        (own ticket only)
//   • the staff desk sees every row              (support.tickets.manage)
//   • the super-admin panel sees every row + the actor and the internal note
//
// Why this module exists instead of ad-hoc `activity_logs` writes:
//   1. `visibility` is decided at WRITE time — the privacy decision is made
//      once, where the actor is known, instead of being re-derived per read.
//   2. The label is built here, so a customer, an agent and the super-admin
//      always describe the same event with the same words.
//   3. `recordTicketEvent` NEVER throws: a failed history write must not roll
//      back the operation the user asked for (it is logging, not the contract).
//
// Node runtime only (imports the DB).

import { and, desc, eq, gte, sql } from "drizzle-orm";
import { db } from "@/db";
import { ticketEvents, tickets, users } from "@/db/schema";
import { ensureTicketSchema } from "@/db/ensure-ticket-schema";
import {
  ticketCategory,
  ticketPriority,
  ticketStatus,
  ticketTeam,
} from "@/core/tickets/taxonomy";

export type TicketEventType =
  | "created"
  | "assigned"
  | "claimed"
  | "released"
  | "status"
  | "priority"
  | "category"
  | "team"
  | "reply"
  | "internal_note"
  | "sla_breached"
  | "reopened";

export type TicketEventVisibility = "public" | "staff";

export interface TicketEventRow {
  id: string;
  type: TicketEventType | string;
  /** Persian one-line description, ready to render. */
  label: string;
  fromValue: string | null;
  toValue: string | null;
  note: string | null;
  visibility: TicketEventVisibility | string;
  actor: { id: string; name: string | null; role: string | null } | null;
  createdAt: string;
}

export interface RecordTicketEventInput {
  ticketId: string;
  type: TicketEventType;
  /** NULL for the signed automatic router only. */
  actorId?: string | null;
  actorRole?: string | null;
  fromValue?: string | null;
  toValue?: string | null;
  note?: string | null;
  visibility?: TicketEventVisibility;
  /** Share the exact message timestamp when the event is part of a reply transaction. */
  createdAt?: Date;
}

type TicketTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type TicketConnection = typeof db | TicketTransaction;

/** Default audience per event type — the internal ones are the exception. */
function defaultVisibility(type: TicketEventType): TicketEventVisibility {
  switch (type) {
    case "assigned":
    case "claimed":
    case "released":
    case "internal_note":
    case "sla_breached":
      return "staff";
    default:
      return "public";
  }
}

/** Trims and caps a stored value so a stray payload cannot bloat the ledger. */
function clean(value: string | null | undefined, max = 200): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text ? text.slice(0, max) : null;
}

/** Persian label for one event (shared by the customer page, desk and panel). */
export function describeTicketEvent(input: {
  type: TicketEventType | string;
  fromValue: string | null;
  toValue: string | null;
  actorName?: string | null;
  actorRole?: string | null;
}): string {
  const who = input.actorName?.trim() || "سیستم";

  switch (input.type) {
    case "created":
      return "تیکت ثبت شد";
    case "assigned":
      return input.toValue ? `ارجاع به ${input.toValue}` : "ارجاع تیکت";
    case "claimed":
      return "تیکت توسط کارشناس برداشته شد";
    case "released":
      return "تیکت به صف عمومی بازگردانده شد";
    case "status": {
      const to = ticketStatus(input.toValue).customerLabel;
      const from = input.fromValue ? ticketStatus(input.fromValue).customerLabel : null;
      return from && from !== to ? `وضعیت از «${from}» به «${to}» تغییر کرد` : `وضعیت: ${to}`;
    }
    case "priority": {
      const to = ticketPriority(input.toValue).label;
      return `اولویت به «${to}» تغییر کرد`;
    }
    case "category": {
      const to = ticketCategory(input.toValue).label;
      return `دسته‌بندی به «${to}» تغییر کرد`;
    }
    case "team": {
      const to = input.toValue ? ticketTeam(input.toValue).label : "نامشخص";
      return `تیم مسئول به «${to}» تغییر کرد`;
    }
    case "reply":
      return who === "سیستم" ? "پاسخ جدیدی ثبت شد" : `پاسخ ${who} ثبت شد`;
    case "internal_note":
      return `یادداشت داخلی توسط ${who} ثبت شد`;
    case "sla_breached":
      return "مهلت پاسخ اولیه (SLA) سپری شد";
    case "reopened":
      return "تیکت دوباره باز شد";
    default:
      return "رویداد تیکت";
  }
}

/**
 * Append one history row.
 *
 * Never throws: the caller's real work (the message, the assignment) is the
 * contract, and losing a history line must not fail it. A missing table is
 * healed on the way in, so a fresh database records history from the very
 * first ticket instead of silently dropping it until the next deploy.
 */
export async function recordTicketEvent(input: RecordTicketEventInput, connection: TicketConnection = db): Promise<void> {
  await ensureTicketSchema();
  try {
    await connection.insert(ticketEvents).values({
      ticketId: input.ticketId,
      actorId: input.actorId ?? null,
      actorRole: clean(input.actorRole, 20),
      type: input.type,
      fromValue: clean(input.fromValue),
      toValue: clean(input.toValue),
      note: clean(input.note, 2000),
      visibility: input.visibility ?? defaultVisibility(input.type),
      ...(input.createdAt ? { createdAt: input.createdAt } : {}),
    });
  } catch (err) {
    if (connection !== db) throw err;
    console.warn(
      "[tickets] history write skipped:",
      err instanceof Error ? err.message : err
    );
  }
}

/** Rows visible to `audience` for one ticket, oldest first. */
export async function loadTicketEvents(input: {
  ticketId: string;
  audience: "customer" | "staff";
  limit?: number;
}): Promise<TicketEventRow[]> {
  await ensureTicketSchema();

  const where =
    input.audience === "staff"
      ? eq(ticketEvents.ticketId, input.ticketId)
      : and(eq(ticketEvents.ticketId, input.ticketId), eq(ticketEvents.visibility, "public"));

  const rows = await db
    .select({
      event: ticketEvents,
      actorFirst: users.firstName,
      actorLast: users.lastName,
      actorRole: users.role,
    })
    .from(ticketEvents)
    .leftJoin(users, eq(ticketEvents.actorId, users.id))
    .where(where)
    // Newest first for the query so the cap keeps the RECENT history, then the
    // list is reversed so the UI renders it chronologically.
    .orderBy(desc(ticketEvents.createdAt))
    .limit(Math.min(Math.max(input.limit ?? 200, 1), 500));

  return rows
    .map((row) => {
      const first = row.actorFirst ?? "";
      const last = row.actorLast ?? "";
      const actorName = `${first} ${last}`.trim() || null;
      const actor = row.actorRole
        ? { id: row.event.actorId ?? "", name: actorName, role: String(row.actorRole) }
        : null;

      return {
        id: row.event.id,
        type: row.event.type,
        label: describeTicketEvent({
          type: row.event.type,
          fromValue: row.event.fromValue,
          toValue: row.event.toValue,
          actorName,
          actorRole: row.event.actorRole,
        }),
        fromValue: row.event.fromValue,
        toValue: row.event.toValue,
        note: row.event.note,
        visibility: row.event.visibility,
        actor,
        createdAt: row.event.createdAt.toISOString(),
      } satisfies TicketEventRow;
    })
    .reverse();
}

// ─── Supervisory queries (super-admin oversight) ────────────────────────────

export interface TicketActivityOverview {
  /** Events in the window, per type. */
  byType: Array<{ type: string; count: number }>;
  /** The newest events across the whole platform (supervisor feed). */
  feed: Array<TicketEventRow & { ticketId: string; subject: string | null }>;
  /** Which agent produced how much activity (who is actually working). */
  actors: Array<{
    actorId: string;
    name: string | null;
    role: string | null;
    replies: number;
    internalNotes: number;
    assignments: number;
    lastActiveAt: string | null;
  }>;
}

/**
 * Cross-ticket activity for the super-admin oversight panel.
 *
 * Read-only and aggregate-only: it answers "what is happening in the support
 * organisation right now", which is the supervisory view the desk queue cannot
 * give by design (the desk is per-ticket).
 */
export async function loadTicketActivityOverview(input: {
  sinceHours?: number;
  limit?: number;
}): Promise<TicketActivityOverview> {
  await ensureTicketSchema();

  const sinceHours = Math.min(Math.max(input.sinceHours ?? 168, 1), 24 * 90);
  const since = new Date(Date.now() - sinceHours * 60 * 60 * 1000);
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 200);

  const [byTypeRows, feedRows, actorRows] = await Promise.all([
    db
      .select({ type: ticketEvents.type, count: sql<number>`count(*)::int` })
      .from(ticketEvents)
      .where(gte(ticketEvents.createdAt, since))
      .groupBy(ticketEvents.type)
      .orderBy(desc(sql`count(*)`)),
    db
      .select({
        event: ticketEvents,
        subject: tickets.subject,
        actorFirst: users.firstName,
        actorLast: users.lastName,
        actorRole: users.role,
      })
      .from(ticketEvents)
      .leftJoin(tickets, eq(tickets.id, ticketEvents.ticketId))
      .leftJoin(users, eq(users.id, ticketEvents.actorId))
      .where(gte(ticketEvents.createdAt, since))
      .orderBy(desc(ticketEvents.createdAt))
      .limit(limit),
    db.execute(sql`
      SELECT
        e."actor_id"                                   AS "actorId",
        MAX(NULLIF(TRIM(COALESCE(u."first_name", '') || ' ' || COALESCE(u."last_name", '')), '')) AS "name",
        MAX(u."role"::text)                            AS "role",
        COUNT(*) FILTER (WHERE e."type" = 'reply')::int          AS "replies",
        COUNT(*) FILTER (WHERE e."type" = 'internal_note')::int  AS "internalNotes",
        COUNT(*) FILTER (WHERE e."type" IN ('assigned','claimed'))::int AS "assignments",
        MAX(e."created_at")                            AS "lastActiveAt"
      FROM "ticket_events" e
      LEFT JOIN "users" u ON u."id" = e."actor_id"
      WHERE e."created_at" >= ${since} AND e."actor_id" IS NOT NULL
      GROUP BY e."actor_id"
      ORDER BY COUNT(*) DESC
      LIMIT 50
    `),
  ]);

  return {
    byType: byTypeRows.map((row) => ({ type: row.type, count: Number(row.count) })),
    feed: feedRows.map((row) => {
      const actorName =
        `${row.actorFirst ?? ""} ${row.actorLast ?? ""}`.trim() || null;
      return {
        id: row.event.id,
        type: row.event.type,
        label: describeTicketEvent({
          type: row.event.type,
          fromValue: row.event.fromValue,
          toValue: row.event.toValue,
          actorName,
          actorRole: row.event.actorRole,
        }),
        fromValue: row.event.fromValue,
        toValue: row.event.toValue,
        note: row.event.note,
        visibility: row.event.visibility,
        actor: row.actorRole
          ? { id: row.event.actorId ?? "", name: actorName, role: String(row.actorRole) }
          : null,
        createdAt: row.event.createdAt.toISOString(),
        ticketId: row.event.ticketId,
        subject: row.subject ?? null,
      };
    }),
    actors: (actorRows.rows as Array<Record<string, unknown>>).map((row) => ({
      actorId: String(row.actorId ?? ""),
      name: (row.name as string | null) ?? null,
      role: (row.role as string | null) ?? null,
      replies: Number(row.replies ?? 0),
      internalNotes: Number(row.internalNotes ?? 0),
      assignments: Number(row.assignments ?? 0),
      lastActiveAt: row.lastActiveAt ? new Date(String(row.lastActiveAt)).toISOString() : null,
    })),
  };
}

/** Newest history rows across the platform (used by the oversight feed). */
export async function recentTicketEvents(limit = 20): Promise<TicketEventRow[]> {
  await ensureTicketSchema();
  const rows = await db
    .select()
    .from(ticketEvents)
    .orderBy(desc(ticketEvents.createdAt))
    .limit(Math.min(Math.max(limit, 1), 100));
  return rows.map((row) => ({
    id: row.id,
    type: row.type,
    label: describeTicketEvent({
      type: row.type,
      fromValue: row.fromValue,
      toValue: row.toValue,
    }),
    fromValue: row.fromValue,
    toValue: row.toValue,
    note: row.note,
    visibility: row.visibility,
    actor: null,
    createdAt: row.createdAt.toISOString(),
  }));
}

/** Events of one ticket in chronological order (both audiences, staff only). */
export async function ticketHistoryForStaff(ticketId: string): Promise<TicketEventRow[]> {
  return loadTicketEvents({ ticketId, audience: "staff", limit: 500 });
}
