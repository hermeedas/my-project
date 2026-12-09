import { NextRequest, NextResponse } from "next/server";
import { withStaffAccess } from "@/app/api/_lib/authorization";
import { addTicketMessage } from "@/services/tickets/ticket-service";
import { isUuid } from "@/core/validation/identifiers";

// ─── STAFF TICKET REPLY / INTERNAL NOTE ─────────────────────────────────────
// POST /api/staff/tickets/[id]/messages { content, internal? }
//
//   internal = false → public reply: notifies the customer, stamps the first
//                      response, moves the ticket to `waiting_user`
//   internal = true  → staff-only note: never leaves the desk, does not touch
//                      the customer's SLA or thread visibility
//
// Staff-only: `support.tickets.manage`.

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 16 * 1024;

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withStaffAccess(req, "support.tickets.manage", async (staff) => {

  const { id } = await params;
  if (!isUuid(id)) {
    return NextResponse.json({ error: "NOT_FOUND", message: "تیکت یافت نشد" }, { status: 404 });
  }

  let body: Record<string, unknown> = {};
  try {
    const raw = await req.text();
    if (raw.length > MAX_BODY_BYTES) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "متن پیام بیش از حد طولانی است" },
        { status: 400 }
      );
    }
    const parsed = raw ? JSON.parse(raw) : {};
    body = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "درخواست نامعتبر است" },
      { status: 400 }
    );
  }

  try {
    const result = await addTicketMessage({
      ticketId: id,
      author: { id: staff.ctx.user.id, role: String(staff.ctx.user.role) },
      content: String(body.content ?? ""),
      internal: body.internal === true,
      attachments: Array.isArray(body.attachments)
        ? body.attachments.map((a) => String(a))
        : [],
    });

    if (!result.ok) {
      return NextResponse.json(
        { error: result.status === 404 ? "NOT_FOUND" : "INVALID_MESSAGE", message: result.message },
        { status: result.status }
      );
    }

    return NextResponse.json(
      {
        success: true,
        message: body.internal === true ? "یادداشت داخلی ثبت شد" : "پاسخ برای کاربر ارسال شد",
        data: result.message,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error(
      "[staff/tickets/:id/messages] failed:",
      err instanceof Error ? err.message : err
    );
    return NextResponse.json(
      { error: "SERVER_ERROR", message: "خطا در ارسال پیام" },
      { status: 500 }
    );
  }
  });
}
