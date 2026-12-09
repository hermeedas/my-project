import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { paymentMethods } from "@/db/schema";
import { requireCallerUser } from "../../_lib/slice";
import { logActivity } from "../../_lib/activity";
import { luhnValid, maskPan, normalizeDigits, sha256Hex } from "@/core/utils/bankCard";

// ─── KARIXO CUSTOMER PAYMENT METHODS API (M14.1) ───────────────────────────
// Database-backed saved cards:
//   GET    /api/users/payment-methods        → own cards (masked only)
//   POST   /api/users/payment-methods        → add a card (Luhn-verified,
//                                               raw PAN never persisted)
// The real gateway is a later infrastructure step; today the card is marked
// verified after checksum validation (no external bank connection).

export async function GET(req: NextRequest) {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;

  const rows = await db
    .select()
    .from(paymentMethods)
    .where(eq(paymentMethods.userId, auth.callerUser.user.id))
    .orderBy(desc(paymentMethods.isDefault), desc(paymentMethods.createdAt));

  return NextResponse.json({
    success: true,
    data: rows.map((c) => ({
      id: c.id,
      bankName: c.bankName,
      cardHolderName: c.cardHolderName,
      maskedPan: c.maskedPan,
      verificationStatus: c.verificationStatus,
      isDefault: c.isDefault,
      createdAt: c.createdAt.toISOString(),
    })),
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;

  try {
    const body = await req.json();
    const cardNumber = normalizeDigits(String(body.cardNumber ?? "")).replace(/\s/g, "");
    const bankName = String(body.bankName ?? "").trim().slice(0, 100);
    const cardHolderName = String(body.cardHolderName ?? "").trim().slice(0, 150);

    // Checksum validation (the mock gateway of today; a real gateway replaces
    // this step during the infrastructure phase).
    if (!luhnValid(cardNumber)) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "شماره کارت معتبر نیست" },
        { status: 400 }
      );
    }
    if (!bankName) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "نام بانک الزامی است" },
        { status: 400 }
      );
    }
    if (cardHolderName.length < 3) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "نام دارنده کارت الزامی است" },
        { status: 400 }
      );
    }

    const panHash = await sha256Hex(cardNumber);

    // FORENSIC FIX (audit round 3): the previous duplicate check was scoped
    // to the entire `payment_methods` table, so user B adding a card that
    // user A had already saved would return 409 (revealing "this PAN is in
    // our system") and could not be added — even though the DB unique index
    // is `(userId, panHash)` and would have accepted it. Scope the check to
    // the caller's own cards, matching the unique index.
    const [existing] = await db
      .select({ id: paymentMethods.id })
      .from(paymentMethods)
      .where(and(eq(paymentMethods.userId, auth.callerUser.user.id), eq(paymentMethods.panHash, panHash)))
      .limit(1);
    if (existing) {
      return NextResponse.json(
        { error: "DUPLICATE_CARD", message: "این کارت قبلاً ثبت شده است" },
        { status: 409 }
      );
    }

    const [first] = await db
      .select({ id: paymentMethods.id })
      .from(paymentMethods)
      .where(eq(paymentMethods.userId, auth.callerUser.user.id))
      .limit(1);

    const [inserted] = await db
      .insert(paymentMethods)
      .values({
        userId: auth.callerUser.user.id,
        bankName,
        cardHolderName,
        maskedPan: maskPan(cardNumber),
        panHash,
        verificationStatus: "approved",
        isDefault: !first,
      })
      .returning();

    await logActivity({
      userId: auth.callerUser.user.id,
      action: "payment_method_added",
      entityType: "payment_method",
      entityId: inserted.id,
      metadata: { bankName },
    });

    return NextResponse.json({
      success: true,
      message: "کارت با موفقیت افزوده شد",
      data: {
        id: inserted.id,
        bankName: inserted.bankName,
        cardHolderName: inserted.cardHolderName,
        maskedPan: inserted.maskedPan,
        verificationStatus: inserted.verificationStatus,
        isDefault: inserted.isDefault,
        createdAt: inserted.createdAt.toISOString(),
      },
    });
  } catch {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "اطلاعات کارت معتبر نیست" },
      { status: 400 }
    );
  }
}
