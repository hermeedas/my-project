import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { settlements, specialistProfiles, users } from "@/db/schema";
import { requireStaffAccess } from "../../_lib/authorization";

// ─── STAFF WITHDRAWAL REGISTRY (final completion) ───────────────────────────
// GET /api/finance/withdrawals?status=…
// Real withdrawal (settlement) list for finance/admin, joined with the
// specialist identity. Processing happens through
// /api/finance/withdrawals/[id]/process.

export async function GET(req: NextRequest) {
  const staff = await requireStaffAccess(req, "finance.settlement.manage");
  if (!staff.ok) return staff.res;

  const url = new URL(req.url);
  const status = url.searchParams.get("status") || "";

  const conditions = [];
  if (status && status !== "all") conditions.push(eq(settlements.status, status as never));

  const rows = await db
    .select({
      settlement: settlements,
      specialistFirstName: users.firstName,
      specialistLastName: users.lastName,
    })
    .from(settlements)
    .innerJoin(specialistProfiles, eq(settlements.specialistId, specialistProfiles.id))
    .innerJoin(users, eq(specialistProfiles.userId, users.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(settlements.createdAt))
    .limit(200);

  return NextResponse.json({
    success: true,
    data: rows.map((r) => ({
      id: r.settlement.id,
      specialistId: r.settlement.specialistId,
      specialistName:
        `${r.specialistFirstName ?? ""} ${r.specialistLastName ?? ""}`.trim() || "متخصص",
      amount: Number(r.settlement.amount),
      status: r.settlement.status,
      bankInfo: r.settlement.bankInfo,
      processedAt: r.settlement.processedAt?.toISOString() ?? null,
      createdAt: r.settlement.createdAt.toISOString(),
    })),
  });
}
