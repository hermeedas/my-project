import { NextRequest, NextResponse } from "next/server";
import { count, eq } from "drizzle-orm";
import { db } from "@/db";
import { specialistServices, specialistSkillsUnmapped } from "@/db/schema";
import { requireStaffAccess } from "../../_lib/authorization";
import { fetchCatalogTree } from "@/db/catalog";

// ─── ADMIN CATALOG (full view) ──────────────────────────────────────────────
// GET /api/admin/catalog — everything, active or not, with per-service claim
// counts and the unmapped-skills bucket size. Guarded by admin.services.manage
// (RBAC in the backend, never only the UI).

export async function GET(req: NextRequest) {
  const staff = await requireStaffAccess(req, "admin.services.manage");
  if (!staff.ok) return staff.res;

  const tree = await fetchCatalogTree(db, { activeOnly: false });

  const usage = await db
    .select({ serviceId: specialistServices.serviceId, value: count() })
    .from(specialistServices)
    .groupBy(specialistServices.serviceId);
  const usageMap = new Map(usage.map((u) => [u.serviceId, Number(u.value)]));

  const [unmappedRow] = await db
    .select({ value: count() })
    .from(specialistSkillsUnmapped)
    .where(eq(specialistSkillsUnmapped.status, "unmapped"));

  const categories = tree.categories.map((category) => ({
    ...category,
    subcategories: category.subcategories.map((sub) => ({
      ...sub,
      specialties: sub.specialties.map((specialty) => ({
        ...specialty,
        claims: usageMap.get(specialty.id) ?? 0,
      })),
    })),
  }));

  // Totals for the header strip.
  const flat = categories.flatMap((c) => c.subcategories.flatMap((s) => s.specialties));
  const totals = {
    categories: categories.length,
    specialties: flat.length,
    activeSpecialties: flat.filter((s) => s.isActive).length,
    licensedSpecialties: flat.filter((s) => s.requiresLicense).length,
    unclassifiedSpecialties: flat.filter((s) => s.risk === null).length,
    unmappedSkills: Number(unmappedRow?.value ?? 0),
  };

  return NextResponse.json({ success: true, data: { categories, totals } });
}
