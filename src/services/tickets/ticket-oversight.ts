// ─── KARIXO TICKET OVERSIGHT (SUPERVISORY AGGREGATES) ──────────────────────
// The desk answers "what is in my queue". This module answers the question the
// super admin actually has: "how is the support organisation performing right
// now, and where is it failing".
//
// It is read-only and deliberately aggregate-first:
//   • SLA health        — breached / due soon / met-rate / average first reply
//   • distribution      — per team, per agent, and the unassigned ageing buckets
//   • escalation list   — the concrete tickets that need a supervisor today
//   • activity ledger   — who is working, what they did (from ticket_events)
//
// Everything is computed from the ticket tables themselves (never from a cached
// counter), so the numbers cannot drift from the queue the agents see.
//
// Node runtime only (imports the DB).

import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { tickets, users } from "@/db/schema";
import { ensureTicketSchema } from "@/db/ensure-ticket-schema";
import { ticketCategory, ticketTeam, ticketStatus } from "@/core/tickets/taxonomy";
import { ASSIGNABLE_ROLES } from "./ticket-routing";
import { loadTicketActivityOverview, type TicketActivityOverview } from "./ticket-events";

const ACTIVE_STATUSES = ["open", "in_progress", "waiting_user"] as const;
const OPEN_STATUSES = ["open", "in_progress"] as const;

export interface OversightAgentRow {
  userId: string;
  name: string | null;
  role: string;
  isActive: boolean;
  /** Tickets currently on this person's desk (open/in progress/waiting). */
  active: number;
  /** Everything ever assigned. */
  totalAssigned: number;
  /** Closed or resolved inside the window. */
  resolvedInWindow: number;
  /** Public replies inside the window (from the event ledger). */
  repliesInWindow: number;
  /** Unanswered tickets past their first-response deadline. */
  breached: number;
  avgFirstResponseMinutes: number | null;
  lastActivityAt: string | null;
  /** active ÷ the ideal share of the queue; 0 when the queue is empty. */
  loadShare: number;
}

export interface OversightTeamRow {
  team: string;
  label: string;
  active: number;
  unassigned: number;
  breached: number;
  resolvedInWindow: number;
}

export interface TicketOversight {
  generatedAt: string;
  windowDays: number;
  totals: {
    all: number;
    active: number;
    unassigned: number;
    breached: number;
    dueSoon: number;
    createdInWindow: number;
    resolvedInWindow: number;
    /** % of first responses inside the deadline (window). */
    slaMetRate: number | null;
    avgFirstResponseMinutes: number | null;
    /** Median age of an unassigned active ticket, in minutes. */
    unassignedMedianAgeMinutes: number | null;
  };
  statusMix: Array<{ status: string; label: string; count: number }>;
  teams: OversightTeamRow[];
  agents: OversightAgentRow[];
  /** Ageing of the unassigned queue — the supervisor's first warning sign. */
  ageing: Array<{ bucket: string; label: string; count: number }>;
  escalations: Array<{
    id: string;
    subject: string;
    status: string;
    statusLabel: string;
    priority: string;
    category: string;
    categoryLabel: string;
    categoryIcon: string;
    team: string;
    sla: string;
    slaDueAt: string | null;
    createdAt: string;
    ageMinutes: number;
    requester: string | null;
    assignee: string | null;
    reason: string;
  }>;
  activity: TicketActivityOverview;
}

/** Whole minutes between two dates (never negative). */
function minutesBetween(from: Date | null | undefined, to: Date): number | null {
  if (!from) return null;
  const value = new Date(from).getTime();
  if (Number.isNaN(value)) return null;
  return Math.max(0, Math.round((to.getTime() - value) / 60000));
}

function round(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n) : null;
}

/**
 * Build the supervision dashboard payload.
 *
 * `windowDays` bounds every "in window" figure (default 7 days) so the numbers
 * stay comparable between refresh cycles; lifetime counters are labelled.
 */
export async function loadTicketOversight(input: {
  windowDays?: number;
  escalationLimit?: number;
} = {}): Promise<TicketOversight> {
  await ensureTicketSchema();

  const windowDays = Math.min(Math.max(input.windowDays ?? 7, 1), 90);
  const escalationLimit = Math.min(Math.max(input.escalationLimit ?? 12, 1), 50);
  const now = new Date();
  const windowStart = new Date(now.getTime() - windowDays * 24 * 60 * 60 * 1000);

  const assignable = [...ASSIGNABLE_ROLES];

  const [totalsRow, statusRows, teamRows, agentRows, ageingRows, escalationRows, activity] =
    await Promise.all([
      // ── Headline numbers ──────────────────────────────────────────────────
      db.execute(sql`
        SELECT
          COUNT(*)::int                                                             AS "all",
          COUNT(*) FILTER (WHERE t."status" IN ('open','in_progress','waiting_user'))::int AS "active",
          COUNT(*) FILTER (WHERE t."assigned_to" IS NULL AND t."status" IN ('open','in_progress'))::int AS "unassigned",
          COUNT(*) FILTER (
            WHERE t."first_response_at" IS NULL
              AND t."sla_due_at" IS NOT NULL
              AND t."sla_due_at" < now()
              AND t."status" NOT IN ('resolved','closed')
          )::int AS "breached",
          COUNT(*) FILTER (
            WHERE t."first_response_at" IS NULL
              AND t."sla_due_at" IS NOT NULL
              AND t."sla_due_at" >= now()
              AND t."sla_due_at" < now() + interval '1 hour'
              AND t."status" NOT IN ('resolved','closed')
          )::int AS "dueSoon",
          COUNT(*) FILTER (WHERE t."created_at" >= ${windowStart})::int AS "createdInWindow",
          COUNT(*) FILTER (
            WHERE (t."status" IN ('resolved','closed'))
              AND COALESCE(t."resolved_at", t."closed_at", t."updated_at") >= ${windowStart}
          )::int AS "resolvedInWindow",
          COUNT(*) FILTER (
            WHERE t."first_response_at" IS NOT NULL
              AND t."first_response_at" >= ${windowStart}
              AND t."sla_due_at" IS NOT NULL
          )::int AS "answeredWithSla",
          COUNT(*) FILTER (
            WHERE t."first_response_at" IS NOT NULL
              AND t."first_response_at" >= ${windowStart}
              AND t."sla_due_at" IS NOT NULL
              AND t."first_response_at" <= t."sla_due_at"
          )::int AS "answeredInTime",
          AVG(
            EXTRACT(EPOCH FROM (t."first_response_at" - t."created_at")) / 60
          ) FILTER (
            WHERE t."first_response_at" IS NOT NULL AND t."first_response_at" >= ${windowStart}
          ) AS "avgFirstResponseMinutes",
          PERCENTILE_CONT(0.5) WITHIN GROUP (
            ORDER BY EXTRACT(EPOCH FROM (now() - t."created_at")) / 60
          ) FILTER (WHERE t."assigned_to" IS NULL AND t."status" IN ('open','in_progress')) AS "unassignedMedianAge"
        FROM "tickets" t
      `),
      // ── Status mix ────────────────────────────────────────────────────────
      db
        .select({ status: tickets.status, count: sql<number>`count(*)::int` })
        .from(tickets)
        .groupBy(tickets.status),
      // ── Per team ──────────────────────────────────────────────────────────
      db.execute(sql`
        SELECT
          COALESCE(NULLIF(t."team", ''), 'support')                                    AS "team",
          COUNT(*) FILTER (WHERE t."status" IN ('open','in_progress','waiting_user'))::int AS "active",
          COUNT(*) FILTER (WHERE t."assigned_to" IS NULL AND t."status" IN ('open','in_progress'))::int AS "unassigned",
          COUNT(*) FILTER (
            WHERE t."first_response_at" IS NULL AND t."sla_due_at" IS NOT NULL
              AND t."sla_due_at" < now() AND t."status" NOT IN ('resolved','closed')
          )::int AS "breached",
          COUNT(*) FILTER (
            WHERE t."status" IN ('resolved','closed')
              AND COALESCE(t."resolved_at", t."closed_at", t."updated_at") >= ${windowStart}
          )::int AS "resolvedInWindow"
        FROM "tickets" t
        GROUP BY COALESCE(NULLIF(t."team", ''), 'support')
      `),
      // ── Per agent (only the roles that can own a ticket) ──────────────────
      db.execute(sql`
        SELECT
          u."id"                                        AS "userId",
          NULLIF(TRIM(COALESCE(u."first_name", '') || ' ' || COALESCE(u."last_name", '')), '') AS "name",
          u."role"::text                                AS "role",
          u."is_active"                                 AS "isActive",
          COUNT(t."id") FILTER (
            WHERE t."status" IN ('open','in_progress','waiting_user')
          )::int AS "active",
          COUNT(t."id")::int AS "totalAssigned",
          COUNT(t."id") FILTER (
            WHERE t."status" IN ('resolved','closed')
              AND COALESCE(t."resolved_at", t."closed_at", t."updated_at") >= ${windowStart}
          )::int AS "resolvedInWindow",
          COUNT(t."id") FILTER (
            WHERE t."first_response_at" IS NULL AND t."sla_due_at" IS NOT NULL
              AND t."sla_due_at" < now() AND t."status" NOT IN ('resolved','closed')
          )::int AS "breached",
          AVG(EXTRACT(EPOCH FROM (t."first_response_at" - t."created_at")) / 60) FILTER (
            WHERE t."first_response_at" IS NOT NULL AND t."first_response_at" >= ${windowStart}
          ) AS "avgFirstResponseMinutes",
          MAX(t."updated_at") AS "lastActivityAt"
        FROM "users" u
        LEFT JOIN "tickets" t ON t."assigned_to" = u."id"
        WHERE u."role"::text IN (${sql.join(assignable.map((r) => sql`${r}`), sql`, `)})
          AND u."deleted_at" IS NULL
        GROUP BY u."id", u."first_name", u."last_name", u."role", u."is_active"
        ORDER BY "active" DESC, "totalAssigned" DESC
      `),
      // ── Unassigned ageing ─────────────────────────────────────────────────
      db.execute(sql`
        SELECT
          COUNT(*) FILTER (WHERE now() - t."created_at" < interval '1 hour')::int AS "under1h",
          COUNT(*) FILTER (WHERE now() - t."created_at" >= interval '1 hour'
                             AND now() - t."created_at" < interval '4 hours')::int AS "1to4h",
          COUNT(*) FILTER (WHERE now() - t."created_at" >= interval '4 hours'
                             AND now() - t."created_at" < interval '24 hours')::int AS "4to24h",
          COUNT(*) FILTER (WHERE now() - t."created_at" >= interval '24 hours')::int AS "over24h"
        FROM "tickets" t
        WHERE t."assigned_to" IS NULL AND t."status" IN ('open','in_progress')
      `),
      // ── The tickets that need a supervisor today ──────────────────────────
      db
        .select({
          id: tickets.id,
          subject: tickets.subject,
          status: tickets.status,
          priority: tickets.priority,
          category: tickets.category,
          team: tickets.team,
          slaDueAt: tickets.slaDueAt,
          firstResponseAt: tickets.firstResponseAt,
          createdAt: tickets.createdAt,
          assignedTo: tickets.assignedTo,
          requesterFirst: users.firstName,
          requesterLast: users.lastName,
        })
        .from(tickets)
        .leftJoin(users, eq(users.id, tickets.userId))
        .where(
          and(
            inArray(tickets.status, ACTIVE_STATUSES),
            // Two independent reasons a supervisor has to look at a ticket:
            // nobody owns an important one, or the first-response deadline is
            // already gone.
            sql`(
              (${tickets.assignedTo} IS NULL AND ${tickets.priority} IN ('urgent','high'))
              OR (
                ${tickets.firstResponseAt} IS NULL
                AND ${tickets.slaDueAt} IS NOT NULL
                AND ${tickets.slaDueAt} < now()
              )
            )`
          )
        )
        .orderBy(
          sql`CASE ${tickets.priority} WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END`,
          tickets.createdAt
        )
        .limit(escalationLimit),
      loadTicketActivityOverview({ sinceHours: windowDays * 24, limit: 25 }),
    ]);

  const totals = (totalsRow.rows[0] ?? {}) as Record<string, unknown>;
  const answeredWithSla = Number(totals.answeredWithSla ?? 0);
  const answeredInTime = Number(totals.answeredInTime ?? 0);

  const statusCounts = new Map(statusRows.map((row) => [String(row.status), Number(row.count)]));
  const statusMix = ["open", "in_progress", "waiting_user", "resolved", "closed"].map((status) => ({
    status,
    label: ticketStatus(status).label,
    count: statusCounts.get(status) ?? 0,
  }));

  const teams = (teamRows.rows as Array<Record<string, unknown>>).map((row) => ({
    team: String(row.team ?? "support"),
    label: ticketTeam(String(row.team ?? "support")).label,
    active: Number(row.active ?? 0),
    unassigned: Number(row.unassigned ?? 0),
    breached: Number(row.breached ?? 0),
    resolvedInWindow: Number(row.resolvedInWindow ?? 0),
  }));

  const repliesByActor = new Map(
    activity.actors.map((actor) => [actor.actorId, actor.replies])
  );
  const queueTotal = teams.reduce((sum, t) => sum + t.active, 0);

  const agents: OversightAgentRow[] = (agentRows.rows as Array<Record<string, unknown>>).map(
    (row) => {
      const active = Number(row.active ?? 0);
      return {
        userId: String(row.userId ?? ""),
        name: (row.name as string | null) ?? null,
        role: String(row.role ?? ""),
        isActive: Boolean(row.isActive),
        active,
        totalAssigned: Number(row.totalAssigned ?? 0),
        resolvedInWindow: Number(row.resolvedInWindow ?? 0),
        repliesInWindow: repliesByActor.get(String(row.userId ?? "")) ?? 0,
        breached: Number(row.breached ?? 0),
        avgFirstResponseMinutes: round(row.avgFirstResponseMinutes),
        lastActivityAt: row.lastActivityAt ? new Date(String(row.lastActivityAt)).toISOString() : null,
        loadShare: queueTotal > 0 ? Math.round((active / queueTotal) * 1000) / 10 : 0,
      };
    }
  );

  const ageingRow = (ageingRows.rows[0] ?? {}) as Record<string, unknown>;
  const ageing = [
    { bucket: "under1h", label: "کمتر از ۱ ساعت", count: Number(ageingRow.under1h ?? 0) },
    { bucket: "1to4h", label: "۱ تا ۴ ساعت", count: Number(ageingRow["1to4h"] ?? 0) },
    { bucket: "4to24h", label: "۴ تا ۲۴ ساعت", count: Number(ageingRow["4to24h"] ?? 0) },
    { bucket: "over24h", label: "بیش از ۲۴ ساعت", count: Number(ageingRow.over24h ?? 0) },
  ];

  const assigneeIds = Array.from(
    new Set(escalationRows.map((row) => row.assignedTo).filter((v): v is string => Boolean(v)))
  );
  const assigneeNames = new Map<string, string | null>();
  if (assigneeIds.length > 0) {
    const rows = await db
      .select({ id: users.id, firstName: users.firstName, lastName: users.lastName })
      .from(users)
      .where(inArray(users.id, assigneeIds));
    rows.forEach((row) =>
      assigneeNames.set(row.id, `${row.firstName ?? ""} ${row.lastName ?? ""}`.trim() || null)
    );
  }

  const escalations = escalationRows.map((row) => {
    const dueAt = row.slaDueAt ? new Date(row.slaDueAt) : null;
    const breached = !row.firstResponseAt && dueAt !== null && dueAt.getTime() < now.getTime();
    const unassigned = !row.assignedTo;
    const category = ticketCategory(row.category);
    return {
      id: row.id,
      subject: row.subject,
      status: row.status,
      statusLabel: ticketStatus(row.status).label,
      priority: row.priority,
      category: category.id,
      categoryLabel: category.label,
      categoryIcon: category.icon,
      team: row.team,
      sla: breached ? "breached" : unassigned ? "unassigned" : "on_track",
      slaDueAt: row.slaDueAt ? new Date(row.slaDueAt).toISOString() : null,
      createdAt: row.createdAt.toISOString(),
      ageMinutes: minutesBetween(row.createdAt, now) ?? 0,
      requester: `${row.requesterFirst ?? ""} ${row.requesterLast ?? ""}`.trim() || null,
      assignee: row.assignedTo ? assigneeNames.get(row.assignedTo) ?? null : null,
      reason: breached ? "مهلت پاسخ اولیه سپری شده" : "تیکت مهم بدون صاحب در صف مانده است",
    };
  });

  return {
    generatedAt: now.toISOString(),
    windowDays,
    totals: {
      all: Number(totals.all ?? 0),
      active: Number(totals.active ?? 0),
      unassigned: Number(totals.unassigned ?? 0),
      breached: Number(totals.breached ?? 0),
      dueSoon: Number(totals.dueSoon ?? 0),
      createdInWindow: Number(totals.createdInWindow ?? 0),
      resolvedInWindow: Number(totals.resolvedInWindow ?? 0),
      slaMetRate:
        answeredWithSla > 0 ? Math.round((answeredInTime / answeredWithSla) * 1000) / 10 : null,
      avgFirstResponseMinutes: round(totals.avgFirstResponseMinutes),
      unassignedMedianAgeMinutes: round(totals.unassignedMedianAge),
    },
    statusMix,
    teams,
    agents,
    ageing,
    escalations,
    activity,
  };
}

/** Cheap counter used by the super-admin landing page. */
export async function countOpenCriticalTickets(): Promise<number> {
  await ensureTicketSchema();
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(tickets)
    .where(
      and(
        inArray(tickets.status, OPEN_STATUSES),
        isNull(tickets.assignedTo),
        inArray(tickets.priority, ["urgent", "high"])
      )
    );
  return Number(row?.count ?? 0);
}

/** Recently created tickets (supervisor "latest intake" widget). */
export async function latestTickets(limit = 5) {
  await ensureTicketSchema();
  return db
    .select({
      id: tickets.id,
      subject: tickets.subject,
      status: tickets.status,
      priority: tickets.priority,
      category: tickets.category,
      createdAt: tickets.createdAt,
    })
    .from(tickets)
    .orderBy(desc(tickets.createdAt))
    .limit(Math.min(Math.max(limit, 1), 20));
}
