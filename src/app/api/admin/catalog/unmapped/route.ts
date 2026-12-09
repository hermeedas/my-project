import { NextRequest, NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { specialistSkillsUnmapped, specialistProfiles, users } from "@/db/schema";
import { requireStaffAccess } from "../../../_lib/authorization";

// ─── ADMIN: UNMAPPED LEGACY SKILLS (review queue) ──────────────────────────
// GET /api/admin/catalog/unmapped?status=unmapped|mapped|discarded
//
// Legacy free-text skills that the deterministic migration could not map to a
// canonical service. Nothing here is auto-resolved — an admin maps or
// discards each entry explicitly.

export async function GET(req: NextRequest) {
  const staff = await requireStaffAccess(req, "admin.services.manage");
  if (!staff.ok) return staff.res;

  const status = new URL(req.url).searchParams.get("status") ?? "unmapped";
  if (!["unmapped", "mapped", "discarded", "all"].includes(status)) {
    return NextResponse.json({ error: "VALIDATION_ERROR", message: "وضعیت نامعتبر است" }, { status: 400 });
  }

  const rows = await db
    .select({
      id: specialistSkillsUnmapped.id,
      specialistId: specialistSkillsUnmapped.specialistId,
      rawSkill: specialistSkillsUnmapped.rawSkill,
      status: specialistSkillsUnmapped.status,
      mappedServiceId: specialistSkillsUnmapped.mappedServiceId,
      reviewNote: specialistSkillsUnmapped.reviewNote,
      createdAt: specialistSkillsUnmapped.createdAt,
      specialistName: users.firstName,
      specialistLastName: users.lastName,
    })
    .from(specialistSkillsUnmapped)
    .innerJoin(specialistProfiles, eq(specialistSkillsUnmapped.specialistId, specialistProfiles.id))
    .innerJoin(users, eq(specialistProfiles.userId, users.id))
    .where(status === "all" ? undefined : eq(specialistSkillsUnmapped.status, status))
    .orderBy(desc(specialistSkillsUnmapped.createdAt))
    .limit(300);

  return NextResponse.json({
    success: true,
    data: {
      items: rows.map((r) => ({
        ...r,
        specialistName: [r.specialistName, r.specialistLastName].filter(Boolean).join(" ") || "متخصص",
        createdAt: r.createdAt?.toISOString?.() ?? String(r.createdAt),
      })),
    },
  });
}
