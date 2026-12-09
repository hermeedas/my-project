import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { users, specialistProfiles, verificationDocuments, specialistServiceQualifications } from "@/db/schema";
import { requireStaffAccess } from "../../_lib/authorization";
import { effectiveDocumentStatus } from "@/core/trust/documentValidity";

// ─── KARIXO ADMIN SPECIALIST MANAGEMENT (final completion) ──────────────────
// GET /api/admin/specialists?status=…&search=…
// Real specialist registry from PostgreSQL (staff-only). Includes per-
// specialist verification document counts for the review workflow.

export async function GET(req: NextRequest) {
  const staff = await requireStaffAccess(req, "admin.specialists.view");
  if (!staff.ok) return staff.res;

  const url = new URL(req.url);
  const status = url.searchParams.get("status") || "";
  const search = url.searchParams.get("search")?.trim() || "";

  const conditions = [];
  if (status && status !== "all") conditions.push(eq(specialistProfiles.verificationStatus, status as never));
  if (search) {
    conditions.push(
      sql`(${users.firstName} ilike ${`%${search}%`} or ${users.lastName} ilike ${`%${search}%`} or ${users.phone} ilike ${`%${search}%`})`
    );
  }

  const rows = await db
    .select({
      profile: {
        id: specialistProfiles.id,
        bio: specialistProfiles.bio,
        rating: specialistProfiles.rating,
        completedJobs: specialistProfiles.completedJobs,
        verificationStatus: specialistProfiles.verificationStatus,
        isAvailable: specialistProfiles.isAvailable,
        skills: specialistProfiles.skills,
        createdAt: specialistProfiles.createdAt,
      },
      firstName: users.firstName,
      lastName: users.lastName,
      phone: users.phone,
      avatarUrl: users.avatarUrl,
    })
    .from(specialistProfiles)
    .innerJoin(users, eq(specialistProfiles.userId, users.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(specialistProfiles.createdAt))
    .limit(200);

  const profileIds = rows.map((r) => r.profile.id);
  const docRows = profileIds.length
    ? await db
        .select({
          specialistId: verificationDocuments.specialistId,
          documentType: verificationDocuments.documentType,
          status: verificationDocuments.status,
          expiresAt: verificationDocuments.expiresAt,
        })
        .from(verificationDocuments)
        .where(inArray(verificationDocuments.specialistId, profileIds))
    : [];
  const docsByProfile = new Map<string, typeof docRows>();
  for (const d of docRows) {
    const list = docsByProfile.get(d.specialistId) ?? [];
    list.push(d);
    docsByProfile.set(d.specialistId, list);
  }

  // Per-service qualification status counts (service-level, not identity).
  const qualRows = profileIds.length
    ? await db
        .select({
          specialistId: specialistServiceQualifications.specialistId,
          status: specialistServiceQualifications.status,
        })
        .from(specialistServiceQualifications)
        .where(inArray(specialistServiceQualifications.specialistId, profileIds))
    : [];
  const qualsByProfile = new Map<string, { status: string; count: number }[]>();
  for (const q of qualRows) {
    const list = qualsByProfile.get(q.specialistId) ?? [];
    list.push({ status: q.status, count: 1 });
    qualsByProfile.set(q.specialistId, list);
  }
  const qualCount = (profileId: string, status: string) =>
    (qualsByProfile.get(profileId) ?? []).filter((x) => x.status === status).length;

  return NextResponse.json({
    success: true,
    data: rows.map((r) => {
      const docs = docsByProfile.get(r.profile.id) ?? [];
      return {
        id: r.profile.id,
        name: `${r.firstName ?? ""} ${r.lastName ?? ""}`.trim() || "متخصص",
        phone: r.phone,
        avatarUrl: r.avatarUrl,
        bio: r.profile.bio,
        rating: Number(r.profile.rating),
        jobs: r.profile.completedJobs,
        verificationStatus: r.profile.verificationStatus,
        isAvailable: r.profile.isAvailable,
        skills: r.profile.skills,
        // Effective status is what the gates use: approved-but-expired reads
        // as "expired" here too, so the badge never claims a usable document
        // the verification engine would refuse.
        documents: docs.map((d) => ({
          documentType: d.documentType,
          status: effectiveDocumentStatus(d),
          expiresAt: d.expiresAt ? d.expiresAt.toISOString() : null,
        })),
        qualifications: {
          approved: qualCount(r.profile.id, "approved"),
          pending: qualCount(r.profile.id, "pending"),
          reviewRequired: qualCount(r.profile.id, "review_required"),
          rejected: qualCount(r.profile.id, "rejected"),
          suspended: qualCount(r.profile.id, "suspended"),
          total: (qualsByProfile.get(r.profile.id) ?? []).length,
        },
        createdAt: r.profile.createdAt.toISOString(),
      };
    }),
  });
}
