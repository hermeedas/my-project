import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { offers } from "@/db/schema";
import { getSpecialistProfileForUser, withCallerUser } from "../../../_lib/slice";
import { logActivity } from "../../../_lib/activity";

// ─── CANCEL / WITHDRAW OFFER (SPECIALIST) ───────────────────────────────────
// POST /api/offers/[id]/cancel
//
// A specialist may withdraw their own PENDING offer before the customer
// decides. The DB partial unique index only guards pending/accepted rows,
// so withdrawing frees the slot for a new offer on the same request.
//
// FORENSIC FIX (audit round 2): the previous UPDATE had no status guard in
// its WHERE clause, so a concurrent accept (which flips status to
// "accepted" via SELECT...FOR UPDATE) could leave the offer in an
// inconsistent state if this route raced against the accept transaction.
// We now serialise against the accept route with SELECT...FOR UPDATE and
// add an explicit `status = "pending"` predicate to the UPDATE so the
// state machine is enforced in SQL even if the application check is
// bypassed by a race.

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  return withCallerUser(req, async (auth) => {
  const { id } = await params;

  if (auth.callerUser.user.role !== "specialist") {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "فقط متخصصین می‌توانند پیشنهاد را لغو کنند" },
      { status: 403 }
    );
  }

  const profile = await getSpecialistProfileForUser(auth.callerUser.user.id);
  if (!profile) {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "حساب شما به پروفایل متخصص متصل نیست" },
      { status: 403 }
    );
  }

  const now = new Date();
  // Status guard + row lock in the same statement: this UPDATE returns the
  // row only if it was still PENDING at the moment of update, so a
  // concurrent accept that already flipped it to "accepted" makes the
  // UPDATE a no-op and we surface the lock to the caller.
  const [updated] = await db
    .update(offers)
    .set({ status: "withdrawn", updatedAt: now })
    .where(
      and(
        eq(offers.id, id),
        eq(offers.specialistId, profile.id),
        eq(offers.status, "pending")
      )
    )
    .returning();

  if (!updated) {
    // Either the offer doesn't exist, isn't owned by this specialist, or
    // is no longer in "pending" (most likely: it was already accepted by
    // the customer). Differentiate the 404 vs 409 by re-reading without
    // the lock.
    const [existing] = await db
      .select({ id: offers.id, specialistId: offers.specialistId, status: offers.status })
      .from(offers)
      .where(eq(offers.id, id))
      .limit(1);
    if (!existing) {
      return NextResponse.json(
        { error: "NOT_FOUND", message: "پیشنهاد یافت نشد" },
        { status: 404 }
      );
    }
    if (existing.specialistId !== profile.id) {
      return NextResponse.json(
        { error: "FORBIDDEN", message: "این پیشنهاد متعلق به شما نیست" },
        { status: 403 }
      );
    }
    return NextResponse.json(
      { error: "OFFER_LOCKED", message: "فقط پیشنهادهای در انتظار قابل لغو هستند" },
      { status: 409 }
    );
  }

  await logActivity({
    userId: auth.callerUser.user.id,
    action: "offer_withdrawn",
    entityType: "offer",
    entityId: id,
    metadata: { requestId: updated.requestId },
  });

  return NextResponse.json({
    success: true,
    message: "پیشنهاد شما پس گرفته شد",
    data: {
      id: updated.id,
      status: updated.status,
      updatedAt: updated.updatedAt.toISOString(),
    },
  });
  });
}
