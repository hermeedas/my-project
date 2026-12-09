import { NextRequest, NextResponse } from "next/server";
import { withStaffAccess } from "@/app/api/_lib/authorization";
import { rebalanceQueue } from "@/services/tickets/ticket-routing";
import { isTicketTeam } from "@/core/tickets/taxonomy";

// ─── REBALANCE THE SUPPORT QUEUE ────────────────────────────────────────────
// POST /api/staff/tickets/rebalance { team? }
//
// Hands every *unassigned* active ticket to the least-loaded eligible agent.
// It never steals a ticket that already has an owner, so it is safe to run
// while the team is working. Restricted to admin/super_admin: redistribution
// is a supervisory action, not something an agent triggers on a colleague.

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  return withStaffAccess(req, "support.tickets.manage", async (staff) => {

  const role = String(staff.ctx.user.role);
  if (role !== "admin" && role !== "super_admin") {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "توزیع مجدد صف فقط توسط مدیر امکان‌پذیر است" },
      { status: 403 }
    );
  }

  let team: string | undefined;
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    if (typeof body.team === "string" && isTicketTeam(body.team)) team = body.team;
  } catch {
    team = undefined;
  }

  try {
    const result = await rebalanceQueue({ actorId: staff.ctx.user.id, team: team as never });
    return NextResponse.json(
      {
        success: true,
        message:
          result.assigned > 0
            ? `${result.assigned.toLocaleString("fa-IR")} تیکت بین کارشناسان توزیع شد`
            : "تیکت بدون صاحبی برای توزیع وجود نداشت",
        data: result,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("[staff/tickets/rebalance] failed:", err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: "SERVER_ERROR", message: "خطا در توزیع تیکت‌ها" },
      { status: 500 }
    );
  }
  });
}
