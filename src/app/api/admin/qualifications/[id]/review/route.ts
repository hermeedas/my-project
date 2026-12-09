import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  specialistServiceQualifications,
  specialistProfiles,
  verificationDocuments,
  verificationEvents,
  users,
} from "@/db/schema";
import { withStaffAccess } from "../../../../_lib/authorization";
import { logActivity } from "../../../../_lib/activity";
import { isUuid } from "@/core/validation/identifiers";
import {
  buildEvidenceSnapshot,
  evaluateQualificationReview,
  isIdentityApproved,
  type QualificationPath,
  type QualificationStatus,
} from "@/core/trust/qualification";
import { isDocumentEffective } from "@/core/trust/documentValidity";
import { resolveRiskProfiles } from "@/db/catalog";
import { services } from "@/db/schema";

// ─── ADMIN: SERVICE QUALIFICATION REVIEW ────────────────────────────────────
// POST /api/admin/qualifications/[id]/review  { action, path?, note?, expiresAt? }
//
// action: approve | reject | suspend | review_required
// path (approve only): documented | experiential — how the qualification was
//   earned. Approvals are validated by the shared engine (evaluateQualificationReview):
//   CRITICAL services require an approved license (experiential NEVER
//   bypasses); HIGH needs strong evidence; MEDIUM needs basic evidence.
// Every sensitive manual decision is written to verification_events
// (metadata.serviceId) — full audit trail.

const ALLOWED_ACTIONS: QualificationStatus[] = ["approved", "rejected", "suspended", "review_required"];

/**
 * Maps qualification statuses into the `verification_status` enum used by
 * verification_events (review_required has no native counterpart).
 */
function toVerificationStatus(s: QualificationStatus | string): string {
  return s === "review_required" ? "under_review" : s;
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  // users (actor audit read) and the qualification/verification tables run
  // inside the caller's verified staff identity scope (0102 boundary).
  return withStaffAccess(req, "admin.specialists.verify", async (staff) => {
  const { id } = await params;
  if (!isUuid(id)) {
    return NextResponse.json({ error: "NOT_FOUND", message: "تاییدیه یافت نشد" }, { status: 404 });
  }

  try {
    const body = await req.json();
    const action = String(body.action ?? "");
    const note = body.note ? String(body.note).trim().slice(0, 1000) : null;
    const rawPath = String(body.path ?? "");
    const expiresAt = body.expiresAt ? new Date(String(body.expiresAt)) : null;
    if (expiresAt && Number.isNaN(expiresAt.getTime())) {
      return NextResponse.json({ error: "VALIDATION_ERROR", message: "تاریخ انقضا نامعتبر است" }, { status: 400 });
    }

    if (!ALLOWED_ACTIONS.includes(action as QualificationStatus)) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "عملیات باید approve یا reject یا suspend یا review_required باشد" },
        { status: 400 }
      );
    }

    const [qual] = await db
      .select()
      .from(specialistServiceQualifications)
      .where(eq(specialistServiceQualifications.id, id))
      .limit(1);
    if (!qual) {
      return NextResponse.json({ error: "NOT_FOUND", message: "تاییدیه یافت نشد" }, { status: 404 });
    }

    const [profile] = await db
      .select({
        verificationStatus: specialistProfiles.verificationStatus,
        experienceYears: specialistProfiles.experienceYears,
        completedJobs: specialistProfiles.completedJobs,
        trustScore: specialistProfiles.trustScore,
      })
      .from(specialistProfiles)
      .where(eq(specialistProfiles.id, qual.specialistId))
      .limit(1);
    if (!profile) {
      return NextResponse.json({ error: "NOT_FOUND", message: "متخصص یافت نشد" }, { status: 404 });
    }

    const [serviceRow] = await db
      .select({ id: services.id, slug: services.slug, name: services.name })
      .from(services)
      .where(eq(services.id, qual.serviceId))
      .limit(1);
    const risk = (
      await resolveRiskProfiles(db, serviceRow ? [serviceRow] : [])
    ).get(qual.serviceId)?.profile ?? null;
    if (!risk) {
      return NextResponse.json(
        {
          error: "RISK_RULE_MISSING",
          message: "خدمت بدون قاعدهٔ ریسک است — قبل از بررسی، سطح ریسک آن را در پنل خدمات تعیین کنید",
        },
        { status: 409 }
      );
    }

    // ── Approvals are evidence-checked by the shared engine ───────────────
    let targetStatus: QualificationStatus = action as QualificationStatus;
    let targetPath: QualificationPath | null = qual.path;
    let reasonFa: string | null = null;

    if (action === "approved") {
      const path: QualificationPath = rawPath === "experiential" ? "experiential" : "documented";
      targetPath = path;

      const docRows = await db
        .select({
          documentType: verificationDocuments.documentType,
          status: verificationDocuments.status,
          metadata: verificationDocuments.metadata,
          expiresAt: verificationDocuments.expiresAt,
        })
        .from(verificationDocuments)
        .where(eq(verificationDocuments.specialistId, qual.specialistId));
      // Only EFFECTIVELY approved documents may back an approval decision —
      // an expired license/certificate proves nothing today.
      const approvedRows = docRows.filter((d) =>
        isDocumentEffective({ status: d.status, expiresAt: d.expiresAt })
      );
      const approvedTypes = approvedRows.map((d) => d.documentType);
      // License scope metadata (slugs/category slugs the license covers).
      // Unscoped legacy licenses are treated as covering the reviewed service.
      const licenseScopes = approvedRows
        .filter((d) => d.documentType === "license")
        .flatMap((d) => {
          const scope = (d.metadata as Record<string, unknown> | null)?.scope;
          return Array.isArray(scope) ? scope.filter((x): x is string => typeof x === "string") : [];
        });

      const evidence = buildEvidenceSnapshot({
        trustScore: Number(profile.trustScore ?? 0),
        approvedDocTypes: approvedTypes,
        // Admin can supply experiential counters in the request (server
        // validated): work history, portfolio, references, disputes.
        workHistoryYears: Number(body.evidence?.workHistoryYears ?? profile.experienceYears ?? 0),
        completedOrders: Number(body.evidence?.completedOrders ?? profile.completedJobs ?? 0),
        portfolioCount: Number(body.evidence?.portfolioCount ?? 0),
        referencesCount: Number(body.evidence?.referencesCount ?? 0),
        disputeCount: Number(body.evidence?.disputeCount ?? 0),
        cancelledBySpecialist: Number(body.evidence?.cancelledBySpecialist ?? 0),
        completionRate: body.evidence?.completionRate != null ? Number(body.evidence.completionRate) : undefined,
        testScore: body.evidence?.testScore != null ? Number(body.evidence.testScore) : undefined,
      });

      if (!risk) {
        return NextResponse.json(
          { error: "REVIEW_ERROR", message: "سرویس موردنظر در طبقه‌بندی ریسک یافت نشد" },
          { status: 422 }
        );
      }

      const verdict = evaluateQualificationReview({
        identityApproved: isIdentityApproved(profile.verificationStatus),
        risk,
        path,
        evidence,
        licenseScopes,
        serviceCategorySlug: risk.categorySlug,
      });

      if (!verdict.pass) {
        return NextResponse.json(
          {
            error: "EVIDENCE_INSUFFICIENT",
            message: verdict.reasonFa,
            missing: verdict.missing,
          },
          { status: 409 }
        );
      }
      targetStatus = verdict.status;
      targetPath = verdict.path;
      reasonFa = verdict.reasonFa;
    } else if (action === "rejected" || action === "suspended") {
      reasonFa = "توسط تیم کاریکسو بررسی و " + (action === "rejected" ? "رد شد" : "معلق شد");
    } else {
      reasonFa = "نیازمند مدارک و شواهد بیشتر — در انتظار بازبینی";
    }

    const now = new Date();
    const patch: Record<string, unknown> = {
      status: targetStatus,
      path: targetPath,
      reviewNote: note ?? reasonFa,
      reviewedBy: staff.ctx.user.id,
      reviewedAt: now,
      updatedAt: now,
    };
    if (action === "approved") {
      patch.expiresAt = expiresAt ?? null;
      if (reasonFa) patch.evidenceSummary = { ...(qual.evidenceSummary ?? {}), reviewReasonFa: reasonFa };
    }

    await db
      .update(specialistServiceQualifications)
      .set(patch)
      .where(eq(specialistServiceQualifications.id, id));

    // ── Audit trail (verification_events + activity log) ──────────────────
    const [actor] = await db
      .select({ id: users.id, role: users.role })
      .from(users)
      .where(eq(users.id, staff.ctx.user.id))
      .limit(1);
    const fromStatus = qual.status as string;
    await db.insert(verificationEvents).values({
      specialistId: qual.specialistId,
      actorId: actor?.id ?? staff.ctx.user.id,
      actorRole: actor?.role ?? "admin",
      fromStatus: toVerificationStatus(fromStatus) as any,
      toStatus: toVerificationStatus(targetStatus) as any,
      reason: note ?? reasonFa,
      metadata: {
        scope: "service_qualification",
        serviceId: qual.serviceId,
        path: targetPath,
        action,
        reviewedAt: now.toISOString(),
      },
    });

    await logActivity({
      userId: staff.ctx.user.id,
      action: `qualification_${action}`,
      entityType: "specialist_service_qualification",
      entityId: id,
      metadata: { specialistId: qual.specialistId, serviceId: qual.serviceId, path: targetPath, note },
    });

    return NextResponse.json({
      success: true,
      message: action === "approved" ? "تاییدیه صادر شد" : "وضعیت تاییدیه به‌روزرسانی شد",
      data: { id, status: targetStatus, path: targetPath, serviceId: qual.serviceId },
    });
  } catch (err) {
    console.error("qualification review error", err);
    return NextResponse.json({ error: "REVIEW_ERROR", message: "خطا در بررسی تاییدیه" }, { status: 500 });
  }
  });
}
