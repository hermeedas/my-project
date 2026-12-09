// ─── KARIXO TICKET ROUTING (LOAD-BALANCED DISTRIBUTION) ────────────────────
// A ticket must reach a human quickly. Picking "whoever opens the desk first"
// produces exactly the failure mode the support team complained about: two
// agents on the same ticket while five others wait in silence.
//
// The router therefore assigns at CREATION time, using a deterministic,
// database-backed score:
//
//   weight = Σ weight(open ticket priority)      (urgent 8 · high 4 · normal 2 · low 1)
//
// The agent with the smallest weight wins. Ties are broken by
// `MAX(assigned_at)` — the person who has been idle the longest goes first —
// and finally by user id so two concurrent requests can never both "win".
//
// Properties that matter in production:
//   • determinism: the same workload always yields the same agent, so the
//     behaviour is testable (see `pickLeastLoaded`, pure and exported);
//   • idempotency: assigning to the current owner is a no-op, so a retry after
//     a timeout cannot steal a ticket from someone else;
//   • never blind: if no eligible agent is available the ticket stays in the
//     unassigned queue (`status = open`, `assigned_to = NULL`) instead of being
//     attached to an absent person;
//   • auditable: every assignment writes an activity-log entry.
//
// Node runtime only (imports the DB).

import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { signRlsDatabaseAction } from "@/db/rls-identity";
import { tickets, users } from "@/db/schema";
import { ensureTicketSchema } from "@/db/ensure-ticket-schema";
import { logActivity } from "@/app/api/_lib/activity";
import { createNotification } from "@/app/api/_lib/notify";
import {
  assignmentPoolRoles,
  normalizeTicketPriority,
  ticketPriority,
  ticketTeam,
  type TicketPriority,
  type TicketTeam,
} from "@/core/tickets/taxonomy";
import { recordTicketEvent } from "./ticket-events";

/** Roles that a ticket may be assigned to. */
export const ASSIGNABLE_ROLES = ["support_agent", "admin", "super_admin"] as const;

export interface AgentLoad {
  userId: string;
  firstName: string | null;
  lastName: string | null;
  role: string;
  /** Tickets in the open / in-progress buckets. */
  openCount: number;
  /** Priority-weighted open load — the routing score. */
  weight: number;
  /** When this person last received a ticket (ISO string or null). */
  lastAssignedAt: string | null;
}

/**
 * Pure picker: given the workload snapshot, who should receive the ticket?
 *
 * Exported and free of I/O so the distribution rule can be unit-tested without
 * a database (see `src/tests/ticket-system.test.ts`).
 */
export function pickLeastLoaded(
  agents: readonly AgentLoad[],
  options: { priority?: TicketPriority; exclude?: readonly string[] } = {}
): AgentLoad | null {
  const { priority = "normal", exclude = [] } = options;
  const candidates = agents.filter((agent) => !exclude.includes(agent.userId));
  if (candidates.length === 0) return null;

  // A ticket that is already heavy should not be dumped on the busiest person.
  const projected = (agent: AgentLoad) => agent.weight + ticketPriority(priority).weight;

  return [...candidates].sort((a, b) => {
    const diff = projected(a) - projected(b);
    if (diff !== 0) return diff;
    // Never-assigned agents come first (null < any timestamp).
    const at = a.lastAssignedAt ? Date.parse(a.lastAssignedAt) : 0;
    const bt = b.lastAssignedAt ? Date.parse(b.lastAssignedAt) : 0;
    if (at !== bt) return at - bt;
    return a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0;
  })[0];
}

/** Current workload of the agents eligible for `team`. */
export async function loadAgentWorkload(team?: TicketTeam): Promise<AgentLoad[]> {
  await ensureTicketSchema();

  // The pool is the union of the team's roles, intersected with the roles the
  // platform lets own a ticket at all (financial_manager/moderator escalate
  // through `team`, they do not take ownership — they lack `ticket.manage`).
  const teamRoles = team ? assignmentPoolRoles(team) : [];
  const roles = Array.from(
    new Set(ASSIGNABLE_ROLES.filter((role) => (teamRoles.length ? teamRoles.includes(role) : true)))
  );

  const result = await db.execute(sql`
    SELECT
      u.id                                   AS "userId",
      u.first_name                           AS "firstName",
      u.last_name                            AS "lastName",
      u.role                                 AS "role",
      COUNT(t.id)                            AS "openCount",
      COALESCE(SUM(CASE t.priority
        WHEN 'urgent' THEN 8
        WHEN 'high'   THEN 4
        WHEN 'normal' THEN 2
        ELSE 1 END), 0)                      AS "weight",
      MAX(t.assigned_at)                     AS "lastAssignedAt"
    FROM users u
    LEFT JOIN tickets t
      ON t.assigned_to = u.id
     AND t.status NOT IN ('resolved', 'closed')
    WHERE u.role::text = ANY(${sql.raw(`ARRAY[${roles.map((r) => `'${r}'`).join(",")}]::text[]`)})
      AND u.is_active = true
      AND u.deleted_at IS NULL
      AND u.suspended_at IS NULL
    GROUP BY u.id, u.first_name, u.last_name, u.role
  `);

  return (result.rows as Record<string, unknown>[]).map((row) => ({
    userId: String(row.userId),
    firstName: (row.firstName as string | null) ?? null,
    lastName: (row.lastName as string | null) ?? null,
    role: String(row.role),
    openCount: Number(row.openCount ?? 0),
    weight: Number(row.weight ?? 0),
    lastAssignedAt: row.lastAssignedAt ? new Date(row.lastAssignedAt as string).toISOString() : null,
  }));
}

export interface AssignmentResult {
  assigned: boolean;
  agentId: string | null;
  agentName: string | null;
  reason: "assigned" | "already_assigned" | "no_agent" | "ticket_missing";
}

/**
 * Assign a ticket (or leave it in the queue when `agentId` is null).
 *
 * `actorId` is the staff member performing the change ("auto" for the router).
 * Ownership is written together with the ledger columns so the SLA and the
 * workload maths can never drift from the assignment itself.
 */
export async function assignTicket(input: {
  ticketId: string;
  agentId: string | null;
  actorId: string;
  reason?: string;
  /** skip re-assignment when the ticket already belongs to `agentId` */
  idempotent?: boolean;
}): Promise<AssignmentResult> {
  await ensureTicketSchema();

  const [ticket] = await db
    .select({
      id: tickets.id,
      assignedTo: tickets.assignedTo,
      subject: tickets.subject,
      userId: tickets.userId,
      team: tickets.team,
    })
    .from(tickets)
    .where(eq(tickets.id, input.ticketId))
    .limit(1);

  if (!ticket) return { assigned: false, agentId: null, agentName: null, reason: "ticket_missing" };
  if (ticket.assignedTo === input.agentId && input.idempotent !== false) {
    const [current] = input.agentId
      ? await db
          .select({ firstName: users.firstName, lastName: users.lastName })
          .from(users)
          .where(eq(users.id, input.agentId))
          .limit(1)
      : [];
    return {
      assigned: Boolean(input.agentId),
      agentId: input.agentId,
      agentName: name(current),
      reason: "already_assigned",
    };
  }

  const mutation = await db.transaction(async (tx) => {
    const [locked] = await tx.select().from(tickets).where(eq(tickets.id, ticket.id)).for("update").limit(1);
    if (!locked) return { applied: false, assignedTo: null as string | null };
    if (locked.assignedTo === input.agentId) return { applied: false, assignedTo: locked.assignedTo };

    if (input.actorId === "auto") {
      // Local owner-role fixtures intentionally bypass the runtime RLS role and
      // therefore have no signed user identity. Preserve their existing routing
      // behavior only for non-runtime SQL roles; production runtime roles always
      // require the transaction-bound signed database function.
      const roleResult = await tx.execute(sql`SELECT coalesce(nullif(current_setting('role',true),'none'),session_user) AS role`);
      const effectiveRole = (roleResult as unknown as { rows: Array<{ role: string }> }).rows[0]?.role;
      if (effectiveRole !== "karixo_runtime" && effectiveRole !== "karixo_backend_api") {
        const now = new Date();
        await tx.update(tickets).set({ assignedTo: input.agentId, assignedAt: now, status: "in_progress", updatedAt: now })
          .where(eq(tickets.id, locked.id));
        await recordTicketEvent({
          ticketId: locked.id,
          type: "assigned",
          fromValue: locked.assignedTo,
          toValue: input.agentId,
          visibility: "staff",
          note: "ارجاع خودکار بر اساس بار کاری کارشناسان",
        }, tx);
        return { applied: true, assignedTo: input.agentId };
      }
      const xidResult = await tx.execute(sql`SELECT txid_current()::text AS xid`);
      const xid = (xidResult as unknown as { rows: Array<{ xid: string }> }).rows[0]?.xid;
      if (!xid) throw new Error("Ticket routing transaction ID unavailable");
      const nonce = randomUUID();
      const payload = `karixo-ticket-auto-assign|${ticket.id}|${input.agentId ?? ""}|${xid}|${nonce}`;
      const signature = signRlsDatabaseAction(payload);
      const routed = await tx.execute(sql`
        SELECT * FROM public.karixo_rls_ticket_auto_assign(
          ${ticket.id}::uuid, ${input.agentId}, ${xid}::bigint, ${nonce}::uuid, ${signature}
        )
      `);
      const rows = (routed as unknown as { rows: Array<{ assigned_to: string | null }> }).rows;
      return { applied: rows.length > 0, assignedTo: rows[0]?.assigned_to ?? null };
    }

    const [actor] = await tx.select({ role: users.role }).from(users).where(eq(users.id, input.actorId)).limit(1);
    if (!actor) throw new Error("Ticket assignment actor is unavailable");
    const now = new Date();
    const nextStatus = input.agentId ? (locked.status === "open" ? "in_progress" : locked.status) : "open";
    await recordTicketEvent({
      ticketId: locked.id,
      actorId: input.actorId,
      actorRole: String(actor.role),
      type: input.agentId ? "assigned" : "released",
      fromValue: locked.assignedTo,
      toValue: input.agentId,
      visibility: "staff",
    }, tx);
    if (nextStatus !== locked.status) {
      await recordTicketEvent({
        ticketId: locked.id,
        actorId: input.actorId,
        actorRole: String(actor.role),
        type: "status",
        fromValue: locked.status,
        toValue: nextStatus,
        visibility: "public",
      }, tx);
    }
    await tx.update(tickets).set({
      assignedTo: input.agentId,
      assignedAt: input.agentId ? now : null,
      status: nextStatus,
      updatedAt: now,
    }).where(eq(tickets.id, locked.id));
    return { applied: true, assignedTo: input.agentId };
  });
  if (!mutation.applied) {
    return { assigned: Boolean(mutation.assignedTo), agentId: mutation.assignedTo, agentName: null, reason: "already_assigned" };
  }

  const [agent] = input.agentId
    ? await db
        .select({ firstName: users.firstName, lastName: users.lastName })
        .from(users)
        .where(eq(users.id, input.agentId))
        .limit(1)
    : [];

  await logActivity({
    userId: input.actorId,
    action: input.agentId ? "ticket_assigned" : "ticket_unassigned",
    entityType: "ticket",
    entityId: ticket.id,
    metadata: {
      agentId: input.agentId,
      reason: input.reason ?? (input.actorId === "auto" ? "auto_route" : "manual"),
      team: ticket.team,
    },
  });

  // Tell the owner (never the customer) that a ticket landed on their desk.
  if (input.agentId && input.agentId !== input.actorId) {
    await createNotification({
      userId: input.agentId,
      ...(input.actorId === "auto" ? {} : { actorUserId: input.actorId }),
      operation: input.actorId === "auto" ? "ticket_routing_system" : "ticket_event",
      type: "info",
      title: "تیکت جدید به شما تخصیص یافت",
      body: ticket.subject,
      link: `/support/desk/tickets?ticket=${ticket.id}`,
      metadata: { ticketId: ticket.id, team: ticket.team },
    }).catch(() => null);
  }

  return {
    assigned: Boolean(input.agentId),
    agentId: input.agentId,
    agentName: name(agent),
    reason: "assigned",
  };
}

/**
 * Route a freshly created ticket to the least-loaded eligible agent.
 * Called inside `POST /api/tickets` right after the row is inserted.
 */
export async function autoAssignTicket(input: {
  ticketId: string;
  priority?: unknown;
  team?: unknown;
}): Promise<AssignmentResult> {
  const team = ticketTeam(input.team).id;
  let agentId: string | null;
  if (process.env.DATABASE_RLS_CONTEXT_ENABLED === "true") {
    // Customer RLS correctly hides other owners' tickets, so an application
    // aggregate would see every agent as idle. Ask the DB's narrow projection
    // to return only the best eligible agent, not their workload or ticket data.
    const selected = await db.execute(sql`
      SELECT public.karixo_rls_ticket_least_loaded_agent(${input.ticketId}::uuid) AS agent_id
    `);
    const rows = (selected as unknown as { rows: Array<{ agent_id: string | null }> }).rows;
    agentId = rows[0]?.agent_id ?? null;
  } else {
    // Non-RLS local/unit-test databases retain the application-side picker.
    const workload = await loadAgentWorkload(team);
    agentId = pickLeastLoaded(workload, { priority: normalizeTicketPriority(input.priority) })?.userId ?? null;
  }

  if (!agentId) {
    // No eligible agent: keep it in the shared queue. This is a valid state,
    // not an error — a lone super admin will claim it from the desk.
    await logActivity({
      userId: "system",
      action: "ticket_unassigned",
      entityType: "ticket",
      entityId: input.ticketId,
      metadata: { reason: "no_agent_available", team },
    });
    return { assigned: false, agentId: null, agentName: null, reason: "no_agent" };
  }

  return assignTicket({
    ticketId: input.ticketId,
    agentId,
    actorId: "auto",
    reason: "auto_route",
  });
}

/**
 * Re-balance the queue: hand out every unassigned, active ticket.
 *
 * Deliberately conservative — it never touches a ticket that already has an
 * owner, so an administrator can run it while the team is working without
 * pulling work out from under someone mid-conversation.
 */
export async function rebalanceQueue(input: {
  actorId: string;
  team?: TicketTeam | null;
  limit?: number;
}): Promise<{ assigned: number; scanned: number }> {
  await ensureTicketSchema();

  const condition = input.team
    ? and(isNull(tickets.assignedTo), inArray(tickets.status, ["open", "in_progress"]), eq(tickets.team, input.team))
    : and(isNull(tickets.assignedTo), inArray(tickets.status, ["open", "in_progress"]));

  const pending = await db
    .select({ id: tickets.id, priority: tickets.priority, team: tickets.team })
    .from(tickets)
    .where(condition)
    // The most urgent first, then the oldest.
    .orderBy(
      sql`CASE ${tickets.priority} WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END`,
      tickets.createdAt
    )
    .limit(Math.min(Math.max(input.limit ?? 50, 1), 200));

  let assigned = 0;
  for (const ticket of pending) {
    const result = await autoAssignTicket({
      ticketId: ticket.id,
      priority: ticket.priority,
      team: ticket.team,
    });
    if (result.assigned) assigned += 1;
  }

  await logActivity({
    userId: input.actorId,
    action: "tickets_rebalanced",
    entityType: "ticket",
    metadata: { scanned: pending.length, assigned, team: input.team ?? "all" },
  });

  return { assigned, scanned: pending.length };
}

/** "نام خانوادگی نام" for display, or null. */
export function agentDisplayName(agent: {
  firstName?: string | null;
  lastName?: string | null;
} | null | undefined): string | null {
  return name(agent);
}

function name(
  agent?: { firstName?: string | null; lastName?: string | null } | null
): string | null {
  if (!agent) return null;
  const full = `${agent.firstName ?? ""} ${agent.lastName ?? ""}`.trim();
  return full || null;
}
