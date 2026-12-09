import { NextRequest, NextResponse } from "next/server";
import { readChatJson, withChatCaller } from "../../_lib/chat-access";
import { getTicketDetail, addTicketMessage } from "@/services/tickets/ticket-service";
import { isUuid } from "@/core/validation/identifiers";

// ─── TICKET DETAIL + CUSTOMER REPLIES ──────────────────────────────────────
// GET  /api/tickets/[id]  → ticket + public thread (owner only)
// POST /api/tickets/[id]  → add a customer reply
//
// Staff-facing mutations live under `/api/staff/tickets/*` (they need the
// `support.tickets.manage` permission); this route is the customer contract:
// a reply only, and internal notes are never serialized to a non-staff caller.

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withChatCaller(req, async (auth) => {
  const { id } = await params;
  if (!isUuid(id)) {
    return NextResponse.json({ error: "NOT_FOUND", message: "تیکت یافت نشد" }, { status: 404 });
  }

  try {
    const result = await getTicketDetail({
      customerOnly: true,
      ticketId: id,
      viewer: { id: auth.callerUser.user.id, role: String(auth.callerUser.user.role) },
    });
    if (!result.ok) {
      return NextResponse.json(
        { error: result.status === 403 ? "FORBIDDEN" : "NOT_FOUND", message: result.message },
        { status: result.status }
      );
    }
    return NextResponse.json(
      { success: true, data: result.ticket },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("[tickets/:id] detail failed:", err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: "SERVER_ERROR", message: "خطا در دریافت تیکت" },
      { status: 500 }
    );
  }
  });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withChatCaller(req, async (auth) => {
  const { id } = await params;
  if (!isUuid(id)) {
    return NextResponse.json({ error: "NOT_FOUND", message: "تیکت یافت نشد" }, { status: 404 });
  }

  const body = await readChatJson(req, 32 * 1024);
  if (!body) return NextResponse.json({ error: "VALIDATION_ERROR", message: "پیام معتبر نیست یا حجم آن بیش از حد مجاز است" }, { status: 400 });

  try {
    if (typeof body.content !== "string" || body.content.includes("\0") || (Array.isArray(body.attachments) && body.attachments.length)) {
      return NextResponse.json({ error: "INVALID_MESSAGE", message: "در این مسیر فقط پاسخ متنی پذیرفته می‌شود" }, { status: 400 });
    }
    const result = await addTicketMessage({
      customerOnly: true,
      ticketId: id,
      author: { id: auth.callerUser.user.id, role: String(auth.callerUser.user.role) },
      content: body.content,
      // Only the staff route may set `internal`; a customer can never write a
      // note that would be hidden from themselves.
      internal: false,
    });

    if (!result.ok) {
      return NextResponse.json(
        {
          error: result.status === 404 ? "NOT_FOUND" : result.status === 403 ? "FORBIDDEN" : result.status === 409 ? "TICKET_CLOSED" : "INVALID_MESSAGE",
          message: result.message,
        },
        { status: result.status }
      );
    }

    return NextResponse.json(
      { success: true, message: "پاسخ شما ثبت شد", data: result.message },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("[tickets/:id] reply failed:", err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: "SERVER_ERROR", message: "خطا در ارسال پیام" },
      { status: 500 }
    );
  }
  });
}
