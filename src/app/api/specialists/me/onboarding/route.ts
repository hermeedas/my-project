import { NextRequest, NextResponse } from "next/server";
import { and, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  specialistProfiles,
  specialistPrivateProfiles,
  specialistServices,
  verificationDocuments,
} from "@/db/schema";
import { requireCallerUser } from "../../../_lib/slice";
import { getSpecialistContext } from "../../../_lib/specialist";
import {
  applyOnboardingPatch,
  isOnboardingStep,
  resolveOnboardingState,
  type OnboardingFacts,
} from "@/core/specialist/onboardingState";
import {
  IDENTITY_REQUIRED_DOCUMENT_TYPES,
  isIdentityApproved,
} from "@/core/trust/identityStatus";

// ─── /api/specialists/me/onboarding (H-3) ────────────────────────────────────
// GET   → the caller's onboarding progress (stored, or inferred when never
//         written, so a specialist who onboarded before migration 0032 is not
//         sent back to step one)
// PATCH → advance the step / record a dismissal
//
// UX ONLY. Nothing here authorizes anything: `resolveCapability` never reads
// this column, so writing `step: "complete"` directly grants no capability. The
// patch surface is deliberately narrow — `completedSteps` is NOT writable, it is
// derived — and steps only move forward, so a replayed or out-of-order request
// cannot make the progress bar regress.

async function readFacts(specialistId: string): Promise<OnboardingFacts> {
  const [profile] = await db
    .select({ verificationStatus: specialistProfiles.verificationStatus })
    .from(specialistProfiles)
    .where(eq(specialistProfiles.id, specialistId))
    .limit(1);

  const [claimRow, docRow, approvedRow] = await Promise.all([
    db
      .select({ value: sql<number>`count(*)`.mapWith(Number) })
      .from(specialistServices)
      .where(
        and(
          eq(specialistServices.specialistId, specialistId),
          eq(specialistServices.isActive, true)
        )
      )
      .then((r) => r[0]),
    db
      .select({ value: sql<number>`count(*)`.mapWith(Number) })
      .from(verificationDocuments)
      .where(eq(verificationDocuments.specialistId, specialistId))
      .then((r) => r[0]),
    db
      .select({ documentType: verificationDocuments.documentType })
      .from(verificationDocuments)
      .where(
        and(
          eq(verificationDocuments.specialistId, specialistId),
          eq(verificationDocuments.status, "approved"),
          inArray(
            verificationDocuments.documentType,
            IDENTITY_REQUIRED_DOCUMENT_TYPES as unknown as string[]
          ),
          or(
            isNull(verificationDocuments.expiresAt),
            gt(verificationDocuments.expiresAt, new Date())
          )
        )
      ),
  ]);

  const approvedTypes = new Set(approvedRow.map((r) => r.documentType));

  return {
    identityApproved: isIdentityApproved(profile?.verificationStatus ?? null),
    hasClaimedService: Number(claimRow?.value ?? 0) > 0,
    hasSubmittedDocuments: Number(docRow?.value ?? 0) > 0,
    identityDocumentsComplete: IDENTITY_REQUIRED_DOCUMENT_TYPES.every((t) =>
      approvedTypes.has(t)
    ),
  };
}

export async function GET(req: NextRequest) {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;

  const ctx = await getSpecialistContext(auth.callerUser);
  if (!ctx) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "پروفایل متخصص برای این حساب یافت نشد" },
      { status: 404 }
    );
  }

  const [stored, facts] = await Promise.all([
    db
      .select({ onboardingState: specialistPrivateProfiles.onboardingState })
      .from(specialistPrivateProfiles)
      .where(eq(specialistPrivateProfiles.specialistId, ctx.profile.id))
      .limit(1)
      .then((r) => r[0]),
    readFacts(ctx.profile.id),
  ]);

  const { state, inferred } = resolveOnboardingState(stored?.onboardingState, facts);

  return NextResponse.json({
    success: true,
    data: {
      ...state,
      // Tells the client whether this came from the column or was reconstructed,
      // which is what lets the UI avoid showing "resume where you left off" to
      // someone who never started.
      inferred,
    },
  });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;

  if (auth.callerUser.user.role !== "specialist") {
    return NextResponse.json(
      { error: "ROLE_MISMATCH", message: "این مسیر مخصوص متخصصین است" },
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

  const body = await req.json().catch(() => ({}));
  if (!body || typeof body !== "object") {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "بدنه درخواست نامعتبر است" },
      { status: 400 }
    );
  }

  // Reject an unknown step explicitly rather than silently ignoring it: a client
  // sending `step: "verified"` is a bug worth surfacing, and silently dropping it
  // would look like a successful save that changed nothing.
  if (body.step !== undefined && body.step !== null && !isOnboardingStep(body.step)) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "مرحله نامعتبر است" },
      { status: 400 }
    );
  }

  const [current] = await db
    .select({ onboardingState: specialistPrivateProfiles.onboardingState })
    .from(specialistPrivateProfiles)
    .where(eq(specialistPrivateProfiles.specialistId, ctx.profile.id))
    .limit(1);

  const facts = await readFacts(ctx.profile.id);
  const { state: existing } = resolveOnboardingState(
    current?.onboardingState,
    facts
  );

  const next = applyOnboardingPatch(existing, {
    step: body.step === undefined ? undefined : (body.step ?? null),
    serviceSelectedAt:
      body.serviceSelectedAt === undefined ? undefined : (body.serviceSelectedAt ?? null),
    dismissedAt: body.dismissedAt === undefined ? undefined : (body.dismissedAt ?? null),
  });

  await db
    .insert(specialistPrivateProfiles)
    .values({ specialistId: ctx.profile.id, onboardingState: next })
    .onConflictDoUpdate({ target: specialistPrivateProfiles.specialistId, set: { onboardingState: next, updatedAt: new Date() } });

  return NextResponse.json({
    success: true,
    message: "وضعیت پیشرفت به‌روزرسانی شد",
    data: { ...next, inferred: false },
  });
}
