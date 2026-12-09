import { readChatJson, withChatCaller } from "../_lib/chat-access";
import { NextRequest, NextResponse } from "next/server";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { disputes, requests, specialistProfiles, tickets, transactions, users } from "@/db/schema";
import { logActivity } from "../_lib/activity";
import { ensureTicketSchema } from "@/db/ensure-ticket-schema";
import { autoAssignTicket } from "@/services/tickets/ticket-routing";
import { recordTicketEvent } from "@/services/tickets/ticket-events";
import { listTickets, loadTicketStats } from "@/services/tickets/ticket-service";
import { slaDueAt, validateTicketDraft } from "@/core/tickets/taxonomy";

// ─── KARIXO TICKETS API ─────────────────────────────────────────────────────
// GET  /api/tickets  → the caller's tickets (staff: the whole queue)
// POST /api/tickets  → open a ticket
//
// The queue maths (filters, labels, SLA, unread) lives in
// `src/services/tickets/ticket-service.ts`; this route only authenticates,
// validates the draft with the shared taxonomy and stores it.

export const dynamic = "force-dynamic";

const STAFF_ROLES = ["moderator", "support_agent", "financial_manager", "admin", "super_admin"];

/** Resolve the paid payment transaction for a request (nullable). */
async function findPaidTransaction(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  requestId: string
): Promise<string | null> {
  const [txn] = await tx
    .select({ id: transactions.id })
    .from(transactions)
    .where(
      and(
        eq(transactions.requestId, requestId),
        eq(transactions.type, "payment"),
        eq(transactions.status, "paid")
      )
    )
    .limit(1);
  return txn?.id ?? null;
}

/** Whether the caller may associate this support ticket with this request (owner / selected specialist / staff). */
async function canLinkRequest(
  requestId: string,
  caller: { user: { id: string; role: string } }
): Promise<{ ok: true } | { ok: false; status: number; message: string }> {
  const [request] = await db
    .select()
    .from(requests)
    .where(eq(requests.id, requestId))
    .limit(1);
  if (!request) {
    return { ok: false, status: 404, message: "درخواست یافت نشد" };
  }
  const role = caller.user.role;
  if (STAFF_ROLES.includes(role)) return { ok: true };
  if (role === "client") {
    if (request.userId !== caller.user.id) {
      return { ok: false, status: 403, message: "این درخواست متعلق به شما نیست" };
    }
    return { ok: true };
  }
  if (role === "specialist") {
    const [profile] = await db
      .select({ id: specialistProfiles.id })
      .from(specialistProfiles)
      .where(eq(specialistProfiles.userId, caller.user.id))
      .limit(1);
    if (!profile || request.selectedSpecialistId !== profile.id) {
      return { ok: false, status: 403, message: "شما متخصص منتخب این سفارش نیستید" };
    }
    return { ok: true };
  }
  return { ok: false, status: 403, message: "شما مجاز به پیوند این سفارش نیستید" };
}

// ─── GET ────────────────────────────────────────────────────────────────────

export async function GET(req: NextRequest) {
  return withChatCaller(req, async (auth) => {
  const viewer = { id: auth.callerUser.user.id, role: String(auth.callerUser.user.role) };
  try {
    const [rows, stats] = await Promise.all([
      listTickets({ viewer, customerOnly: true, filters: { includeClosed: true, limit: 200 } }),
      loadTicketStats({ viewer, customerOnly: true }),
    ]);

    return NextResponse.json(
      {
        success: true,
        data: rows,
        stats,
        // Kept for callers that only ever needed the flat list.
        meta: { count: rows.length, staff: false },
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("[tickets] list failed:", err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: "SERVER_ERROR", message: "خطا در دریافت تیکت‌ها" },
      { status: 500 }
    );
  }
  });
}

// ─── POST ───────────────────────────────────────────────────────────────────

export async function POST(req: NextRequest) {
  return withChatCaller(req, async (auth) => {

  const body = await readChatJson(req, 32 * 1024);
  if (!body) return NextResponse.json(
    { error: "VALIDATION_ERROR", message: "اطلاعات تیکت معتبر نیست یا حجم آن بیش از حد مجاز است" },
    { status: 400 }
  );

  // Same validator the browser uses → the form can never submit something the
  // API silently rewrites (this is what hid the broken category picker).
  const validated = validateTicketDraft({
    subject: body.subject,
    description: body.description,
    category: body.category,
    priority: body.priority,
    relatedRequestId: body.relatedRequestId,
  });

  if (!validated.ok) {
    return NextResponse.json(
      {
        error: "VALIDATION_ERROR",
        message: Object.values(validated.errors)[0] ?? "اطلاعات تیکت معتبر نیست",
        details: validated.errors,
      },
      { status: 400 }
    );
  }

  const draft = validated.draft;

  try {
    await ensureTicketSchema();
    // ── Dispute promotion: ticket (support desk) + arbitration case (escrow hold) ──
    if (draft.category === "dispute" && STAFF_ROLES.includes(String(auth.callerUser.user.role))) {
      return NextResponse.json({ error: "FORBIDDEN", message: "پرونده اختلاف باید توسط مشتری یا متخصصِ طرف سفارش ثبت شود" }, { status: 403 });
    }
    if (draft.relatedRequestId) {
      const permission = await canLinkRequest(draft.relatedRequestId, auth.callerUser);
      if (!permission.ok) {
        return NextResponse.json(
          { error: "FORBIDDEN", message: permission.message },
          { status: permission.status }
        );
      }
    }

    const now = new Date();
    const created = await db.transaction(async (tx) => {
      const [ticket] = await tx
        .insert(tickets)
        .values({
          userId: auth.callerUser.user.id,
          subject: draft.subject,
          description: draft.description,
          status: "open",
          priority: draft.priority,
          category: draft.category,
          team: draft.team,
          relatedRequestId: draft.relatedRequestId,
          slaDueAt: slaDueAt(draft.priority, now),
          lastMessageAt: now,
          lastCustomerMessageAt: now,
        })
        .returning();

      let disputeId: string | null = null;
      if (draft.category === "dispute" && draft.relatedRequestId) {
        // Let the existing partial unique index arbitrate concurrent filings.
        // The losing filing still commits its ticket for the support queue.
        const transactionId = await findPaidTransaction(tx, draft.relatedRequestId);
        const [dispute] = await tx.insert(disputes).values({
          requestId: draft.relatedRequestId,
          transactionId,
          filedById: auth.callerUser.user.id,
          filedByRole: String(auth.callerUser.user.role).slice(0, 20),
          reason: draft.subject.slice(0, 200),
          description: draft.description,
          evidence: [],
          status: "opened",
        }).onConflictDoNothing({ target: disputes.requestId, where: sql`"status" <> 'closed'` }).returning({ id: disputes.id });
        disputeId = dispute?.id ?? null;
      }
      await recordTicketEvent({
        ticketId: ticket.id,
        actorId: auth.callerUser.user.id,
        actorRole: String(auth.callerUser.user.role),
        type: "created",
        toValue: draft.category,
        visibility: "public",
        note: disputeId ? "پرونده داوری مرتبط نیز ایجاد شد" : null,
      }, tx);
      return { ticket, disputeId };
    });

    // The initial record is committed atomically with the ticket and any
    // linked arbitration case; no successful ticket can lack its creation event.

    // Hand the ticket to the least-loaded agent. A failure here must never lose
    // the ticket: it stays in the shared queue and the desk picks it up.
    const assignment = await autoAssignTicket({
      ticketId: created.ticket.id,
      priority: created.ticket.priority,
      team: created.ticket.team,
    }).catch((err) => {
      console.error("[tickets] auto-assign failed:", err instanceof Error ? err.message : err);
      return { assigned: false, agentId: null, agentName: null, reason: "no_agent" as const };
    });

    await logActivity({
      userId: auth.callerUser.user.id,
      action: "ticket_created",
      entityType: "ticket",
      entityId: created.ticket.id,
      metadata: {
        category: draft.category,
        priority: draft.priority,
        team: draft.team,
        assignedTo: assignment.agentId,
      },
    });
    if (created.disputeId) {
      await logActivity({
        userId: auth.callerUser.user.id,
        action: "dispute_opened",
        entityType: "dispute",
        entityId: created.disputeId,
        metadata: { requestId: draft.relatedRequestId },
      });
    }

    return NextResponse.json(
      {
        success: true,
        message:
          draft.category === "dispute"
            ? created.disputeId ? "شکایت شما ثبت و پرونده به شورای داوری کاریکسو ارجاع شد" : "تیکت شما ثبت شد؛ برای این سفارش پرونده داوری باز وجود دارد"
            : assignment.assigned
              ? "تیکت شما ثبت شد و به کارشناس پشتیبانی ارجاع شد"
              : "تیکت شما ثبت شد و در صف پشتیبانی قرار گرفت",
        data: {
          id: created.ticket.id,
          subject: created.ticket.subject,
          status: created.ticket.status,
          priority: created.ticket.priority,
          category: created.ticket.category,
          team: created.ticket.team,
          slaDueAt: created.ticket.slaDueAt?.toISOString() ?? null,
          assignedAgent: assignment.agentName,
          disputeId: created.disputeId,
          createdAt: created.ticket.createdAt.toISOString(),
        },
      },
      { status: 201, headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("[tickets] create failed:", err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: "SERVER_ERROR", message: "ثبت تیکت ناموفق بود؛ لطفا دوباره تلاش کنید" },
      { status: 500 }
    );
  }
  });
}
