import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { verificationDocuments } from "@/db/schema";
import { eq } from "drizzle-orm";
import { requireStaffAccess } from "../../../_lib/authorization";
import { applyIdentityReviewOutcome } from "@/core/trust/identityReview";
import { isUuid } from "@/core/validation/identifiers";
import { parseExpiresAtInput } from "@/core/trust/documentValidity";

// ─── ADMIN VERIFICATION REVIEW (legacy) — RBAC PROTECTED + AUDIT LOGGED ───
// Thin alias over the shared identity-review writer. This endpoint addresses a
// document by its uuid; the canonical
// `/api/admin/specialists/[id]/documents/[docId]/review` addresses it by
// (specialistId, documentType). Both now persist EXACTLY the same state via
// `applyIdentityReviewOutcome()` — previously this was the only writer of
// `verification_level`, so which endpoint an admin happened to use changed the
// specialist's trust score and booking tier.

export async function POST(req: NextRequest) {
  // Single authoritative RBAC check. This endpoint was previously gated by
  // requireCallerUser + a parallel inline role array, which bypassed the
  // permission matrix (and therefore custom roles). It now goes through the
  // same `admin.specialists.verify` permission as the canonical document review
  // path.
  const auth = await requireStaffAccess(req, "admin.specialists.verify");
  if (!auth.ok) return auth.res;

  const body = await req.json().catch(() => ({}));
  const { documentId, action, reason } = body as { documentId: string; action: "approve" | "reject"; reason?: string; expiresAt?: unknown };

  const parsedExpiry = parseExpiresAtInput((body as Record<string, unknown>).expiresAt);
  if (!parsedExpiry.ok) {
    return NextResponse.json({ error: "VALIDATION", message: parsedExpiry.message }, { status: 400 });
  }

  if (!documentId || !action) {
    return NextResponse.json({ error: "VALIDATION", message: "documentId و action الزامی" }, { status: 400 });
  }
  if (!isUuid(documentId)) {
    // Avoid a Postgres 22P02 500 for non-uuid input.
    return NextResponse.json({ error: "NOT_FOUND", message: "مدرک یافت نشد" }, { status: 404 });
  }
  if (!reason && action === "reject") {
    return NextResponse.json({ error: "VALIDATION", message: "برای رد، دلیل الزامی است" }, { status: 400 });
  }

  const [doc] = await db.select().from(verificationDocuments).where(eq(verificationDocuments.id, documentId)).limit(1);
  if (!doc) return NextResponse.json({ error: "NOT_FOUND", message: "مدرک یافت نشد" }, { status: 404 });

  const newStatus = action === "approve" ? "approved" : "rejected";

  const [updated] = await db.update(verificationDocuments).set({
    status: newStatus as any,
    reviewedBy: auth.ctx.user.id,
    reviewNote: reason || null,
    reviewedAt: new Date(),
    rejectionReason: action === "reject" ? reason : null,
    ...(parsedExpiry.value !== undefined ? { expiresAt: parsedExpiry.value } : {}),
  } as any).where(eq(verificationDocuments.id, documentId)).returning();

  // The audit row is written by `applyIdentityReviewOutcome()` below — the same
  // single writer the canonical review endpoint uses. This route used to insert
  // its own event here; keeping both would record two rows per review and mix
  // document-status transitions with identity-status transitions in one table.
  // The document context (id, type, from/to status, reason) travels in the
  // shared event's metadata instead.

  // ── Recompute IDENTITY from the REQUIRED documents ────────────────────
  // Identity approval is gated on national_card + selfie both being approved
  // — the SAME rule as the canonical /documents/[docId]/review endpoint,
  // because it is now literally the same function. A single approved
  // certificate/license must never flip identity to approved on its own.
  const outcome = await applyIdentityReviewOutcome(
    db,
    doc.specialistId,
    { id: auth.ctx.user.id, role: auth.ctx.user.role },
    {
      documentId,
      documentType: doc.documentType,
      fromDocumentStatus: doc.status,
      toDocumentStatus: newStatus,
      reason: reason || undefined,
    }
  );
  if (!outcome) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "پروفایل متخصص یافت نشد" },
      { status: 404 }
    );
  }

  return NextResponse.json({
    success: true,
    data: {
      ...updated,
      verificationStatus: outcome.verificationStatus,
      verificationLevel: outcome.verificationLevel,
      identityApproved: outcome.identityApproved,
      profileCompletionScore: outcome.profileCompletionScore,
      qualificationsReconciled: outcome.qualificationsReconciled,
    },
    message: action === "approve" ? "مدرک تایید شد" : "مدرک رد شد",
  });
}
