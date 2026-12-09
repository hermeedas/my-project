import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { refunds, requests, specialistProfiles } from "@/db/schema";
import { withCallerUser } from "../_lib/slice";

// ─── KARIXO REFUNDS LIST (M14 hardening) ───────────────────────────────────
// GET /api/refunds?requestId=…
//
// Scoping:
//   - customer  → own refund requests
//   - specialist → refunds on requests where they are the assigned specialist
//   - staff     → all refunds (optional requestId filter)

export async function GET(req: NextRequest) {
  return withCallerUser(req, async (auth) => {

  const url = new URL(req.url);
  const requestId = url.searchParams.get("requestId");

  const conditions = [];
  if (requestId) conditions.push(eq(refunds.requestId, requestId));

  const role = auth.callerUser.user.role;
  const financeStaff = ["financial_manager", "admin", "super_admin"].includes(role);
  if (!financeStaff && role !== "client" && role !== "specialist") {
    return NextResponse.json({ success: true, data: [] });
  }
  if (role === "client") {
    conditions.push(eq(refunds.customerId, auth.callerUser.user.id));
  } else if (role === "specialist") {
    const [profile] = await db
      .select({ id: specialistProfiles.id })
      .from(specialistProfiles)
      .where(eq(specialistProfiles.userId, auth.callerUser.user.id))
      .limit(1);
    if (!profile) return NextResponse.json({ success: true, data: [] });
    const myRequests = await db
      .select({ id: requests.id })
      .from(requests)
      .where(eq(requests.selectedSpecialistId, profile.id));
    const myIds = myRequests.map((r) => r.id);
    if (myIds.length === 0) return NextResponse.json({ success: true, data: [] });
    conditions.push(inArray(refunds.requestId, myIds));
  }
  // Finance staff retain the all-refunds review lane; other roles are scoped above.

  const rows = await db
    .select()
    .from(refunds)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(refunds.createdAt));

  return NextResponse.json({
    success: true,
    data: rows.map((r) => ({
      id: r.id,
      requestId: r.requestId,
      paymentId: r.paymentId,
      customerId: r.customerId,
      amount: Number(r.amount),
      reason: r.reason,
      description: r.description,
      status: r.status,
      reviewedBy: r.reviewedBy,
      reviewNote: r.reviewNote,
      reviewedAt: r.reviewedAt?.toISOString() ?? null,
      completedAt: r.completedAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    })),
  });
  });
}
