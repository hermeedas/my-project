import { NextRequest, NextResponse } from "next/server";
import { withStaffAccess } from "@/app/api/_lib/authorization";
import { loadTicketOversight } from "@/services/tickets/ticket-oversight";

// ─── TICKET OVERSIGHT (SUPERVISOR VIEW) ─────────────────────────────────────
// GET /api/staff/tickets/oversight?days=7
//
// The supervisory layer above the queue: SLA health, distribution fairness,
// ageing of the unassigned pool, the tickets that need an intervention today,
// and the activity ledger per agent.
//
// Access: supervisors only (admin / super_admin). A support agent already has
// the per-ticket workspace; this endpoint exposes the performance of colleagues
// and is therefore a management surface, not a working one.

export const dynamic = "force-dynamic";

const SUPERVISOR_ROLES = ["admin", "super_admin"];

export async function GET(req: NextRequest) {
  return withStaffAccess(req, "support.tickets.manage", async (staff) => {

  const role = String(staff.ctx.user.role);
  if (!SUPERVISOR_ROLES.includes(role)) {
    return NextResponse.json(
      {
        error: "FORBIDDEN",
        message: "این داشبورد نظارتی فقط برای مدیر و مدیر ارشد است",
      },
      { status: 403 }
    );
  }

  const days = Number(req.nextUrl.searchParams.get("days"));
  const windowDays = Number.isFinite(days) && days > 0 ? days : 7;

  try {
    const oversight = await loadTicketOversight({ windowDays });
    return NextResponse.json(
      { success: true, data: oversight },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error(
      "[staff/tickets/oversight] failed:",
      err instanceof Error ? `${err.name}: ${err.message}` : err
    );
    return NextResponse.json(
      { error: "SERVER_ERROR", message: "خطا در دریافت گزارش نظارتی تیکت‌ها" },
      { status: 500 }
    );
  }
  });
}
