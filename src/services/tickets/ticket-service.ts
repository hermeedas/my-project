// ─── KARIXO TICKET SERVICE ─────────────────────────────────────────────────
// The single place where a ticket is read or changed. Both the customer pages
// and the two staff workspaces go through here, so "who may see / change what"
// is decided once instead of being re-implemented per route.
//
// Rules encoded below:
//   • a customer sees only their own tickets, and never an internal note;
//   • staff see the queue, can claim, reassign, change status/priority/team;
//   • status changes are validated against the taxonomy transition graph
//     (a closed ticket cannot be silently reopened by a status write);
//   • a staff reply stamps `first_response_at` (stops the SLA clock) and moves
//     the ticket to `waiting_user`; a customer reply puts it back in the queue;
//   • a resolved/closed ticket is reopened by a customer reply, and the
//     resolution timestamps are cleared so the SLA maths stays truthful;
//   • every mutation writes an activity-log entry.
//
// Node runtime only (imports the DB).

import { and, desc, eq, gte, ilike, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { tickets, ticketMessages, users } from "@/db/schema";
import { ensureTicketSchema } from "@/db/ensure-ticket-schema";
import { logActivity } from "@/app/api/_lib/activity";
import { createNotification } from "@/app/api/_lib/notify";
import {
  canTransition,
  isTicketCategory,
  isTicketPriority,
  isTicketTeam,
  normalizeTicketCategory,
  normalizeTicketPriority,
  slaDueAt,
  slaState,
  statusAfterCustomerReply,
  ticketCategory,
  ticketPriority,
  ticketStatus,
  type SlaState,
  type TicketStatus,
  type TicketTeam,
} from "@/core/tickets/taxonomy";
import { ASSIGNABLE_ROLES } from "./ticket-routing";
import { loadTicketEvents, recordTicketEvent, type TicketEventRow } from "./ticket-events";

const OPEN_STATUSES = ["open", "in_progress"] as const;
const ACTIVE_STATUSES = ["open", "in_progress", "waiting_user"] as const;

export interface TicketListRow {
  id: string;
  subject: string;
  description: string | null;
  status: string;
  statusLabel: string;
  priority: string;
  priorityLabel: string;
  category: string;
  categoryLabel: string;
  categoryIcon: string;
  team: string;
  teamLabel: string;
  relatedRequestId: string | null;
  createdAt: string;
  updatedAt: string;
  lastMessageAt: string | null;
  firstResponseAt: string | null;
  slaDueAt: string | null;
  sla: SlaState;
  /** The other side wrote the last message → this viewer has something to read. */
  unread: boolean;
  /** The other side is waiting for *me*. */
  awaitingMe: boolean;
  requester: { id: string; name: string | null; role: string } | null;
  assignee: { id: string; name: string | null } | null;
}

export interface TicketStats {
  total: number;
  byStatus: Record<string, number>;
  open: number;
  inProgress: number;
  waitingUser: number;
  resolved: number;
  closed: number;
  unassigned: number;
  mine: number;
  /** First response overdue (or never sent) — the number that matters most. */
  overdue: number;
  dueSoon: number;
  avgFirstResponseMinutes: number | null;
}

export interface TicketThreadMessage {
  id: string;
  senderId: string;
  senderName: string | null;
  senderRole: string | null;
  isInternal: boolean;
  content: string;
  attachments: string[];
  createdAt: string;
}

export interface TicketDetail extends TicketListRow {
  messages: TicketThreadMessage[];
  /**
   * The ticket record: creation, ownership, status/priority/category/team
   * changes, replies, internal notes and SLA breaches.
   *
   * A customer receives only the `public` rows (the service filters them by
   * audience, not the UI), so an internal note or an agent hand-over can never
   * be inferred from this list.
   */
  history: TicketEventRow[];
  requester: { id: string; name: string | null; role: string; phone: string | null } | null;
  /** Assigned agent, or null while the ticket sits in the shared queue. */
  assignee: { id: string; name: string | null; role: string } | null;
  canReply: boolean;
  transitionOptions: string[];
}

const STAFF_VIEWER_ROLES = ["moderator", "support_agent", "financial_manager", "admin", "super_admin"];

export function isStaffViewer(role: string): boolean {
  return STAFF_VIEWER_ROLES.includes(role);
}

/** True when the role may take ownership of a ticket. */
export function canOwnTickets(role: string): boolean {
  return (ASSIGNABLE_ROLES as readonly string[]).includes(role);
}

function displayName(first?: string | null, last?: string | null): string | null {
  const full = `${first ?? ""} ${last ?? ""}`.trim();
  return full || null;
}

// ─── Listing ────────────────────────────────────────────────────────────────

export interface ListTicketFilters {
  status?: string[];
  priority?: string;
  category?: string;
  team?: string;
  /** "me" | "unassigned" | "all" (staff only) */
  assignment?: "me" | "unassigned" | "all";
  q?: string;
  /** Include resolved/closed rows (defaults to false for staff queues). */
  includeClosed?: boolean;
  limit?: number;
  offset?: number;
}

export async function listTickets(input: {
  viewer: { id: string; role: string };
  filters?: ListTicketFilters;
  customerOnly?: boolean;
}): Promise<TicketListRow[]> {
  await ensureTicketSchema();
  const { viewer, filters = {} } = input;
  const staff = !input.customerOnly && isStaffViewer(viewer.role);

  const conditions: SQL[] = [];

  if (!staff) {
    conditions.push(eq(tickets.userId, viewer.id));
  } else {
    if (filters.assignment === "me") conditions.push(eq(tickets.assignedTo, viewer.id));
    if (filters.assignment === "unassigned") {
      conditions.push(isNull(tickets.assignedTo));
      conditions.push(inArray(tickets.status, [...OPEN_STATUSES]));
    }
    if (filters.includeClosed !== true) {
      conditions.push(inArray(tickets.status, [...ACTIVE_STATUSES]));
    }
  }

  if (filters.status && filters.status.length > 0) {
    conditions.push(inArray(tickets.status, filters.status as TicketStatus[]));
  }
  if (filters.priority && isTicketPriority(filters.priority)) {
    conditions.push(eq(tickets.priority, filters.priority));
  }
  if (filters.category && isTicketCategory(filters.category)) {
    conditions.push(eq(tickets.category, normalizeTicketCategory(filters.category)));
  }
  if (filters.team && isTicketTeam(filters.team)) {
    conditions.push(eq(tickets.team, filters.team));
  }
  const q = (filters.q ?? "").trim();
  if (q.length >= 2) {
    const like = `%${q}%`;
    const subjectMatch = or(ilike(tickets.subject, like), ilike(tickets.description, like));
    if (subjectMatch) conditions.push(subjectMatch);
  }

  const limit = Math.min(Math.max(filters.limit ?? 60, 1), 200);
  const offset = Math.max(filters.offset ?? 0, 0);

  const rows = await db
    .select({
      ticket: tickets,
      requesterFirst: users.firstName,
      requesterLast: users.lastName,
      requesterRole: users.role,
    })
    .from(tickets)
    .leftJoin(users, eq(tickets.userId, users.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    // Open work first (urgent → low), then the most recent activity.
    .orderBy(
      sql`CASE WHEN ${tickets.status} IN ('open','in_progress') THEN 0 ELSE 1 END`,
      sql`CASE ${tickets.priority} WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END`,
      desc(tickets.lastMessageAt),
      desc(tickets.createdAt)
    )
    .limit(limit)
    .offset(offset);

  if (rows.length === 0) return [];

  // One extra query for the assignees instead of N per row.
  const assigneeIds = Array.from(
    new Set(rows.map((row) => row.ticket.assignedTo).filter((id): id is string => Boolean(id)))
  );
  const assignees = assigneeIds.length
    ? await db
        .select({ id: users.id, firstName: users.firstName, lastName: users.lastName })
        .from(users)
        .where(inArray(users.id, assigneeIds))
    : [];
  const assigneeById = new Map(assignees.map((a) => [a.id, a]));

  return rows.map((row) =>
    toListRow({
      ticket: row.ticket,
      requester: {
        id: row.ticket.userId,
        name: displayName(row.requesterFirst, row.requesterLast),
        role: String(row.requesterRole ?? "client"),
      },
      assignee: row.ticket.assignedTo
        ? {
            id: row.ticket.assignedTo,
            name: displayName(
              assigneeById.get(row.ticket.assignedTo)?.firstName,
              assigneeById.get(row.ticket.assignedTo)?.lastName
            ),
          }
        : null,
      staffViewer: staff,
    })
  );
}

type TicketRow = typeof tickets.$inferSelect;

function toListRow(input: {
  ticket: TicketRow;
  requester: { id: string; name: string | null; role: string } | null;
  assignee: { id: string; name: string | null } | null;
  staffViewer: boolean;
}): TicketListRow {
  const { ticket } = input;
  const category = ticketCategory(ticket.category);
  const priority = ticketPriority(ticket.priority);
  const status = ticketStatus(ticket.status);

  const lastCustomer = ticket.lastCustomerMessageAt ?? ticket.createdAt;
  const lastStaff = ticket.lastStaffMessageAt ?? null;
  const lastMessageAt = ticket.lastMessageAt ?? ticket.createdAt;

  // Unread = the *other* side spoke last.
  const staffSpokeLast = lastStaff ? lastStaff.getTime() > lastCustomer.getTime() : false;
  const customerSpokeLast = lastStaff ? lastCustomer.getTime() > lastStaff.getTime() : true;

  return {
    id: ticket.id,
    subject: ticket.subject,
    description: ticket.description,
    status: status.id,
    statusLabel: status.label,
    priority: priority.id,
    priorityLabel: priority.label,
    category: category.id,
    categoryLabel: category.label,
    categoryIcon: category.icon,
    team: ticket.team ?? category.team,
    teamLabel: category.team === ticket.team ? category.label.split("،")[0] : ticket.team,
    relatedRequestId: ticket.relatedRequestId,
    createdAt: ticket.createdAt.toISOString(),
    updatedAt: ticket.updatedAt.toISOString(),
    lastMessageAt: lastMessageAt.toISOString(),
    firstResponseAt: ticket.firstResponseAt ? ticket.firstResponseAt.toISOString() : null,
    slaDueAt: ticket.slaDueAt ? ticket.slaDueAt.toISOString() : null,
    sla: slaState({
      dueAt: ticket.slaDueAt,
      firstResponseAt: ticket.firstResponseAt,
    }),
    unread: input.staffViewer ? customerSpokeLast && status.id !== "closed" : staffSpokeLast,
    awaitingMe: input.staffViewer
      ? (OPEN_STATUSES as readonly string[]).includes(status.id) || customerSpokeLast
      : status.id === "waiting_user",
    requester: input.requester,
    assignee: input.assignee,
  };
}

// ─── Stats ──────────────────────────────────────────────────────────────────

export async function loadTicketStats(input: {
  customerOnly?: boolean;
  viewer: { id: string; role: string };
}): Promise<TicketStats> {
  await ensureTicketSchema();

  const result = await db.execute(sql`
    SELECT
      COUNT(*)::int                                                              AS "total",
      COUNT(*) FILTER (WHERE t.status = 'open')::int                             AS "open",
      COUNT(*) FILTER (WHERE t.status = 'in_progress')::int                      AS "inProgress",
      COUNT(*) FILTER (WHERE t.status = 'waiting_user')::int                     AS "waitingUser",
      COUNT(*) FILTER (WHERE t.status = 'resolved')::int                         AS "resolved",
      COUNT(*) FILTER (WHERE t.status = 'closed')::int                           AS "closed",
      COUNT(*) FILTER (
        WHERE t.assigned_to IS NULL AND t.status IN ('open','in_progress')
      )::int                                                                     AS "unassigned",
      COUNT(*) FILTER (
        WHERE t.assigned_to = ${input.viewer.id} AND t.status IN ('open','in_progress')
      )::int                                                                     AS "mine",
      COUNT(*) FILTER (
        WHERE t.first_response_at IS NULL
          AND t.status NOT IN ('resolved','closed')
          AND t.sla_due_at IS NOT NULL
          AND t.sla_due_at < now()
      )::int                                                                     AS "overdue",
      COUNT(*) FILTER (
        WHERE t.first_response_at IS NULL
          AND t.status NOT IN ('resolved','closed')
          AND t.sla_due_at IS NOT NULL
          AND t.sla_due_at >= now()
          AND t.sla_due_at < now() + interval '1 hour'
      )::int                                                                     AS "dueSoon",
      ROUND(AVG(EXTRACT(EPOCH FROM (t.first_response_at - t.created_at)) / 60.0))::int
                                                                                 AS "avgFirstResponseMinutes"
    FROM tickets t
    WHERE ${!input.customerOnly && isStaffViewer(input.viewer.role) ? sql`true` : sql`t.user_id = ${input.viewer.id}`}
  `);

  const row = (result.rows[0] ?? {}) as Record<string, unknown>;
  const num = (key: string) => Number(row[key] ?? 0);
  const byStatus = {
    open: num("open"),
    in_progress: num("inProgress"),
    waiting_user: num("waitingUser"),
    resolved: num("resolved"),
    closed: num("closed"),
  };

  return {
    total: num("total"),
    byStatus,
    open: byStatus.open,
    inProgress: byStatus.in_progress,
    waitingUser: byStatus.waiting_user,
    resolved: byStatus.resolved,
    closed: byStatus.closed,
    unassigned: num("unassigned"),
    mine: num("mine"),
    overdue: num("overdue"),
    dueSoon: num("dueSoon"),
    avgFirstResponseMinutes: row.avgFirstResponseMinutes === null ? null : num("avgFirstResponseMinutes"),
  };
}

// ─── Detail ─────────────────────────────────────────────────────────────────

export async function getTicketDetail(input: {
  customerOnly?: boolean;
  ticketId: string;
  viewer: { id: string; role: string };
}): Promise<{ ok: true; ticket: TicketDetail } | { ok: false; status: number; message: string }> {
  await ensureTicketSchema();

  const [row] = await db
    .select({ ticket: tickets })
    .from(tickets)
    .where(eq(tickets.id, input.ticketId))
    .limit(1);

  if (!row) return { ok: false, status: 404, message: "تیکت یافت نشد" };

  const staff = !input.customerOnly && isStaffViewer(input.viewer.role);
  if (!staff && row.ticket.userId !== input.viewer.id) {
    return { ok: false, status: 403, message: "دسترسی به این تیکت مجاز نیست" };
  }

  const messageCondition = staff
    ? eq(ticketMessages.ticketId, row.ticket.id)
    : and(eq(ticketMessages.ticketId, row.ticket.id), eq(ticketMessages.isInternal, false));

  const messageRows = await db
    .select({
      message: ticketMessages,
      senderFirst: users.firstName,
      senderLast: users.lastName,
      senderRole: users.role,
    })
    .from(ticketMessages)
    .leftJoin(users, eq(ticketMessages.senderId, users.id))
    .where(messageCondition)
    .orderBy(desc(ticketMessages.createdAt), desc(ticketMessages.id))
    .limit(500);

  const [requester] = await db
    .select({
      id: users.id,
      firstName: users.firstName,
      lastName: users.lastName,
      role: users.role,
      phone: users.phone,
    })
    .from(users)
    .where(eq(users.id, row.ticket.userId))
    .limit(1);

  const assigneeRow = row.ticket.assignedTo
    ? (
        await db
          .select({
            id: users.id,
            firstName: users.firstName,
            lastName: users.lastName,
            role: users.role,
          })
          .from(users)
          .where(eq(users.id, row.ticket.assignedTo))
          .limit(1)
      )[0]
    : undefined;

  const base = toListRow({
    ticket: row.ticket,
    requester: requester
      ? { id: requester.id, name: displayName(requester.firstName, requester.lastName), role: requester.role }
      : null,
    assignee: assigneeRow
      ? { id: assigneeRow.id, name: displayName(assigneeRow.firstName, assigneeRow.lastName) }
      : null,
    staffViewer: staff,
  });

  const history = await loadTicketEvents({
    ticketId: row.ticket.id,
    audience: staff ? "staff" : "customer",
  });

  return {
    ok: true,
    ticket: {
      ...base,
      history,
      requester: requester
        ? {
            id: requester.id,
            name: displayName(requester.firstName, requester.lastName),
            role: requester.role,
            phone: requester.phone,
          }
        : null,
      assignee: assigneeRow
        ? {
            id: assigneeRow.id,
            name: displayName(assigneeRow.firstName, assigneeRow.lastName),
            role: assigneeRow.role,
          }
        : null,
      canReply: staff ? true : row.ticket.status !== "closed",
      transitionOptions: staff ? [...ticketStatus(row.ticket.status).next] : [],
      messages: messageRows.reverse().map((m) => ({
        id: m.message.id,
        senderId: m.message.senderId,
        senderName: displayName(m.senderFirst, m.senderLast),
        senderRole: m.message.authorRole ?? m.senderRole ?? null,
        isInternal: m.message.isInternal,
        content: m.message.content,
        attachments: m.message.attachments ?? [],
        createdAt: m.message.createdAt.toISOString(),
      })),
    },
  };
}

// ─── Thread writes ──────────────────────────────────────────────────────────

export type AddMessageResult =
  | { ok: true; message: TicketThreadMessage }
  | { ok: false; status: number; message: string };

/**
 * Append a message to the ticket thread.
 *
 * Staff replies and internal notes share this path so the ledger columns
 * (`last_staff_message_at`, `first_response_at`, status) are updated exactly
 * once per write, inside one transaction.
 */
export async function addTicketMessage(input: {
  customerOnly?: boolean;
  ticketId: string;
  author: { id: string; role: string };
  content: string;
  internal?: boolean;
  attachments?: string[];
}): Promise<AddMessageResult> {
  await ensureTicketSchema();

  const content = input.content.trim();
  if (content.length < 2) return { ok: false, status: 400, message: "متن پیام کوتاه است" };
  if (content.length > 5000) return { ok: false, status: 400, message: "متن پیام بیش از حد طولانی است" };

  const [ticket] = await db.select().from(tickets).where(eq(tickets.id, input.ticketId)).limit(1);
  if (!ticket) return { ok: false, status: 404, message: "تیکت یافت نشد" };

  const staff = !input.customerOnly && isStaffViewer(input.author.role);
  if (!staff && ticket.userId !== input.author.id) {
    return { ok: false, status: 403, message: "دسترسی به این تیکت مجاز نیست" };
  }
  const internal = staff ? input.internal === true : false;
  if (!staff && ticket.status === "closed") {
    return { ok: false, status: 409, message: "این تیکت بسته شده است؛ برای پیگیری تیکت جدید ثبت کنید" };
  }

  const attachments = (input.attachments ?? []).map((a) => String(a)).slice(0, 10);

  const result = await db.transaction(async (tx) => {
    const [currentTicket] = await tx.select().from(tickets).where(eq(tickets.id, ticket.id)).for("update").limit(1);
    if (!currentTicket) return { ok: false as const, status: 404, message: "تیکت یافت نشد" };
    if (!staff && currentTicket.userId !== input.author.id) {
      return { ok: false as const, status: 403, message: "دسترسی به این تیکت مجاز نیست" };
    }
    if (!staff && currentTicket.status === "closed") {
      return { ok: false as const, status: 409, message: "این تیکت بسته شده است؛ برای پیگیری تیکت جدید ثبت کنید" };
    }
    const now = new Date(Math.max(Date.now(), (currentTicket.lastMessageAt?.getTime() ?? 0) + 1));
    const [message] = await tx
      .insert(ticketMessages)
      .values({
        ticketId: currentTicket.id,
        senderId: input.author.id,
        content,
        attachments,
        isInternal: internal,
        authorRole: String(input.author.role).slice(0, 20),
        createdAt: now,
      })
      .returning();

    const patch: Partial<typeof tickets.$inferInsert> = {
      updatedAt: now,
      lastMessageAt: now,
    };

    if (staff && !internal) {
      patch.lastStaffMessageAt = now;
      // The clock stops at the first public staff answer.
      if (!currentTicket.firstResponseAt) patch.firstResponseAt = now;
      // Answering a customer means we now wait for them.
      if (currentTicket.status !== "closed") patch.status = "waiting_user";
    } else if (!staff) {
      patch.lastCustomerMessageAt = now;
      if (currentTicket.status === "waiting_user" || currentTicket.status === "resolved" || currentTicket.status === "closed") {
        patch.status = statusAfterCustomerReply(currentTicket.status);
        if (currentTicket.status === "resolved") patch.resolvedAt = null;
        if (currentTicket.status === "closed") patch.closedAt = null;
      }
    }

    await recordTicketEvent({
      ticketId: currentTicket.id,
      actorId: input.author.id,
      actorRole: String(input.author.role),
      type: internal ? "internal_note" : "reply",
      fromValue: currentTicket.status,
      toValue: staff && !internal ? "waiting_user" : currentTicket.status,
      visibility: internal ? "staff" : "public",
      note: internal ? content : null,
      createdAt: now,
    }, tx);
    if (!staff && ["resolved", "closed", "waiting_user"].includes(currentTicket.status)) {
      await recordTicketEvent({
        ticketId: currentTicket.id,
        actorId: input.author.id,
        actorRole: String(input.author.role),
        type: "reopened",
        fromValue: currentTicket.status,
        toValue: "open",
        visibility: "public",
        createdAt: now,
      }, tx);
    }

    await tx.update(tickets).set(patch).where(eq(tickets.id, currentTicket.id));
    return { ok: true as const, data: { message, ticket: currentTicket } };
  });
  if (result.ok === false) return result;
  const { message, ticket: currentTicket } = result.data;

  await logActivity({
    userId: input.author.id,
    action: internal ? "ticket_internal_note" : "ticket_replied",
    entityType: "ticket",
    entityId: currentTicket.id,
    metadata: { internal, staff },
  });

  // Notify the person who is waiting — never for an internal note.
  if (!internal) {
    if (staff) {
      await createNotification({
        userId: currentTicket.userId,
        actorUserId: input.author.id,
        operation: "ticket_event",
        type: "info",
        title: "پاسخ پشتیبانی به تیکت شما",
        body: currentTicket.subject,
        link: `/support/${currentTicket.id}`,
        metadata: { ticketId: currentTicket.id },
      }).catch(() => null);
    } else if (currentTicket.assignedTo) {
      await createNotification({
        userId: currentTicket.assignedTo,
        actorUserId: input.author.id,
        operation: "ticket_event",
        type: "info",
        title: "پیام جدید کاربر در تیکت",
        body: currentTicket.subject,
        link: `/support/desk/tickets?ticket=${currentTicket.id}`,
        metadata: { ticketId: currentTicket.id },
      }).catch(() => null);
    }
  }

  return {
    ok: true,
    message: {
      id: message.id,
      senderId: message.senderId,
      senderName: null,
      senderRole: message.authorRole ?? null,
      isInternal: message.isInternal,
      content: message.content,
      attachments: message.attachments ?? [],
      createdAt: message.createdAt.toISOString(),
    },
  };
}

// ─── Queue mutations (staff only) ───────────────────────────────────────────

export type TicketAction =
  | { type: "claim" }
  | { type: "assign"; agentId: string | null }
  | { type: "status"; status: string }
  | { type: "priority"; priority: string }
  | { type: "category"; category: string }
  | { type: "team"; team: string };

export type UpdateResult =
  | { ok: true; ticket: TicketListRow }
  | { ok: false; status: number; message: string };

/** Validate that `agentId` is an active staff member who may own tickets. */
export async function loadAssignableAgent(
  agentId: string
): Promise<{ id: string; name: string | null; role: string } | null> {
  const [row] = await db
    .select({
      id: users.id,
      firstName: users.firstName,
      lastName: users.lastName,
      role: users.role,
      isActive: users.isActive,
      deletedAt: users.deletedAt,
    })
    .from(users)
    .where(eq(users.id, agentId))
    .limit(1);

  if (!row || row.deletedAt || !row.isActive) return null;
  if (!(ASSIGNABLE_ROLES as readonly string[]).includes(row.role)) return null;
  return { id: row.id, name: displayName(row.firstName, row.lastName), role: row.role };
}

export async function updateTicket(input: {
  ticketId: string;
  actor: { id: string; role: string };
  action: TicketAction;
}): Promise<UpdateResult> {
  await ensureTicketSchema();

  const [ticket] = await db.select().from(tickets).where(eq(tickets.id, input.ticketId)).limit(1);
  if (!ticket) return { ok: false, status: 404, message: "تیکت یافت نشد" };

  const now = new Date();
  const patch: Partial<typeof tickets.$inferInsert> = { updatedAt: now };
  let action = "";

  switch (input.action.type) {
    case "claim": {
      if (ticket.assignedTo === input.actor.id) {
        return { ok: false, status: 409, message: "این تیکت همین حالا در اختیار شماست" };
      }
      const agent = await loadAssignableAgent(input.actor.id);
      if (!agent) return { ok: false, status: 403, message: "شما مجاز به برداشتن تیکت نیستید" };
      patch.assignedTo = input.actor.id;
      patch.assignedAt = now;
      if (ticket.status === "open") patch.status = "in_progress";
      action = "ticket_claimed";
      break;
    }
    case "assign": {
      if (input.action.agentId) {
        const agent = await loadAssignableAgent(input.action.agentId);
        if (!agent) {
          return { ok: false, status: 400, message: "کارمند انتخاب‌شده برای تخصیص تیکت معتبر نیست" };
        }
        patch.assignedTo = agent.id;
        patch.assignedAt = now;
        if (ticket.status === "open") patch.status = "in_progress";
        action = "ticket_assigned";
      } else {
        patch.assignedTo = null;
        patch.assignedAt = null;
        patch.status = "open";
        action = "ticket_unassigned";
      }
      break;
    }
    case "status": {
      if (!canTransition(ticket.status, input.action.status)) {
        return {
          ok: false,
          status: 409,
          message: `تغییر وضعیت از «${ticketStatus(ticket.status).label}» به این وضعیت مجاز نیست`,
        };
      }
      patch.status = input.action.status as TicketStatus;
      if (input.action.status === "resolved") patch.resolvedAt = now;
      if (input.action.status === "closed") patch.closedAt = now;
      if (input.action.status === "open" || input.action.status === "in_progress") {
        patch.resolvedAt = null;
        patch.closedAt = null;
      }
      // Resolving without ever answering means the SLA was still missed: keep
      // `first_response_at` untouched so the metric stays truthful.
      action = "ticket_status_changed";
      break;
    }
    case "priority": {
      if (!isTicketPriority(input.action.priority)) {
        return { ok: false, status: 400, message: "اولویت انتخاب‌شده معتبر نیست" };
      }
      patch.priority = normalizeTicketPriority(input.action.priority);
      // Re-arming an unanswered ticket moves its deadline accordingly.
      if (!ticket.firstResponseAt) {
        patch.slaDueAt = slaDueAt(patch.priority, ticket.createdAt);
      }
      action = "ticket_priority_changed";
      break;
    }
    case "category": {
      if (!isTicketCategory(input.action.category)) {
        return { ok: false, status: 400, message: "دسته‌بندی انتخاب‌شده معتبر نیست" };
      }
      const category = normalizeTicketCategory(input.action.category);
      patch.category = category;
      if (isTicketTeam(ticketCategory(category).team)) {
        patch.team = ticketCategory(category).team;
      }
      action = "ticket_category_changed";
      break;
    }
    case "team": {
      if (!isTicketTeam(input.action.team)) {
        return { ok: false, status: 400, message: "تیم انتخاب‌شده معتبر نیست" };
      }
      patch.team = input.action.team as TicketTeam;
      action = "ticket_team_changed";
      break;
    }
    default:
      return { ok: false, status: 400, message: "عملیات نامعتبر است" };
  }

  const historyEvent = (() => {
    switch (input.action.type) {
      case "claim":
        return { type: "claimed" as const, from: ticket.assignedTo, to: input.actor.id, visibility: "staff" as const };
      case "assign":
        return input.action.agentId
          ? { type: "assigned" as const, from: ticket.assignedTo, to: input.action.agentId, visibility: "staff" as const }
          : { type: "released" as const, from: ticket.assignedTo, to: null, visibility: "staff" as const };
      case "status":
        return { type: "status" as const, from: ticket.status, to: input.action.status, visibility: "public" as const };
      case "priority":
        return { type: "priority" as const, from: ticket.priority, to: patch.priority ?? ticket.priority, visibility: "public" as const };
      case "category":
        return { type: "category" as const, from: ticket.category, to: patch.category ?? ticket.category, visibility: "public" as const };
      case "team":
        return { type: "team" as const, from: ticket.team, to: patch.team ?? ticket.team, visibility: "staff" as const };
    }
  })();

  let updated: TicketRow;
  try {
    updated = await db.transaction(async (tx) => {
      const [locked] = await tx.select().from(tickets).where(eq(tickets.id, ticket.id)).for("update").limit(1);
      if (!locked || locked.updatedAt.getTime() !== ticket.updatedAt.getTime() ||
        locked.status !== ticket.status || locked.assignedTo !== ticket.assignedTo ||
        locked.priority !== ticket.priority || locked.category !== ticket.category || locked.team !== ticket.team ||
        locked.lastMessageAt?.getTime() !== ticket.lastMessageAt?.getTime() ||
        locked.firstResponseAt?.getTime() !== ticket.firstResponseAt?.getTime() ||
        locked.resolvedAt?.getTime() !== ticket.resolvedAt?.getTime() ||
        locked.closedAt?.getTime() !== ticket.closedAt?.getTime()) {
        throw Object.assign(new Error("ticket changed concurrently"), { code: "TICKET_CONCURRENT_MODIFICATION" });
      }
      await recordTicketEvent({
        ticketId: ticket.id,
        actorId: input.actor.id,
        actorRole: String(input.actor.role),
        type: historyEvent.type,
        fromValue: historyEvent.from == null ? null : String(historyEvent.from),
        toValue: historyEvent.to == null ? null : String(historyEvent.to),
        visibility: historyEvent.visibility,
      }, tx);
      if ((input.action.type === "claim" || input.action.type === "assign") && patch.status && patch.status !== ticket.status) {
        await recordTicketEvent({
          ticketId: ticket.id,
          actorId: input.actor.id,
          actorRole: String(input.actor.role),
          type: "status",
          fromValue: ticket.status,
          toValue: patch.status,
          visibility: "public",
        }, tx);
      }
      const [row] = await tx.update(tickets).set(patch).where(eq(tickets.id, ticket.id)).returning();
      if (!row) throw Object.assign(new Error("ticket update lost"), { code: "TICKET_CONCURRENT_MODIFICATION" });
      return row;
    });
  } catch (error) {
    if ((error as { code?: string })?.code === "TICKET_CONCURRENT_MODIFICATION") {
      return { ok: false, status: 409, message: "تیکت هم‌زمان تغییر کرد؛ دوباره تلاش کنید" };
    }
    throw error;
  }

  await logActivity({
    userId: input.actor.id,
    action,
    entityType: "ticket",
    entityId: ticket.id,
    metadata: { ...input.action } as Record<string, unknown>,
  });

  // A reassignment should reach the new owner, not the customer.
  if (
    (input.action.type === "assign" || input.action.type === "claim") &&
    updated.assignedTo &&
    updated.assignedTo !== input.actor.id
  ) {
    await createNotification({
      userId: updated.assignedTo,
      actorUserId: input.actor.id,
      operation: "ticket_event",
      type: "info",
      title: "تیکتی به شما ارجاع شد",
      body: updated.subject,
      link: `/support/desk/tickets?ticket=${updated.id}`,
      metadata: { ticketId: updated.id },
    }).catch(() => null);
  }

  // Tell the customer when their ticket changes state in a meaningful way.
  if (input.action.type === "status" && (updated.status === "resolved" || updated.status === "closed")) {
    await createNotification({
      userId: updated.userId,
      actorUserId: input.actor.id,
      operation: "ticket_event",
      type: updated.status === "resolved" ? "success" : "info",
      title: updated.status === "resolved" ? "تیکت شما حل شد" : "تیکت شما بسته شد",
      body: updated.subject,
      link: `/support/${updated.id}`,
      metadata: { ticketId: updated.id, status: updated.status },
    }).catch(() => null);
  }

  const [requester] = await db
    .select({ firstName: users.firstName, lastName: users.lastName, role: users.role })
    .from(users)
    .where(eq(users.id, updated.userId))
    .limit(1);

  const assigneeRow = updated.assignedTo
    ? (
        await db
          .select({ id: users.id, firstName: users.firstName, lastName: users.lastName })
          .from(users)
          .where(eq(users.id, updated.assignedTo))
          .limit(1)
      )[0]
    : undefined;

  return {
    ok: true,
    ticket: toListRow({
      ticket: updated,
      requester: requester
        ? { id: updated.userId, name: displayName(requester.firstName, requester.lastName), role: requester.role }
        : null,
      assignee: assigneeRow
        ? { id: assigneeRow.id, name: displayName(assigneeRow.firstName, assigneeRow.lastName) }
        : null,
      staffViewer: true,
    }),
  };
}

/**
 * SLA sweep helper for the dashboards: every unanswered ticket whose deadline
 * has passed (optionally filtered by team).
 */
export async function countBreachedTickets(team?: string): Promise<number> {
  await ensureTicketSchema();
  const result = await db.execute(sql`
    SELECT COUNT(*)::int AS "count"
    FROM tickets t
    WHERE t.first_response_at IS NULL
      AND t.status NOT IN ('resolved','closed')
      AND t.sla_due_at IS NOT NULL
      AND t.sla_due_at < now()
      ${team && isTicketTeam(team) ? sql`AND t.team = ${team}` : sql``}
  `);
  return Number((result.rows[0] as { count?: unknown })?.count ?? 0);
}

/** Tickets created since `since` (dashboard trend widget). */
export async function countTicketsSince(since: Date): Promise<number> {
  await ensureTicketSchema();
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(tickets)
    .where(gte(tickets.createdAt, since));
  return Number(row?.count ?? 0);
}
