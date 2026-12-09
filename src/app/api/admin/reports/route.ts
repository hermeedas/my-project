import { NextRequest, NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { reports, users } from "@/db/schema";
import { requireStaffAccess } from "../../_lib/authorization";
import { runWithRlsUserIdentity } from "@/db/rls-identity";

// ─── KARIXO ADMIN REPORTS LIST ─────────────────────────────────────────────
// GET /api/admin/reports — report list from PostgreSQL (staff-only).
// Requires the dedicated moderation permission. Support agents do not receive
// the cross-user reporter/evidence directory.

export async function GET(req: NextRequest) {
  const staff = await requireStaffAccess(req, "reports.manage");
  if (!staff.ok) return staff.res;

  return runWithRlsUserIdentity({ kind: "user", subject: staff.ctx.user.id }, async () => {
  const url = new URL(req.url);
  const status = url.searchParams.get("status");

  const conditions = [];
  if (status && status !== "all") {
    conditions.push(eq(reports.status, status as never));
  }

  const { and } = await import("drizzle-orm");

  const rows = await db
    .select({
      id: reports.id,
      reporterId: reports.reporterId,
      reportedUserId: reports.reportedUserId,
      entityType: reports.entityType,
      category: reports.category,
      description: reports.description,
      status: reports.status,
      createdAt: reports.createdAt,
      reporterFirstName: users.firstName,
      reporterLastName: users.lastName,
    })
    .from(reports)
    .leftJoin(users, eq(reports.reporterId, users.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(reports.createdAt))
    .limit(200);

  // Resolve reported user names
  const enriched = await Promise.all(
    rows.map(async (r) => {
      let reportedUserName: string | null = null;
      if (r.reportedUserId) {
        const [reported] = await db
          .select({ firstName: users.firstName, lastName: users.lastName })
          .from(users)
          .where(eq(users.id, r.reportedUserId))
          .limit(1);
        if (reported) {
          reportedUserName =
            `${reported.firstName ?? ""} ${reported.lastName ?? ""}`.trim() || null;
        }
      }
      return {
        id: r.id,
        reporterName:
          `${r.reporterFirstName ?? ""} ${r.reporterLastName ?? ""}`.trim() || null,
        entityType: r.entityType,
        reportedUserName,
        category: r.category,
        description: r.description,
        status: r.status,
        createdAt: r.createdAt.toISOString(),
      };
    })
  );

  return NextResponse.json({
    success: true,
    data: enriched,
  });
  });
}
