import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { verificationDocuments, specialistProfiles, users } from "@/db/schema";
import { requireStaffAccess } from "../../../../../../_lib/authorization";
import { logActivity } from "../../../../../../_lib/activity";
import { applyIdentityReviewOutcome } from "@/core/trust/identityReview";
import { parseExpiresAtInput } from "@/core/trust/documentValidity";

// ─── VERIFICATION DOCUMENT REVIEW (admin) ───────────────────────────────────
// POST /api/admin/specialists/[id]/documents/[docId]/review  { action, note }
//
// Staff approves/rejects an uploaded verification document. This route owns
// ONLY the document row; every consequence for the specialist's identity
// (verification_status, verification_level, the verification_events audit row,
// the persisted completion score and the LOW-risk qualification promotion) is
// applied by the shared `applyIdentityReviewOutcome()` — the same function the
// legacy `/api/admin/verification/review` endpoint calls, so the two can no
// longer persist different state.

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; docId: string }> }
) {
  const { id, docId } = await params;
  const staff = await requireStaffAccess(req, "admin.specialists.verify");
  if (!staff.ok) return staff.res;
  // NOTE: `docId` is the document TYPE (national_card, selfie, …), which maps
  // to the varchar `document_type` column — NOT a uuid primary key. An
  // isUuid() guard here is therefore incorrect: it rejects every real request
  // the admin UI makes. Unknown types are answered with a clean 404 by the
  // lookup below (no 22P02 risk, since the column is varchar).

  try {
    const body = await req.json();
    const action = String(body.action ?? "");
    const note = body.note ? String(body.note).trim().slice(0, 500) : null;

    if (!["approve", "reject"].includes(action)) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "عملیات باید approve یا reject باشد" },
        { status: 400 }
      );
    }

    // Optional expiry the reviewer stamps on an approval (renewable licences,
    // certificates). undefined = unchanged, null = clear, future date = set.
    // History is never rewritten — expiry governs usability only.
    const parsedExpiry = parseExpiresAtInput(body.expiresAt);
    if (!parsedExpiry.ok) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: parsedExpiry.message },
        { status: 400 }
      );
    }

    // The route segment is the document TYPE (national_card, selfie, …) —
    // resolved against the specialist's documents.
    const [doc] = await db
      .select()
      .from(verificationDocuments)
      .where(
        and(
          eq(verificationDocuments.specialistId, id),
          eq(verificationDocuments.documentType, docId)
        )
      )
      .limit(1);
    if (!doc) {
      return NextResponse.json(
        { error: "NOT_FOUND", message: "مدرک یافت نشد" },
        { status: 404 }
      );
    }

    await db
      .update(verificationDocuments)
      .set({
        status: action === "approve" ? "approved" : "rejected",
        reviewedBy: staff.ctx.user.id,
        reviewNote: note,
        reviewedAt: new Date(),
        ...(parsedExpiry.value !== undefined ? { expiresAt: parsedExpiry.value } : {}),
      })
      .where(
        and(
          eq(verificationDocuments.specialistId, id),
          eq(verificationDocuments.documentType, docId)
        )
      );

    // Recompute identity state + level + audit trail + completion score and
    // promote LOW-risk claims — ONE shared writer, never a per-route copy.
    // Previously this route skipped `verification_events` entirely and never
    // wrote `verification_level`, so a specialist approved here stayed BASIC
    // forever and had their trust score (weight 15/100) permanently suppressed.
    const outcome = await applyIdentityReviewOutcome(db, id, {
      id: staff.ctx.user.id,
      role: staff.ctx.user.role,
    }, {
      documentId: doc.id,
      documentType: doc.documentType,
      fromDocumentStatus: doc.status,
      toDocumentStatus: action === "approve" ? "approved" : "rejected",
      reason: note ?? undefined,
    });
    if (!outcome) {
      return NextResponse.json(
        { error: "NOT_FOUND", message: "پروفایل متخصص یافت نشد" },
        { status: 404 }
      );
    }
    const nextStatus = outcome.verificationStatus;

    const [specialist] = await db
      .select({ firstName: users.firstName, lastName: users.lastName })
      .from(specialistProfiles)
      .innerJoin(users, eq(specialistProfiles.userId, users.id))
      .where(eq(specialistProfiles.id, id))
      .limit(1);

    await logActivity({
      userId: staff.ctx.user.id,
      action: `verification_document_${action === "approve" ? "approved" : "rejected"}`,
      entityType: "verification_document",
      entityId: docId,
      metadata: { specialistId: id, documentType: doc.documentType, note },
    });

    return NextResponse.json({
      success: true,
      message:
        action === "approve"
          ? "مدرک تایید شد"
          : "مدرک رد شد",
      data: {
        specialistId: id,
        docId,
        status: action === "approve" ? "approved" : "rejected",
        expiresAt: parsedExpiry.value === undefined ? doc.expiresAt : parsedExpiry.value,
        verificationStatus: nextStatus,
        verificationLevel: outcome.verificationLevel,
        identityApproved: outcome.identityApproved,
        profileCompletionScore: outcome.profileCompletionScore,
        qualificationsReconciled: outcome.qualificationsReconciled,
      },
    });
  } catch {
    return NextResponse.json(
      { error: "REVIEW_ERROR", message: "خطا در بررسی مدرک" },
      { status: 500 }
    );
  }
}
