import { NextRequest, NextResponse } from "next/server";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { specialistServiceQualifications, services, specialistProfiles } from "@/db/schema";
import { requireStaffAccess } from "../../../../_lib/authorization";
import { isIdentityApproved, qualificationPathLabelFa, qualificationStatusLabelFa } from "@/core/trust/qualification";
import { riskLabelFa } from "@/db/service-risk";
import { resolveRiskProfiles } from "@/db/catalog";

// ─── ADMIN: PER-SPECIALIST SERVICE QUALIFICATIONS ──────────────────────────
// GET /api/admin/specialists/[id]/qualifications
// Staff-only. Returns every claimed service with its qualification status,
// evidence path, evidence summary, review note, expiry and risk — the
// "what is missing / why" view required for meaningful per-service review.
// Evidence summary is admin-safe (counts/references only — never document
// URLs or PII).

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const staff = await requireStaffAccess(_req, "admin.specialists.view");
  if (!staff.ok) return staff.res;

  const { id } = await params;

  const [profile] = await db
    .select({ verificationStatus: specialistProfiles.verificationStatus })
    .from(specialistProfiles)
    .where(eq(specialistProfiles.id, id))
    .limit(1);
  if (!profile) {
    return NextResponse.json({ error: "NOT_FOUND", message: "متخصص یافت نشد" }, { status: 404 });
  }

  const rows = await db
    .select({
      id: specialistServiceQualifications.id,
      serviceId: services.id,
      serviceSlug: services.slug,
      serviceName: services.name,
      categoryId: services.categoryId,
      status: specialistServiceQualifications.status,
      path: specialistServiceQualifications.path,
      evidenceSummary: specialistServiceQualifications.evidenceSummary,
      reviewNote: specialistServiceQualifications.reviewNote,
      reviewedBy: specialistServiceQualifications.reviewedBy,
      reviewedAt: specialistServiceQualifications.reviewedAt,
      expiresAt: specialistServiceQualifications.expiresAt,
      createdAt: specialistServiceQualifications.createdAt,
      updatedAt: specialistServiceQualifications.updatedAt,
    })
    .from(specialistServiceQualifications)
    .innerJoin(services, eq(specialistServiceQualifications.serviceId, services.id))
    .where(eq(specialistServiceQualifications.specialistId, id))
    .orderBy(services.name);

  const identityApproved = isIdentityApproved(profile.verificationStatus);

  // DB-authoritative risk per service (override → seeded rule → fail-closed);
  // an admin-created specialty always carries its override here.
  const riskMap = await resolveRiskProfiles(
    db,
    rows.map((r) => ({ id: r.serviceId, slug: r.serviceSlug, name: r.serviceName }))
  );

  return NextResponse.json({
    success: true,
    data: {
      specialistId: id,
      identityVerified: identityApproved,
      identityStatus: profile.verificationStatus,
      qualifications: rows.map((r) => {
        const resolved = riskMap.get(r.serviceId);
        const risk = resolved?.profile ?? null;
        return {
          id: r.id,
          serviceId: r.serviceId,
          serviceSlug: r.serviceSlug,
          serviceName: r.serviceName,
          categoryId: r.categoryId,
          risk: risk?.risk ?? null,
          riskLabelFa: risk ? riskLabelFa(risk.risk) : null,
          requiresLicense: risk?.requiresLicense ?? false,
          allowExperiential: risk?.allowExperiential ?? false,
          evidenceHints: risk?.evidenceHints ?? [],
          status: r.status,
          statusLabelFa: qualificationStatusLabelFa(r.status),
          path: r.path,
          pathLabelFa: r.path ? qualificationPathLabelFa(r.path) : null,
          evidenceSummary: r.evidenceSummary ?? {},
          reviewNote: r.reviewNote,
          reviewedBy: r.reviewedBy,
          reviewedAt: r.reviewedAt?.toISOString() ?? null,
          expiresAt: r.expiresAt?.toISOString() ?? null,
          createdAt: r.createdAt.toISOString(),
          updatedAt: r.updatedAt.toISOString(),
        };
      }),
    },
  });
}
