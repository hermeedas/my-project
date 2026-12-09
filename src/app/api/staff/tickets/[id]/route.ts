import { NextRequest, NextResponse } from "next/server";
import { withStaffAccess } from "@/app/api/_lib/authorization";
import { getTicketDetail, updateTicket, type TicketAction } from "@/services/tickets/ticket-service";
import { assignTicket, loadAgentWorkload } from "@/services/tickets/ticket-routing";
import { isUuid } from "@/core/validation/identifiers";

// ─── STAFF TICKET DETAIL + QUEUE ACTIONS ────────────────────────────────────
// GET   /api/staff/tickets/[id]            → full thread (internal notes included)
// PATCH /api/staff/tickets/[id]            → claim | assign | status | priority | category | team
//
// Every action is validated by the service (transition graph, assignable
// agent, taxonomy) and audited. Staff-only: `support.tickets.manage`.

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 8 * 1024;

async function readJson(req: NextRequest): Promise<Record<string, unknown> | null> {
  try {
    const raw = await req.text();
    if (raw.length > MAX_BODY_BYTES) return null;
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withStaffAccess(req, "support.tickets.manage", async (staff) => {
  const { id } = await params;
  if (!isUuid(id)) {
    return NextResponse.json({ error: "NOT_FOUND", message: "تیکت یافت نشد" }, { status: 404 });
  }

  try {
    const result = await getTicketDetail({
      ticketId: id,
      viewer: { id: staff.ctx.user.id, role: String(staff.ctx.user.role) },
    });
    if (!result.ok) {
      return NextResponse.json({ error: "NOT_FOUND", message: result.message }, { status: result.status });
    }
    return NextResponse.json(
      { success: true, data: result.ticket },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("[staff/tickets/:id] detail failed:", err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: "SERVER_ERROR", message: "خطا در دریافت تیکت" },
      { status: 500 }
    );
  }
  });
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withStaffAccess(req, "support.tickets.manage", async (staff) => {
  const { id } = await params;
  if (!isUuid(id)) {
    return NextResponse.json({ error: "NOT_FOUND", message: "تیکت یافت نشد" }, { status: 404 });
  }

  const body = await readJson(req);
  if (!body) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "درخواست نامعتبر است" },
      { status: 400 }
    );
  }

  const actor = { id: staff.ctx.user.id, role: String(staff.ctx.user.role) };
  const action = String(body.action ?? "");

  try {
    // `assign` has its own path so the load ledger (assigned_at, status) is
    // written by the same code the automatic router uses.
    if (action === "assign") {
      const agentId = body.agentId === null ? null : String(body.agentId ?? "");
      if (agentId) {
        const workloads = await loadAgentWorkload();
        const target = workloads.find((agent) => agent.userId === agentId);
        // A supervisor may hand a ticket to anyone eligible, even an agent with
        // no tickets yet — the workload list only drives the *suggestion*.
        if (!target) {
          const { loadAssignableAgent } = await import("@/services/tickets/ticket-service");
          const valid = await loadAssignableAgent(agentId);
          if (!valid) {
            return NextResponse.json(
              { error: "VALIDATION_ERROR", message: "کارمند انتخاب‌شده معتبر نیست" },
              { status: 400 }
            );
          }
        }
      }
      const result = await assignTicket({
        ticketId: id,
        agentId: agentId || null,
        actorId: actor.id,
        reason: "manual",
      });
      if (result.reason === "ticket_missing") {
        return NextResponse.json({ error: "NOT_FOUND", message: "تیکت یافت نشد" }, { status: 404 });
      }
      const detail = await getTicketDetail({ ticketId: id, viewer: actor });
      return NextResponse.json(
        { success: true, message: "تخصیص تیکت ثبت شد", data: detail.ok ? detail.ticket : null },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    let parsed: TicketAction;
    switch (action) {
      case "claim":
        parsed = { type: "claim" };
        break;
      case "status":
        parsed = { type: "status", status: String(body.status ?? "") };
        break;
      case "priority":
        parsed = { type: "priority", priority: String(body.priority ?? "") };
        break;
      case "category":
        parsed = { type: "category", category: String(body.category ?? "") };
        break;
      case "team":
        parsed = { type: "team", team: String(body.team ?? "") };
        break;
      case "release":
        parsed = { type: "assign", agentId: null };
        break;
      default:
        return NextResponse.json(
          { error: "VALIDATION_ERROR", message: "عملیات نامعتبر است" },
          { status: 400 }
        );
    }

    const result = await updateTicket({ ticketId: id, actor, action: parsed });
    if (!result.ok) {
      return NextResponse.json(
        { error: result.status === 404 ? "NOT_FOUND" : "INVALID_ACTION", message: result.message },
        { status: result.status }
      );
    }

    const detail = await getTicketDetail({ ticketId: id, viewer: actor });
    return NextResponse.json(
      {
        success: true,
        message: "تغییرات ذخیره شد",
        data: { ticket: result.ticket, detail: detail.ok ? detail.ticket : null },
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("[staff/tickets/:id] update failed:", err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: "SERVER_ERROR", message: "خطا در به‌روزرسانی تیکت" },
      { status: 500 }
    );
  }
  });
}
