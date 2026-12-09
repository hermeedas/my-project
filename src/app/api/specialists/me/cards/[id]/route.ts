import { NextRequest, NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { specialistBankCards } from "@/db/schema";
import { requireCallerUser } from "../../../../_lib/slice";
import { getSpecialistContext } from "../../../../_lib/specialist";
import { logActivity } from "../../../../_lib/activity";
import { requireCapability } from "../../../../_lib/capability";
import { isUuid } from "@/core/validation/identifiers";

// ─── SPECIALIST BANK CARD MANAGEMENT ───────────────────────────────────────
// PATCH  /api/specialists/me/cards/[id]  → set as default (or update fields)
// DELETE /api/specialists/me/cards/[id]  → remove card (default re-assigned)

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;
  if (!isUuid(id)) {
    return NextResponse.json({ error: "NOT_FOUND", message: "کارت بانکی یافت نشد" }, { status: 404 });
  }

  if (auth.callerUser.user.role !== "specialist") {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "این مسیر مخصوص متخصصین است" },
      { status: 403 }
    );
  }

  // Capability gate (§I.3.1 / §I.3.4): re-resolved on EVERY call and never
  // cached, so an account suspended mid-flight loses this action at the next
  // request rather than at the next page load. `hidden` is refused exactly
  // like `locked` — hiding a module in the UI never permits it by URL.
  const capGate = await requireCapability(auth.callerUser, "profile");
  if (!capGate.ok) return capGate.res;

  const ctx = await getSpecialistContext(auth.callerUser);
  if (!ctx) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "پروفایل متخصص برای این حساب یافت نشد" },
      { status: 404 }
    );
  }

  const [card] = await db
    .select()
    .from(specialistBankCards)
    .where(eq(specialistBankCards.id, id))
    .limit(1);
  if (!card || card.specialistId !== ctx.profile.id) {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "این کارت متعلق به شما نیست" },
      { status: 403 }
    );
  }

  try {
    const body = await req.json();

    if (body.isDefault === true && !card.isDefault) {
      // Unset the previous default, then set the new one (atomic).
      await db.transaction(async (tx) => {
        await tx
          .update(specialistBankCards)
          .set({ isDefault: false, updatedAt: new Date() })
          .where(eq(specialistBankCards.specialistId, ctx.profile.id));
        await tx
          .update(specialistBankCards)
          .set({ isDefault: true, updatedAt: new Date() })
          .where(eq(specialistBankCards.id, card.id));
      });
    }

    await logActivity({
      userId: auth.callerUser.user.id,
      action: "bank_card_updated",
      entityType: "bank_card",
      entityId: card.id,
      metadata: { isDefault: Boolean(body.isDefault) },
    });

    const [fresh] = await db
      .select()
      .from(specialistBankCards)
      .where(eq(specialistBankCards.id, card.id))
      .limit(1);

    return NextResponse.json({
      success: true,
      message: "کارت بانکی به‌روزرسانی شد",
      data: {
        id: fresh.id,
        bankName: fresh.bankName,
        cardHolderName: fresh.cardHolderName,
        maskedPan: fresh.maskedPan,
        iban: fresh.iban,
        verificationStatus: fresh.verificationStatus,
        isDefault: fresh.isDefault,
        verifiedAt: fresh.verifiedAt?.toISOString() ?? null,
        createdAt: fresh.createdAt.toISOString(),
      },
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
    return NextResponse.json({ error: "NOT_FOUND", message: "کارت بانکی یافت نشد" }, { status: 404 });
  }

  if (auth.callerUser.user.role !== "specialist") {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "این مسیر مخصوص متخصصین است" },
      { status: 403 }
    );
  }

  // Capability gate (§I.3.1 / §I.3.4): re-resolved on EVERY call and never
  // cached, so an account suspended mid-flight loses this action at the next
  // request rather than at the next page load. `hidden` is refused exactly
  // like `locked` — hiding a module in the UI never permits it by URL.
  const capGate = await requireCapability(auth.callerUser, "profile");
  if (!capGate.ok) return capGate.res;

  const ctx = await getSpecialistContext(auth.callerUser);
  if (!ctx) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "پروفایل متخصص برای این حساب یافت نشد" },
      { status: 404 }
    );
  }

  const [card] = await db
    .select()
    .from(specialistBankCards)
    .where(eq(specialistBankCards.id, id))
    .limit(1);
  if (!card || card.specialistId !== ctx.profile.id) {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "این کارت متعلق به شما نیست" },
      { status: 403 }
    );
  }

  const wasDefault = card.isDefault;
  await db
    .delete(specialistBankCards)
    .where(eq(specialistBankCards.id, id));

  // Re-assign default to the newest remaining card.
  if (wasDefault) {
    const [next] = await db
      .select()
      .from(specialistBankCards)
      .where(eq(specialistBankCards.specialistId, ctx.profile.id))
      .orderBy(desc(specialistBankCards.createdAt))
      .limit(1);
    if (next) {
      await db
        .update(specialistBankCards)
        .set({ isDefault: true, updatedAt: new Date() })
        .where(eq(specialistBankCards.id, next.id));
    }
  }

  await logActivity({
    userId: auth.callerUser.user.id,
    action: "bank_card_deleted",
    entityType: "bank_card",
    entityId: card.id,
  });

  return NextResponse.json({
    success: true,
    message: "کارت بانکی حذف شد",
  });
}
