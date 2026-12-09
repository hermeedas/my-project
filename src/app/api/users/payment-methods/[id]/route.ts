import { NextRequest, NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { paymentMethods } from "@/db/schema";
import { requireCallerUser } from "../../../_lib/slice";
import { logActivity } from "../../../_lib/activity";
import { isUuid } from "@/core/validation/identifiers";

// ─── CUSTOMER PAYMENT METHOD MANAGEMENT (M14.1) ─────────────────────────────
// PATCH  → set as default (ownership-checked)
// DELETE → remove (ownership-checked, default re-assigned to newest card)

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;
  if (!isUuid(id)) {
    return NextResponse.json({ error: "NOT_FOUND", message: "روش پرداخت یافت نشد" }, { status: 404 });
  }

  const [card] = await db
    .select()
    .from(paymentMethods)
    .where(eq(paymentMethods.id, id))
    .limit(1);
  if (!card || card.userId !== auth.callerUser.user.id) {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "این کارت متعلق به شما نیست" },
      { status: 403 }
    );
  }

  try {
    const body = await req.json();
    if (body.isDefault === true && !card.isDefault) {
      await db.transaction(async (tx) => {
        await tx
          .update(paymentMethods)
          .set({ isDefault: false, updatedAt: new Date() })
          .where(eq(paymentMethods.userId, auth.callerUser.user.id));
        await tx
          .update(paymentMethods)
          .set({ isDefault: true, updatedAt: new Date() })
          .where(eq(paymentMethods.id, card.id));
      });
    }

    await logActivity({
      userId: auth.callerUser.user.id,
      action: "payment_method_updated",
      entityType: "payment_method",
      entityId: card.id,
    });

    return NextResponse.json({
      success: true,
      message: "کارت پیش‌فرض تغییر کرد",
    });
  } catch {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "درخواست نامعتبر است" },
      { status: 400 }
    );
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;
  if (!isUuid(id)) {
    return NextResponse.json({ error: "NOT_FOUND", message: "روش پرداخت یافت نشد" }, { status: 404 });
  }

  const [card] = await db
    .select()
    .from(paymentMethods)
    .where(eq(paymentMethods.id, id))
    .limit(1);
  if (!card || card.userId !== auth.callerUser.user.id) {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "این کارت متعلق به شما نیست" },
      { status: 403 }
    );
  }

  const wasDefault = card.isDefault;
  await db.delete(paymentMethods).where(eq(paymentMethods.id, id));

  if (wasDefault) {
    const [next] = await db
      .select()
      .from(paymentMethods)
      .where(eq(paymentMethods.userId, auth.callerUser.user.id))
      .orderBy(desc(paymentMethods.createdAt))
      .limit(1);
    if (next) {
      await db
        .update(paymentMethods)
        .set({ isDefault: true, updatedAt: new Date() })
        .where(eq(paymentMethods.id, next.id));
    }
  }

  await logActivity({
    userId: auth.callerUser.user.id,
    action: "payment_method_deleted",
    entityType: "payment_method",
    entityId: card.id,
  });

  return NextResponse.json({
    success: true,
    message: "کارت حذف شد",
  });
}
