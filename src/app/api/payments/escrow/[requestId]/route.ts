import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { escrows, requests, specialistProfiles } from "@/db/schema";
import { withCallerUser } from "../../../_lib/slice";

// ─── ESCROW DETAIL (M14 hardening) ─────────────────────────────────────────
// Financial data is ownership-scoped. Only these callers may read a
// request's escrow record:
//   - the request customer (owner)
//   - the assigned specialist (selected specialist profile → user)
//   - authorized staff (financial_manager / admin / super_admin)
// Everyone else gets 403 — random authenticated users never see amounts.

const STAFF_ESCROW_ROLES = ["financial_manager", "admin", "super_admin"];

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ requestId: string }> }
) {
  return withCallerUser(req, async (auth) => {
  const { requestId } = await params;

  const [request] = await db
    .select()
    .from(requests)
    .where(eq(requests.id, requestId))
    .limit(1);
  if (!request) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "درخواست یافت نشد" },
      { status: 404 }
    );
  }

  // Ownership / role gate.
  const isOwner = request.userId === auth.callerUser.user.id;
  const isStaff = STAFF_ESCROW_ROLES.includes(auth.callerUser.user.role);

  let isAssignedSpecialist = false;
  if (!isOwner && !isStaff && request.selectedSpecialistId) {
    const [profile] = await db
      .select({ userId: specialistProfiles.userId })
      .from(specialistProfiles)
      .where(eq(specialistProfiles.id, request.selectedSpecialistId))
      .limit(1);
    isAssignedSpecialist = profile?.userId === auth.callerUser.user.id;
  }

  if (!isOwner && !isStaff && !isAssignedSpecialist) {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "شما به اطلاعات مالی این درخواست دسترسی ندارید" },
      { status: 403 }
    );
  }

  const [escrow] = await db
    .select()
    .from(escrows)
    .where(eq(escrows.requestId, requestId))
    .limit(1);

  if (!escrow) {
    return NextResponse.json({
      success: true,
      data: null,
      message: "پرداخت ثبت‌شده‌ای برای این درخواست یافت نشد",
    });
  }

  return NextResponse.json({
    success: true,
    data: {
      status: escrow.status,
      amount: Number(escrow.amount),
      commissionAmount: Number(escrow.commissionAmount),
      settlementAmount: Number(escrow.settlementAmount),
      updatedAt: escrow.updatedAt.toISOString(),
    },
  });
  });
}
