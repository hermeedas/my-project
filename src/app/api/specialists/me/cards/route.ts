import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { specialistBankCards } from "@/db/schema";
import { requireCallerUser } from "../../../_lib/slice";
import { getSpecialistContext } from "../../../_lib/specialist";
import { logActivity } from "../../../_lib/activity";
import { requireCapability } from "../../../_lib/capability";
import { bankService } from "@/services/bank/bank-service";
import {
  irIbanValid,
  luhnValid,
  maskPan,
  normalizeDigits,
  sha256Hex,
} from "@/core/utils/bankCard";

// ─── SPECIALIST BANK CARD API ──────────────────────────────────────────────
// GET /api/specialists/me/cards        → own cards (masked PAN, never raw)
// POST /api/specialists/me/cards       → add + verify a card
//
// Security: the raw PAN is never persisted — only a masked display form and
// a SHA-256 hash (mirrors the session token-hash pattern).

export async function GET(req: NextRequest) {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;

  if (auth.callerUser.user.role !== "specialist") {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "این مسیر مخصوص متخصصین است" },
      { status: 403 }
    );
  }

  const ctx = await getSpecialistContext(auth.callerUser);
  if (!ctx) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "پروفایل متخصص برای این حساب یافت نشد" },
      { status: 404 }
    );
  }

  const cards = await db
    .select()
    .from(specialistBankCards)
    .where(eq(specialistBankCards.specialistId, ctx.profile.id))
    .orderBy(desc(specialistBankCards.isDefault), desc(specialistBankCards.createdAt));

  return NextResponse.json({
    success: true,
    data: cards.map((c) => ({
      id: c.id,
      bankName: c.bankName,
      cardHolderName: c.cardHolderName,
      maskedPan: c.maskedPan,
      iban: c.iban,
      verificationStatus: c.verificationStatus,
      isDefault: c.isDefault,
      verifiedAt: c.verifiedAt?.toISOString() ?? null,
      createdAt: c.createdAt.toISOString(),
    })),
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;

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

  try {
    const body = await req.json();
    const cardNumber = normalizeDigits(String(body.cardNumber ?? "")).replace(/\s/g, "");
    const iban = normalizeDigits(String(body.iban ?? "")).replace(/\s+/g, "").toUpperCase();
    const bankName = String(body.bankName ?? "").trim().slice(0, 100);
    const cardHolderName = String(body.cardHolderName ?? "").trim().slice(0, 150);

    if (!luhnValid(cardNumber)) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "شماره کارت معتبر نیست (Luhn)" },
        { status: 400 }
      );
    }
    if (!irIbanValid(iban)) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "شماره شبا معتبر نیست" },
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

    // Bank verification through the provider seam (mock today).
    const verification = await bankService.verifyAccount({
      cardNumber,
      iban,
      bankName,
      holderName: cardHolderName,
    });

    // An outage or missing provider is not a real mismatch. Do not persist a
    // rejected/default card or force a duplicate on the user's next attempt.
    if (verification.unavailable) return NextResponse.json(
      { error: "BANK_VERIFICATION_UNAVAILABLE", message: "سرویس تأیید حساب بانکی در دسترس نیست" },
      { status: 503, headers: { "Cache-Control": "private, no-store" } },
    );
    const panHash = await sha256Hex(cardNumber);
    const [existing] = await db
      .select({ id: specialistBankCards.id })
      .from(specialistBankCards)
      .where(
        and(
          eq(specialistBankCards.specialistId, ctx.profile.id),
          eq(specialistBankCards.panHash, panHash)
        )
      )
      .limit(1);
    if (existing) {
      return NextResponse.json(
        { error: "DUPLICATE_CARD", message: "این کارت قبلاً ثبت شده است" },
        { status: 409 }
      );
    }

    const existingCards = await db
      .select({ id: specialistBankCards.id })
      .from(specialistBankCards)
      .where(eq(specialistBankCards.specialistId, ctx.profile.id))
      .limit(1);

    const [inserted] = await db
      .insert(specialistBankCards)
      .values({
        specialistId: ctx.profile.id,
        bankName: verification.bankName ?? bankName,
        cardHolderName,
        maskedPan: maskPan(cardNumber),
        panHash,
        iban,
        verificationStatus: verification.verified ? "approved" : "rejected",
        isDefault: existingCards.length === 0,
        verifiedAt: verification.verified ? new Date() : null,
      })
      .returning();

    await logActivity({
      userId: auth.callerUser.user.id,
      action: "bank_card_added",
      entityType: "bank_card",
      entityId: inserted.id,
      metadata: { verified: verification.verified, bankName },
    });

    return NextResponse.json({
      success: true,
      message: verification.message,
      data: {
        id: inserted.id,
        bankName: inserted.bankName,
        cardHolderName: inserted.cardHolderName,
        maskedPan: inserted.maskedPan,
        iban: inserted.iban,
        verificationStatus: inserted.verificationStatus,
        isDefault: inserted.isDefault,
        verifiedAt: inserted.verifiedAt?.toISOString() ?? null,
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
