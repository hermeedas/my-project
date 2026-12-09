// ─── KARIXO RUNTIME DE-SEED SUITE ───────────────────────────────────────────
// Locks in the transition from "seeded taxonomy decides at runtime" to
// "the database decides at runtime", so it cannot silently regress:
//
//   1. THE PURE RESOLVER NEVER READS THE SEED (§ directives of the DB
//      transition) — `resolveCapabilities.ts` imports nothing from the static
//      risk classifier or the static workflow derivation. A context with no
//      DB-resolved risk map (or a missing entry) FAILS CLOSED — it never
//      reaches the taxonomy and never throws.
//   2. THE PRODUCTION CONTEXT BUILDER GAP-FILLS WORKFLOW CATEGORIES FROM DB
//      ROWS — a claim with no `service_booking_configs` row derives its
//      workflow category from the service row + category tree in the database,
//      not from the seeded taxonomy — so admin-created services scope their
//      capabilities the same way seeded ones do.
//   3. THE BOOKING RESOLVER IS SEED-FREE — `service-booking-db.ts` derives the
//      workflow category from the DB row (name + category tree), so an admin
//      edit to a service reclassifies it without a redeploy.
//   4. SEO trust signals carry DB-resolved risk — the page data resolves risk
//      through `resolveRiskProfiles` (override → seeded → fail closed) and the
//      copy reads it from the caller, never from a module-load-time lookup.
//   5. DOCUMENT EVIDENCE IS GATED — the assurance DOCUMENT credential requires
//      an approved, unexpired document (the same gate the reviewer applies).
//
// Static source-drift checks run everywhere; DB-backed checks skip cleanly
// when DATABASE_URL is absent (same contract as the other suites).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { and, eq, isNotNull } from "drizzle-orm";
import { db, pool } from "@/db";
import {
  categories,
  services,
  serviceRiskOverrides,
  specialistProfiles,
  specialistServices,
  users,
} from "@/db/schema";
import {
  resolveCapability,
  type CapabilityContext,
} from "@/core/specialist/capabilities/resolveCapabilities";
import { buildCapabilityContext } from "@/core/specialist/capabilities/context";
import { resolveServiceBookingProfile } from "@/db/service-booking-db";
import { classifyServiceWorkflow } from "@/db/service-workflow";
import { IDENTITY_REQUIRED_DOCUMENT_TYPES } from "@/core/trust/identityStatus";
import { ALL_SPECIALTIES, serviceIdFromSlug } from "@/db/taxonomy";
import type { FlatSpecialty } from "@/db/taxonomy";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, extra?: unknown) {
  if (ok) {
    passed++;
    console.log(`✅ ${name}`);
  } else {
    failed++;
    console.log(`❌ ${name}`, extra ?? "");
  }
}

function readCode(relPath: string): string {
  return readFileSync(join(process.cwd(), relPath), "utf8");
}

function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((line) => !/^\s*\/\//.test(line))
    .map((line) => line.replace(/(^|[^:"'`])\/\/.*$/, "$1"))
    .join("\n");
}

const HAS_DB = Boolean(process.env.DATABASE_URL);
const LOW_SERVICE = ALL_SPECIALTIES.find((s) => s.slug === "home-cleaning") ?? ALL_SPECIALTIES[0]!;
const LOW_ID = serviceIdFromSlug(LOW_SERVICE.slug);

console.log("\n═ 77. RUNTIME DE-SEED ═\n");

// ─── 1. Static source drift ──────────────────────────────────────────────────
{
  const resolver = stripComments(readCode("src/core/specialist/capabilities/resolveCapabilities.ts"));
  check("1a. the pure resolver imports no static risk classifier",
    !/from\s+["']@\/db\/service-risk["']/.test(resolver) || !/getServiceRiskProfile/.test(resolver));
  check("1b. the pure resolver never calls deriveWorkflowProfile (no static workflow fallback)",
    !/deriveWorkflowProfile/.test(resolver));
  check("1c. the pure resolver never reads the seeded requirements fallback",
    !/\bgetServiceRequirements\(/.test(resolver));
  check("1d. risk from the context map fails closed when absent (?? null)",
    /ctx\.riskByServiceId\?\.\[id\]\s*\?\?\s*null/.test(resolver));

  const bookingResolver = stripComments(readCode("src/db/service-booking-db.ts"));
  check("1e. the booking resolver no longer consults WORKFLOW_BY_SLUG (DB row is classified directly)",
    !/WORKFLOW_BY_SLUG/.test(bookingResolver));
  check("1f. the booking resolver derives the workflow category from the DB row",
    /classifyServiceWorkflow\(/.test(bookingResolver));

  const context = stripComments(readCode("src/core/specialist/capabilities/context.ts"));
  check("1g. the context builder gap-fills missing workflow categories from DB rows",
    /classifyServiceWorkflow\(/.test(context) && /serviceCategoriesByService\[svc\.id\]/.test(context));
  check("1h. the gap-fill never overwrites a persisted config (svc.id in map check)",
    /svc\.id in serviceCategoriesByService/.test(context));

  const seoCopy = stripComments(readCode("src/services/seo/seoCopy.ts"));
  check("1i. SEO trust signals take DB-resolved risk as a parameter (no module-load lookup)",
    !/getServiceRiskProfile/.test(seoCopy) && /serviceTrustSignals\(\s*s: (?:Catalog)?FlatSpecialty,\s*risk:/.test(seoCopy));
  const seoData = stripComments(readCode("src/services/seo/serviceSeo.ts"));
  check("1j. the SEO page data resolves risk through resolveRiskProfiles",
    /resolveRiskProfiles/.test(seoData) && /fetchServiceRisk/.test(seoData));
  const seoPage = stripComments(readCode("src/components/seo/ServiceSeoPage.tsx"));
  check("1k. the trust-signal call sites pass the DB-resolved risk",
    !/serviceTrustSignals\(specialty\)/.test(seoPage) &&
    (seoPage.match(/serviceTrustSignals\(specialty, data\.risk\)/g) ?? []).length === 3);

  const specialist = stripComments(readCode("src/app/api/_lib/specialist.ts"));
  check("1l. the specialist gate resolves requirements from the DB-resolved profile only",
    !/getServiceRequirements\(/.test(specialist) && /getServiceRequirementsWithRisk/.test(specialist));

  const qualification = stripComments(readCode("src/core/trust/qualification.ts"));
  check("1m. qualification.ts no longer exposes the seeded getRiskProfileForService lookup",
    !/getRiskProfileForService/.test(qualification));

  const assurance = readCode("src/services/identity/assurance.ts");
  check("1n. the DOCUMENT credential requires an approved, unexpired document",
    /d\.status='approved' AND \(d\.expires_at IS NULL OR d\.expires_at>now\(\)\)/.test(assurance));
}

// ─── 2. Pure resolver: fail closed without a DB-resolved risk map ───────────
{
  const ALL_DOCS = Object.fromEntries(
    [...IDENTITY_REQUIRED_DOCUMENT_TYPES, "certificate"].map((t) => [t, "approved"])
  );
  const base: Omit<CapabilityContext, "riskByServiceId"> = {
    role: "specialist",
    accountBlocked: false,
    identityApproved: true,
    permissionLevel: "trusted",
    trustScore: 90,
    profileCompletion: 100,
    noShowCount: 0,
    documentsByType: { ...ALL_DOCS },
    history: { workHistoryYears: 5, referencesCount: 3, completedOrders: 20 },
    profileFields: {
      avatar: true, bio: true, skills: true, portfolio: true, pricing: true, workHours: true,
    },
    claimedServiceIds: [LOW_ID],
    qualificationsByService: { [LOW_ID]: { status: "approved", path: "auto" } },
    serviceCategoriesByService: { [LOW_ID]: "appointment" },
    approvedBankCards: 1,
    bookingDisabledBySystem: false,
    flags: {},
  };

  // No risk map at all (hand-built fixture omitting it) — must fail closed.
  const noMap = resolveCapability("offers", base as CapabilityContext);
  check("2a. without a DB-resolved risk map, a claimed service confers NO eligibility",
    noMap.status === "locked" && noMap.code === "QUALIFICATION_REQUIRED",
    { status: noMap.status, code: noMap.code });

  // Risk map present but the service fails to resolve (null) — fail closed.
  const nullEntry = resolveCapability("offers", { ...base, riskByServiceId: { [LOW_ID]: null } });
  check("2b. a service the DB could not classify confers NO eligibility",
    nullEntry.status === "locked" && nullEntry.code === "QUALIFICATION_REQUIRED",
    { status: nullEntry.status, code: nullEntry.code });

  // Risk map with a legitimate LOW-risk entry — eligibility flows normally.
  // (LOW risk + identity + approved auto-path qualification ⇒ allowed.)
  const low = LOW_SERVICE;
  const eligible = resolveCapability("offers", {
    ...base,
    riskByServiceId: {
      [LOW_ID]: {
        slug: low.slug,
        name: low.name,
        categorySlug: low.categorySlug,
        subcategorySlug: low.subcategorySlug,
        risk: "LOW",
        requiresLicense: false,
        allowExperiential: true,
        evidenceHints: [],
        reasonFa: "تست",
      },
    },
  });
  check("2c. a LOW-risk DB-resolved entry enables the service-scoped capability",
    eligible.status === "enabled" && eligible.code === "OK",
    { status: eligible.status, code: eligible.code });

  // Workflow applicability must NOT fall back to the static taxonomy: an
  // appointment-scoped claim with no project in the map hides the workflow
  // capability even though the taxonomy would classify it statically.
  const workflow = resolveCapability("service_workflow", {
    ...base,
    riskByServiceId: { [LOW_ID]: null },
    serviceCategoriesByService: {}, // no persisted category → fail closed
  });
  check("2d. no persisted workflow category hides the workflow capability (never guessed)",
    workflow.status === "hidden" && workflow.code === "NOT_APPLICABLE",
    { status: workflow.status, code: workflow.code });
}

// ─── 3. DB-backed: an admin-created service is fully DB-authoritative ───────
async function dbChecks() {
  if (!HAS_DB) {
    console.log("\n⏭️  Skipping DB-backed checks (DATABASE_URL not set)");
    return;
  }
  const stamp = Date.now();
  const syntheticSlug = `deseed-suite-${stamp}`;
  const syntheticId = `svc_deseed_suite_${stamp}`;
  const syntheticUser = `usr_deseed_${stamp}`;
  const syntheticProfile = `spc_deseed_${stamp}`;

  const [sub] = await db
    .select({ id: categories.id, slug: categories.slug, parentId: categories.parentId })
    .from(categories)
    .where(isNotNull(categories.parentId))
    .limit(1);
  if (!sub) {
    console.log("⏭️  No subcategory rows in this database — skipping 3a-3c");
    return;
  }
  const [top] = sub.parentId
    ? await db.select({ slug: categories.slug }).from(categories)
        .where(eq(categories.id, sub.parentId)).limit(1)
    : [undefined];

  try {
    await db.insert(services).values({
      id: syntheticId,
      categoryId: sub.id,
      name: `خدمت تست دی‌سید ${stamp}`,
      slug: syntheticSlug,
      description: "deseed-suite synthetic service (deleted in the same run)",
      isActive: true,
    });
    // Admin override: an admin-created service carries ONLY this signal.
    await db.insert(serviceRiskOverrides).values({
      serviceId: syntheticId,
      riskLevel: "HIGH",
      requiresLicense: false,
      reasonFa: "آزمایش مسیر دی‌سید",
    });

    const resolved = await resolveServiceBookingProfile(db, syntheticId);
    check("3a. an admin-created service resolves its booking profile from the DB override",
      resolved !== null &&
        resolved.risk === "HIGH" &&
        resolved.riskSource === "override" &&
        resolved.depositRequired === true,
      resolved ? { risk: resolved.risk, source: resolved.riskSource, deposit: resolved.depositRequired } : null);

    check("3b. the admin-created service is selectable and never defaults to direct_booking",
      resolved !== null &&
        resolved.selectable &&
        resolved.profile.defaultBookingMode === "approval_required" &&
        resolved.profile.allowedBookingModes.includes("direct_booking") === false,
      resolved ? { mode: resolved.profile.defaultBookingMode } : null);

    // The workflow category must come from the DB row, not the static seed
    // (the synthetic slug exists nowhere in the taxonomy).
    const expectedCategory = classifyServiceWorkflow({
      slug: syntheticSlug,
      name: `خدمت تست دی‌سید ${stamp}`,
      categorySlug: top?.slug ?? "",
      subcategorySlug: sub.slug,
    } as unknown as FlatSpecialty);
    check("3c. the workflow category derives from the DB row (taxonomy has no such slug)",
      resolved !== null && resolved.profile.defaultServiceCategory === expectedCategory,
      resolved ? { got: resolved.profile.defaultServiceCategory, expected: expectedCategory } : null);

    // Gap-fill in the capability context: claim the synthetic service WITHOUT
    // a service_booking_configs row — the context must still scope it.
    await db.insert(users).values({
      id: syntheticUser,
      phone: `0930${String(stamp).slice(-7)}`,
      role: "specialist",
      isActive: true,
      isVerified: true,
    });
    await db.insert(specialistProfiles).values({
      id: syntheticProfile,
      userId: syntheticUser,
      verificationStatus: "approved",
    });
    await db.insert(specialistServices).values({
      specialistId: syntheticProfile,
      serviceId: syntheticId,
      isActive: true,
    });

    const ctx = await buildCapabilityContext(db, syntheticProfile, "specialist");
    check("3d. the context gap-fills a category for a claim with NO booking-config row (DB-derived)",
      ctx !== null &&
        syntheticId in ctx.serviceCategoriesByService &&
        Boolean(ctx.serviceCategoriesByService[syntheticId]),
      ctx ? { filled: ctx.serviceCategoriesByService[syntheticId] } : null);
    check("3e. the gap-fill matches the DB-row classification (not the seed, not a default)",
      ctx !== null &&
        ctx.serviceCategoriesByService[syntheticId] === expectedCategory,
      ctx ? { got: ctx.serviceCategoriesByService[syntheticId], expected: expectedCategory } : null);
    check("3f. the DB-resolved risk reaches the capability risk map (override wins)",
      ctx !== null && ctx.riskByServiceId?.[syntheticId]?.risk === "HIGH",
      ctx ? { risk: ctx.riskByServiceId?.[syntheticId]?.risk } : null);
  } finally {
    // Cleanup — the seeded loopback database is shared with other suites.
    await db.delete(specialistServices).where(eq(specialistServices.serviceId, syntheticId));
    await db.delete(serviceRiskOverrides).where(eq(serviceRiskOverrides.serviceId, syntheticId));
    await db.delete(specialistProfiles).where(eq(specialistProfiles.id, syntheticProfile));
    await db.delete(users).where(eq(users.id, syntheticUser));
    await db.delete(services).where(eq(services.id, syntheticId));
  }
}

void (async () => {
  await dbChecks();
  console.log(`\nDe-seed runtime suite: ${passed} passed, ${failed} failed`);
  await pool.end();
  process.exit(failed === 0 ? 0 : 1);
})();
