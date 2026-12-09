// ─── KARIXO DATABASE SEED — REFERENCE DATA ONLY ───────────────────────────
// Seeds canonical reference data (geography, taxonomy, RBAC, system settings,
// feature flags). It never creates users, profiles, requests or any other
// login-capable account — test infrastructure creates its own synthetic rows
// in an isolated environment, and production data comes from migrations.

import { db } from "./index";
import { eq, sql } from "drizzle-orm";
import {
  specialistProfiles,
  provinces,
  cities,
  categories,
  services,
  specialistServices,
  specialistServiceQualifications,
  roles,
  permissions,
  rolePermissions,
} from "./schema";
import { RBAC_DEFAULT_PERMISSIONS, RBAC_DEFAULT_ROLES } from "./rbacSeed";
import { ensureQualificationRows, slugFromServiceId } from "@/core/trust/qualification-db";
import { isIdentityApproved } from "@/core/trust/qualification";
import { getServiceRiskProfile } from "./service-risk";
import { PROVINCES } from "./geography";
import { CATEGORIES } from "./taxonomy";
import { isProductionRuntime, isLocalDevelopmentRuntime } from "@/core/dev/devMode";
import { buildTaxonomySeedRows } from "./taxonomy-seed";

async function main() {
  const isProdRuntime = isProductionRuntime();
  const isDeployedRuntime = Boolean(
    process.env.CONTEXT || process.env.KARIXO_MANAGED_RUNTIME === "true"
  );

  // Refuse before any writes: the seed is a reference-data tool for a local
  // checkout. It must never run against production, deploy previews or any
  // other deployed runtime — production data comes from migrations instead.
  if (isProdRuntime || isDeployedRuntime || !isLocalDevelopmentRuntime()) {
    throw new Error("The seed is only available in a local development checkout");
  }
  console.log("Seeding reference data in a local development mode");

  // 1. Geography (Provinces & Cities) — FIRST so FKs succeed
  const provinceRows = PROVINCES.map((p) => ({ id: p.slug, name: p.name, slug: p.slug }));
  await db.insert(provinces).values(provinceRows).onConflictDoNothing();
  const cityRows = PROVINCES.flatMap((p) =>
    p.counties.flatMap((county) =>
      county.cities.map((city) => ({
        id: city.slug,
        provinceId: p.slug,
        name: city.name,
        slug: city.slug,
      }))
    )
  );
  await db.insert(cities).values(cityRows).onConflictDoNothing();
  console.log(`seeded ${provinceRows.length} provinces, ${cityRows.length} cities`);

  // 2. Categories & Services — full taxonomy mirror (single source of truth).
  // 25 top-level categories + 100 subcategory rows + 18 third-level group rows
  // + 901 service rows (category_id = group slug when grouped, else the
  // subcategory slug; id = svc_<slug>).
  const { categoryRows, serviceRows } = buildTaxonomySeedRows();
  // Upsert (not do-nothing): the DB is a pure mirror of taxonomy.ts — any row
  // whose mapping changed (e.g. legacy services pointing at top-level
  // categories instead of their subcategory) must be corrected on re-seed.
  await db
    .insert(categories)
    .values(categoryRows)
    .onConflictDoUpdate({
      target: categories.id,
      set: {
        name: sql`excluded.name`,
        slug: sql`excluded.slug`,
        icon: sql`excluded.icon`,
        parentId: sql`excluded.parent_id`,
        sortOrder: sql`excluded.sort_order`,
        attributes: sql`excluded.attributes`,
      },
    });
  console.log(`seeded ${categoryRows.length} categories (${CATEGORIES.length} top + hierarchical subs/groups)`);

  await db
    .insert(services)
    .values(serviceRows)
    .onConflictDoUpdate({
      target: services.id,
      set: {
        categoryId: sql`excluded.category_id`,
        name: sql`excluded.name`,
        slug: sql`excluded.slug`,
        sortOrder: sql`excluded.sort_order`,
        attributes: sql`excluded.attributes`,
      },
    });
  console.log(`seeded ${serviceRows.length} services`);

  // 3. Service qualifications (deterministic refinement) — reference data
  // only. The seed never creates specialist identities; any existing claims
  // are refined by the shared engine, never by hand.
  const profileRows = await db
    .select({ id: specialistProfiles.id, verificationStatus: specialistProfiles.verificationStatus })
    .from(specialistProfiles);
  const profileStatusById = new Map(profileRows.map((p) => [p.id, p.verificationStatus]));

  const claimRows = await db
    .select({ specialistId: specialistServices.specialistId, serviceId: specialistServices.serviceId })
    .from(specialistServices);

  for (const claim of claimRows) {
    await ensureQualificationRows(db, {
      specialistId: claim.specialistId,
      identityApproved: isIdentityApproved(profileStatusById.get(claim.specialistId)),
      serviceIds: [claim.serviceId],
    });
  }

  const qualificationRows = await db.select().from(specialistServiceQualifications);
  let autoApproved = 0;
  for (const q of qualificationRows) {
    const risk = getServiceRiskProfile(slugFromServiceId(q.serviceId));
    if (!risk || risk.risk !== "LOW") continue;
    if (!isIdentityApproved(profileStatusById.get(q.specialistId))) continue;
    if (q.status === "review_required" || q.status === "pending") {
      await db
        .update(specialistServiceQualifications)
        .set({ status: "approved", path: "auto", updatedAt: new Date() })
        .where(eq(specialistServiceQualifications.id, q.id));
      autoApproved++;
    }
  }
  console.log(`seeded service qualifications: ${autoApproved} LOW+identity auto-approved, rest review_required/pending`);

  // 4. RBAC — reference data: permissions, roles and role→permission links.
  // No user grants are created here; roles are bound to users by real
  // operational flows.
  const permRows = await db
    .insert(permissions)
    .values(RBAC_DEFAULT_PERMISSIONS)
    .onConflictDoNothing()
    .returning({ id: permissions.id, key: permissions.key });

  const allPerms = permRows.length > 0 ? permRows : await db.select({ id: permissions.id, key: permissions.key }).from(permissions);
  const permMap = new Map(allPerms.map((p) => [p.key, p.id]));

  for (const seedRole of RBAC_DEFAULT_ROLES) {
    const [role] = await db
      .insert(roles)
      .values({
        key: seedRole.key,
        name: seedRole.name,
        description: seedRole.description,
        isSystem: seedRole.isSystem,
      })
      .onConflictDoNothing()
      .returning({ id: roles.id });
    if (role) {
      const links = seedRole.permissionKeys
        .map((k) => permMap.get(k))
        .filter((id): id is string => !!id)
        .map((permissionId) => ({ roleId: role.id, permissionId }));
      if (links.length > 0) {
        await db.insert(rolePermissions).values(links).onConflictDoNothing();
      }
    }
  }
  console.log(`seeded ${RBAC_DEFAULT_ROLES.length} roles and ${permRows.length > 0 ? permRows.length : allPerms.length} permissions`);

  // 6. Feature flags — materialise the registry (H-10) so the admin toggle list
  // and the server-side gate read real rows instead of code defaults. Idempotent:
  // only keys missing from the table are inserted, never overwriting an
  // operator's override.
  {
    const { syncFeatureFlagRegistry } = await import("@/core/config/feature-flags-db");
    const created = await syncFeatureFlagRegistry();
    console.log(`seeded feature flags: ${created} new row(s) from the registry`);
  }

  // 7. Profile-completion scores — computed, never seeded (see step 3a).
  // Runs LAST because the formula reads bio, skills, avatar, portfolio,
  // certificates, pricing, work hours and verification status: every one of
  // those rows must already exist for the number to mean anything. Reuses the
  // same writer the profile PATCH, document review and portfolio write paths
  // use, so a seeded profile and a real profile cannot disagree.
  {
    const { refreshProfileCompletionScore } = await import(
      "@/core/specialist/profileCompletion-db"
    );
    const allProfiles = await db
      .select({ id: specialistProfiles.id, userId: specialistProfiles.userId })
      .from(specialistProfiles);
    let refreshed = 0;
    for (const row of allProfiles) {
      const score = await refreshProfileCompletionScore(db, row.id, { kind: "user", subject: row.userId });
      if (score !== null) refreshed++;
    }
    console.log(
      `recomputed profile_completion_score for ${refreshed}/${allProfiles.length} specialist profile(s)`
    );
  }

  console.log("DB seed complete — secure, idempotent, production-safe");
  process.exit(0);
}

main().catch((err) => {
  console.error("DB seed failed:", err);
  process.exit(1);
});
