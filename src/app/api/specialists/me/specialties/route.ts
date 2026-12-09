import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import {
  services,
  categories,
  specialistProfiles,
  specialistServices,
  specialistServiceQualifications,
} from "@/db/schema";
import { requireCallerUser } from "../../../_lib/slice";
import { getSpecialistContext } from "../../../_lib/specialist";
import { logActivity } from "../../../_lib/activity";
import { checkSelectableServices, resolveRiskProfiles } from "@/db/catalog";
import { ensureQualificationRows } from "@/core/trust/qualification-db";
import { isIdentityApproved } from "@/core/trust/qualification";
import { riskLabelFa } from "@/db/service-risk";

// ─── SPECIALIST SPECIALTY SELECTION (the ONLY write path for claims) ───────
// GET /api/specialists/me/specialties
//   → the caller's claimed specialties (with breadcrumb + risk label +
//     qualification status) — server-derived, never from the client.
// PUT /api/specialists/me/specialties  { serviceIds: string[] }
//   → REPLACE-SET semantics. Every id must reference a selectable (active
//     service + active subcategory + active category) row — anything else is
//     REJECTED with details; the change is all-or-nothing. Rows are never
//     hard-deleted: deselected claims are switched off (is_active=false), so
//     booking configuration history and past qualification decisions survive.
//     Display cache (`profile.skills` = names of active claims) is re-derived
//     in the same transaction. Identity level is NOT touched here — claiming a
//     specialty never implies identity approval.

const MAX_SELECTION = 40;

export async function GET(req: NextRequest) {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;
  const ctx = await getSpecialistContext(auth.callerUser);
  if (!ctx) {
    return NextResponse.json({ error: "NOT_FOUND", message: "پروفایل متخصص برای این حساب یافت نشد" }, { status: 404 });
  }

  const rows = await db
    .select({
      serviceId: services.id,
      serviceSlug: services.slug,
      serviceName: services.name,
      subcategoryId: categories.id,
      subcategoryName: categories.name,
      parentId: categories.parentId,
      isActiveClaim: specialistServices.isActive,
      serviceActive: services.isActive,
      claimCreatedAt: specialistServices.createdAt,
    })
    .from(specialistServices)
    .innerJoin(services, eq(specialistServices.serviceId, services.id))
    .innerJoin(categories, eq(services.categoryId, categories.id))
    .where(eq(specialistServices.specialistId, ctx.profile.id))
    .orderBy(desc(specialistServices.createdAt));

  // Resolve top-level category names for breadcrumbs.
  const parentIds = [...new Set(rows.map((r) => r.parentId).filter((p): p is string => Boolean(p)))];
  const parents = parentIds.length
    ? await db.select({ id: categories.id, name: categories.name }).from(categories).where(inArray(categories.id, parentIds))
    : [];
  const parentName = new Map(parents.map((p) => [p.id, p.name]));

  const quals = await db
    .select({
      serviceId: specialistServiceQualifications.serviceId,
      status: specialistServiceQualifications.status,
      expiresAt: specialistServiceQualifications.expiresAt,
    })
    .from(specialistServiceQualifications)
    .where(eq(specialistServiceQualifications.specialistId, ctx.profile.id));
  const qualByService = new Map(quals.map((q) => [q.serviceId, q]));

  const riskMap = await resolveRiskProfiles(
    db,
    rows.map((r) => ({ id: r.serviceId, slug: r.serviceSlug, name: r.serviceName }))
  );

  return NextResponse.json({
    success: true,
    data: {
      selected: rows.map((r) => {
        const risk = riskMap.get(r.serviceId)?.profile ?? null;
        const qual = qualByService.get(r.serviceId) ?? null;
        return {
          serviceId: r.serviceId,
          serviceSlug: r.serviceSlug,
          serviceName: r.serviceName,
          subcategoryId: r.subcategoryId,
          subcategoryName: r.subcategoryName,
          categoryId: r.parentId,
          categoryName: r.parentId ? parentName.get(r.parentId) ?? null : null,
          claimActive: r.isActiveClaim,
          serviceActive: r.serviceActive,
          risk: risk?.risk ?? null,
          riskLabelFa: risk ? riskLabelFa(risk.risk) : null,
          requiresLicense: risk?.requiresLicense ?? false,
          qualificationStatus: qual?.status ?? "missing",
          qualificationExpiresAt: qual?.expiresAt ? new Date(qual.expiresAt).toISOString() : null,
        };
      }),
    },
  });
}

export async function PUT(req: NextRequest) {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;
  if (auth.callerUser.user.role !== "specialist") {
    return NextResponse.json({ error: "FORBIDDEN", message: "این مسیر مخصوص متخصصین است" }, { status: 403 });
  }
  const ctx = await getSpecialistContext(auth.callerUser);
  if (!ctx) {
    return NextResponse.json({ error: "NOT_FOUND", message: "پروفایل متخصص برای این حساب یافت نشد" }, { status: 404 });
  }

  const body = await req.json().catch(() => ({}));
  const rawIds: unknown[] = Array.isArray(body?.serviceIds) ? body.serviceIds : [];
  if (rawIds.length > MAX_SELECTION) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: `حداکثر ${MAX_SELECTION} تخصص قابل انتخاب است` },
      { status: 400 }
    );
  }
  const ids = [...new Set(rawIds.map((v) => String(v ?? "").trim()).filter(Boolean))];

  // ── All-or-nothing validation against the DB catalog ─────────────────
  const { selectable, rejected } = await checkSelectableServices(db, ids);
  if (rejected.length > 0) {
    return NextResponse.json(
      {
        error: "INVALID_SPECIALTY",
        message: "برخی از تخصص‌های انتخابی معتبر یا فعال نیستند",
        rejected,
      },
      { status: 400 }
    );
  }
  const serviceIds = selectable.map((s) => s.id);

  const currentRows = await db
    .select({ serviceId: specialistServices.serviceId, isActive: specialistServices.isActive })
    .from(specialistServices)
    .where(eq(specialistServices.specialistId, ctx.profile.id));
  const currentById = new Map(currentRows.map((r) => [r.serviceId, r.isActive]));

  const toDeactivate = currentRows.filter((r) => r.isActive && !serviceIds.includes(r.serviceId)).map((r) => r.serviceId);
  const toInsert = serviceIds.filter((id) => !currentById.has(id));
  const toReactivate = serviceIds.filter((id) => currentById.get(id) === false);

  await db.transaction(async (tx) => {
    if (toDeactivate.length > 0) {
      await tx
        .update(specialistServices)
        .set({ isActive: false })
        .where(and(inArray(specialistServices.serviceId, toDeactivate), eq(specialistServices.specialistId, ctx.profile.id)));
    }
    if (toInsert.length > 0) {
      await tx.insert(specialistServices).values(
        toInsert.map((serviceId) => ({ specialistId: ctx.profile.id, serviceId, isActive: true }))
      );
    }
    if (toReactivate.length > 0) {
      await tx
        .update(specialistServices)
        .set({ isActive: true })
        .where(and(inArray(specialistServices.serviceId, toReactivate), eq(specialistServices.specialistId, ctx.profile.id)));
    }

    // Re-derive the display cache: profile.skills = names of active claims.
    const activeNames = await tx
      .select({ name: services.name })
      .from(specialistServices)
      .innerJoin(services, eq(specialistServices.serviceId, services.id))
      .where(and(eq(specialistServices.specialistId, ctx.profile.id), eq(specialistServices.isActive, true)));
    await tx
      .update(specialistProfiles)
      .set({ skills: [...new Set(activeNames.map((r) => r.name))], updatedAt: new Date() })
      .where(eq(specialistProfiles.id, ctx.profile.id));
  });

  // Qualification rows for newly (re)activated claims — deterministic engine,
  // existing rows are never overwritten.
  const identityApproved = isIdentityApproved(ctx.profile.verificationStatus);
  const newlyClaimed = [...toInsert, ...toReactivate];
  if (newlyClaimed.length > 0) {
    await ensureQualificationRows(db, {
      specialistId: ctx.profile.id,
      identityApproved,
      serviceIds: newlyClaimed,
    });
  }

  await logActivity({
    userId: auth.callerUser.user.id,
    action: "specialist_specialties_updated",
    entityType: "specialist_profile",
    entityId: ctx.profile.id,
    metadata: {
      selected: serviceIds,
      deactivated: toDeactivate,
      inserted: toInsert,
      reactivated: toReactivate,
    },
  });

  return NextResponse.json({
    success: true,
    message: "تخصص‌های شما به‌روزرسانی شد",
    data: { selectedCount: serviceIds.length },
  });
}
