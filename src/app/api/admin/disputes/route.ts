import { NextRequest, NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { disputes, requests, users } from "@/db/schema";
import { withStaffAccess } from "../../_lib/authorization";

// ─── KARIXO ADMIN DISPUTES (final completion) ───────────────────────────────
// GET /api/admin/disputes — real dispute list from PostgreSQL (staff-only).
// Honest empty state when no disputes exist yet.

export async function GET(req: NextRequest) {
  return withStaffAccess(req, "disputes.manage", async (_staff) => {

  const rows = await db
    .select({
      id: disputes.id,
      requestId: disputes.requestId,
      filedById: disputes.filedById,
      filedByRole: disputes.filedByRole,
      reason: disputes.reason,
      description: disputes.description,
      status: disputes.status,
      resolution: disputes.resolution,
      createdAt: disputes.createdAt,
      updatedAt: disputes.updatedAt,
      requestTitle: requests.title,
      filerFirstName: users.firstName,
      filerLastName: users.lastName,
    })
    .from(disputes)
    .leftJoin(requests, eq(disputes.requestId, requests.id))
    .leftJoin(users, eq(disputes.filedById, users.id))
    .orderBy(desc(disputes.createdAt))
    .limit(100);

  return NextResponse.json({
    success: true,
    data: rows.map((r) => ({
      id: r.id,
      requestId: r.requestId,
      requestTitle: r.requestTitle,
      filedById: r.filedById,
      filedByName:
        `${r.filerFirstName ?? ""} ${r.filerLastName ?? ""}`.trim() || null,
      filedByRole: r.filedByRole,
      reason: r.reason,
      description: r.description,
      status: r.status,
      resolution: r.resolution,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    })),
  });
  });
}
