import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  services,
  specialistServices,
  specialistSkillsUnmapped,
  specialistProfiles,
} from "@/db/schema";
import { requireStaffAccess } from "../../../../_lib/authorization";
import { logActivity } from "../../../../_lib/activity";
import { ensureQualificationRows } from "@/core/trust/qualification-db";
import { isIdentityApproved } from "@/core/trust/qualification";

// ─── ADMIN: RESOLVE ONE UNMAPPED LEGACY SKILL ─────────────────────────────
// PATCH /api/admin/catalog/unmapped/[id]
//   { action: "map", serviceId, note? }  → claim that service for the
//                                          specialist (activates the
//                                          specialist_services row, ensures a
//                                          qualification row, marks mapped)
//   { action: "discard", note? }         → no claim made; entry preserved as
//                                          discarded (history kept forever)

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const staff = await requireStaffAccess(req, "admin.services.manage");
  if (!staff.ok) return staff.res;

  const { id } = await params;
  const [entry] = await db
    .select()
    .from(specialistSkillsUnmapped)
    .where(eq(specialistSkillsUnmapped.id, id))
    .limit(1);
  if (!entry) {
    return NextResponse.json({ error: "NOT_FOUND", message: "مورد یافت نشد" }, { status: 404 });
  }

  try {
    const body = await req.json();
    const action = String(body.action ?? "");
    const note = body.note ? String(body.note).trim().slice(0, 500) : null;

    if (action === "discard") {
      await db
        .update(specialistSkillsUnmapped)
        .set({
          status: "discarded",
          reviewNote: note,
          reviewedBy: staff.ctx.user.id,
          reviewedAt: new Date(),
        })
        .where(eq(specialistSkillsUnmapped.id, id));
      await logActivity({
        userId: staff.ctx.user.id,
        action: "unmapped_skill_discarded",
        entityType: "specialist_skills_unmapped",
        entityId: id,
        metadata: { rawSkill: entry.rawSkill, specialistId: entry.specialistId, note },
      });
      return NextResponse.json({ success: true, message: "مورد رد شد (سابقه حفظ شد)" });
    }

    if (action !== "map") {
      return NextResponse.json({ error: "VALIDATION_ERROR", message: "عملیات باید map یا discard باشد" }, { status: 400 });
    }

    const serviceId = String(body.serviceId ?? "").trim();
    const [service] = await db
      .select({ id: services.id, name: services.name, isActive: services.isActive })
      .from(services)
      .where(eq(services.id, serviceId))
      .limit(1);
    if (!service) {
      return NextResponse.json({ error: "NOT_FOUND", message: "خدمت یافت نشد" }, { status: 404 });
    }

    const [profile] = await db
      .select({ verificationStatus: specialistProfiles.verificationStatus })
      .from(specialistProfiles)
      .where(eq(specialistProfiles.id, entry.specialistId))
      .limit(1);

    await db.transaction(async (tx) => {
      await tx
        .insert(specialistServices)
        .values({ specialistId: entry.specialistId, serviceId: service.id, isActive: true })
        .onConflictDoUpdate({
          target: [specialistServices.specialistId, specialistServices.serviceId],
          set: { isActive: true },
        });
      await tx
        .update(specialistSkillsUnmapped)
        .set({
          status: "mapped",
          mappedServiceId: service.id,
          reviewNote: note,
          reviewedBy: staff.ctx.user.id,
          reviewedAt: new Date(),
        })
        .where(eq(specialistSkillsUnmapped.id, id));
      // Keep the derived display cache (profile.skills) in sync with reality.
      const activeNames = await tx
        .select({ name: services.name })
        .from(specialistServices)
        .innerJoin(services, eq(specialistServices.serviceId, services.id))
        .where(and(eq(specialistServices.specialistId, entry.specialistId), eq(specialistServices.isActive, true)));
      await tx
        .update(specialistProfiles)
        .set({ skills: [...new Set(activeNames.map((r) => r.name))] })
        .where(eq(specialistProfiles.id, entry.specialistId));
    });

    await ensureQualificationRows(db, {
      specialistId: entry.specialistId,
      identityApproved: isIdentityApproved(profile?.verificationStatus),
      serviceIds: [service.id],
    });

    await logActivity({
      userId: staff.ctx.user.id,
      action: "unmapped_skill_mapped",
      entityType: "specialist_skills_unmapped",
      entityId: id,
      metadata: { rawSkill: entry.rawSkill, serviceId: service.id, specialistId: entry.specialistId, note },
    });

    return NextResponse.json({ success: true, message: "به خدمت رسمی متصل شد" });
  } catch {
    return NextResponse.json({ error: "RESOLVE_ERROR", message: "خطا در ثبت تصمیم" }, { status: 500 });
  }
}
