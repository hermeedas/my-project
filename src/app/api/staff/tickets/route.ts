import { NextRequest, NextResponse } from "next/server";
import { withStaffAccess } from "@/app/api/_lib/authorization";
import {
  isStaffViewer,
  listTickets,
  loadTicketStats,
  type ListTicketFilters,
} from "@/services/tickets/ticket-service";
import { loadAgentWorkload } from "@/services/tickets/ticket-routing";
import { isTicketCategory, isTicketPriority, isTicketStatus, isTicketTeam } from "@/core/tickets/taxonomy";

// ─── STAFF TICKET QUEUE ─────────────────────────────────────────────────────
// GET /api/staff/tickets
//   ?status=open,in_progress &priority=high &category=financial &team=finance
//   &assignment=me|unassigned|all &q=… &includeClosed=1 &limit=…
//
// Returns the filtered queue, the counters the desk header shows, and the
// live workload of every eligible agent (so a supervisor can see the
// distribution at a glance). Staff-only: `support.tickets.manage`.

export const dynamic = "force-dynamic";

function parseCsv(value: string | null): string[] | undefined {
  if (!value) return undefined;
  const items = value
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
  return items.length > 0 ? items : undefined;
}

export async function GET(req: NextRequest) {
  return withStaffAccess(req, "support.tickets.manage", async (staff) => {
  const viewer = { id: staff.ctx.user.id, role: String(staff.ctx.user.role) };
  if (!isStaffViewer(viewer.role)) {
    return NextResponse.json({ error: "FORBIDDEN", message: "دسترسی غیرمجاز" }, { status: 403 });
  }

  const params = req.nextUrl.searchParams;

  const statusFilter = parseCsv(params.get("status"))?.filter(isTicketStatus);
  const priority = params.get("priority");
  const category = params.get("category");
  const team = params.get("team");
  const assignmentParam = params.get("assignment");

  const filters: ListTicketFilters = {
    status: statusFilter && statusFilter.length > 0 ? statusFilter : undefined,
    priority: priority && isTicketPriority(priority) ? priority : undefined,
    category: category && isTicketCategory(category) ? category : undefined,
    team: team && isTicketTeam(team) ? team : undefined,
    assignment:
      assignmentParam === "me" || assignmentParam === "unassigned" || assignmentParam === "all"
        ? assignmentParam
        : "all",
    q: params.get("q")?.slice(0, 120) ?? undefined,
    includeClosed: params.get("includeClosed") === "1",
    limit: Number(params.get("limit")) || 60,
    offset: Number(params.get("offset")) || 0,
  };

  try {
    const [tickets, stats, workload] = await Promise.all([
      listTickets({ viewer, filters }),
      loadTicketStats({ viewer }),
      // The whole team's workload, not just the filtered slice: the point is to
      // see how the queue is spread, independent of the current filter.
      loadAgentWorkload(),
    ]);

    return NextResponse.json(
      {
        success: true,
        data: {
          tickets,
          stats,
          workload,
          viewer: { id: viewer.id, role: viewer.role, canOwn: true },
          appliedFilters: filters,
        },
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error(
      "[staff/tickets] list failed:",
      err instanceof Error ? `${err.name}: ${err.message}` : err
    );
    return NextResponse.json(
      { error: "SERVER_ERROR", message: "خطا در دریافت صف تیکت‌ها" },
      { status: 500 }
    );
  }
  });
}
