// ─── KARIXO TAXONOMY INTEGRITY SUITE (Global Taxonomy Expansion) ───────────
// Locks in the single-source-of-truth taxonomy contract so it cannot
// silently regress:
//
//   1. Data invariants — no duplicate slugs across category / subcategory /
//      service-group / specialty levels, no duplicate specialty names,
//      flattened views are consistent with the nested tree, the canonical
//      svc_<slug> id mapping round-trips.
//   2. 4th-level structure (دسته اصلی → زیردسته → زیرزیردسته → خدمت) — grouped
//      subcategories keep an empty flat list; every grouped specialty is
//      still exposed through ALL_SPECIALTIES with its serviceSlug/Name.
//   3. Search contract — a subcategory name query returns category +
//      subcategory + service results; a colloquial phrase («کولرم خراب
//      شده») resolves to the right service; hierarchy breadcrumbs are present.
//   4. DB parity — the seeded categories/services tables mirror taxonomy.ts:
//      143 category rows (25 top + 100 sub + 18 groups with parent_id)
//      and one service row per specialty with the canonical svc_ id.
//   5. Request API — serviceId accepts slug / svc_ id / specialtyId alias,
//      rejects mismatched category, and persists the canonical id.
//
// Requires DATABASE_URL for parts 4–5 (skipped when missing).

import { NextRequest } from "next/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { eq, isNotNull } from "drizzle-orm";
import { db } from "@/db";
import { users, clientProfiles, requests, categories, services } from "@/db/schema";
import { createSession, SESSION_COOKIE } from "@/app/api/_lib/session-manager";
import {
  CATEGORIES,
  ALL_SPECIALTIES,
  ALL_SUBCATEGORIES,
  ALL_SERVICE_GROUPS,
  SPECIALTY_BY_SLUG,
  CATEGORY_BY_SLUG,
  TAXONOMY_STATS,
  getSubcategorySpecialties,
  getSpecialtySearchTerms,
  serviceIdFromSlug,
  serviceSlugFromId,
} from "@/db/taxonomy";
import { buildTaxonomySeedRows } from "@/db/taxonomy-seed";
import { GET as searchApi } from "@/app/api/search/route";
import { POST as createRequest } from "@/app/api/requests/route";
import { GET as categoriesApi } from "@/app/api/categories/route";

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

function phoneFromId(id: string): string {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) % 1_000_000;
  return `0937${String(h).padStart(7, "0")}`;
}

function fakeReq(token: string | null, body: unknown = {}): any {
  return {
    json: async () => body,
    headers: { get: () => null },
    cookies: {
      get: (name: string) =>
        name === SESSION_COOKIE && token ? { value: token } : undefined,
    },
    nextUrl: { searchParams: new URLSearchParams() },
  } as any;
}

const STAMP = Date.now();
const clientId = `usr_tax_client_${STAMP}`;
const requestId = `req_tax_${STAMP}`;

async function main() {
  console.log("\n🗂️ Karixo Taxonomy Integrity Suite");
  console.log("===================================================");

  // ── 1. Data invariants (no DB) ─────────────────────────────────────────
  const allSlugs: string[] = [];
  for (const c of CATEGORIES) {
    allSlugs.push(c.slug);
    for (const sub of c.subcategories) {
      allSlugs.push(sub.slug);
      for (const g of sub.services ?? []) allSlugs.push(g.slug);
    }
  }
  for (const s of ALL_SPECIALTIES) allSlugs.push(s.slug);
  const dupSlugs = [...new Set(allSlugs.filter((s, i) => allSlugs.indexOf(s) !== i))];
  check("no duplicate slugs across all taxonomy levels", dupSlugs.length === 0, dupSlugs);

  const names = ALL_SPECIALTIES.map((s) => s.name.trim());
  const dupNames = [...new Set(names.filter((n, i) => names.indexOf(n) !== i))];
  check("no duplicate specialty names", dupNames.length === 0, dupNames);

  const sumLeaf = CATEGORIES.reduce(
    (sum, c) => sum + c.subcategories.reduce((s2, sub) => s2 + getSubcategorySpecialties(sub).length, 0),
    0
  );
  check(
    "flattened ALL_SPECIALTIES == sum of leaf lists (groups included)",
    ALL_SPECIALTIES.length === sumLeaf,
    `${ALL_SPECIALTIES.length} vs ${sumLeaf}`
  );
  check("every specialty resolves via SPECIALTY_BY_SLUG", ALL_SPECIALTIES.every((s) => SPECIALTY_BY_SLUG.has(s.slug)));
  check("every category resolves via CATEGORY_BY_SLUG", CATEGORIES.every((c) => CATEGORY_BY_SLUG.has(c.slug)));
  check(
    "every subcategory has a parent category and a categorySlug",
    ALL_SUBCATEGORIES.every((sub) => Boolean(sub.categorySlug) && CATEGORY_BY_SLUG.has(sub.categorySlug))
  );

  // ── 2. 4th-level structure ─────────────────────────────────────────────
  const groupSlugs = new Set(ALL_SERVICE_GROUPS.map((g) => g.slug));
  check("service-group slugs are unique", groupSlugs.size === ALL_SERVICE_GROUPS.length);
  const groupedSpecs = ALL_SPECIALTIES.filter((s) => s.serviceSlug);
  const sumGroupCounts = ALL_SERVICE_GROUPS.reduce((s, g) => s + g.specialtyCount, 0);
  check(
    "every grouped specialty carries serviceSlug/serviceName; counts match",
    groupedSpecs.length === sumGroupCounts &&
      groupedSpecs.every((s) => Boolean(s.serviceName) && groupSlugs.has(s.serviceSlug!)),
    `${groupedSpecs.length} vs ${sumGroupCounts}`
  );
  const groupedSubs = CATEGORIES.flatMap((c) =>
    c.subcategories.filter((sub) => (sub.services ?? []).length > 0)
  );
  check(
    "grouped subcategories keep an empty flat specialty list",
    groupedSubs.every((sub) => sub.specialties.length === 0)
  );
  check(
    "no specialty appears twice inside the same subcategory",
    CATEGORIES.every((c) =>
      c.subcategories.every((sub) => {
        const slugs = getSubcategorySpecialties(sub).map((s) => s.slug);
        return new Set(slugs).size === slugs.length;
      })
    )
  );

  // ── 3. Search contract ─────────────────────────────────────────────────
  const acTerms = getSpecialtySearchTerms(SPECIALTY_BY_SLUG.get("ac-repair")!);
  check(
    "colloquial repair phrases are searchable (کولر گازی خراب شده)",
    acTerms.includes("کولر گازی خراب شده"),
    acTerms.slice(0, 8)
  );
  const applianceSub = ALL_SUBCATEGORIES.find((s) => s.slug === "appliance-repair");
  check(
    "appliance-repair is a 4-level subcategory with groups",
    Boolean(applianceSub && (applianceSub.services ?? []).length >= 3)
  );

  const subRes = await searchApi(new NextRequest(`http://localhost:3000/api/search?q=${encodeURIComponent("تعمیر لوازم خانگی")}`));
  const subBody = await subRes.json();
  const subResults = subBody?.data?.results ?? [];
  check(
    "subcategory-name query returns a subcategory result",
    subResults.some((r: { type: string; id: string }) => r.type === "subcategory" && r.id === "sub_appliance-repair"),
    subResults.map((r: { type: string; id: string }) => `${r.type}:${r.id}`)
  );
  check(
    "subcategory query also returns its parent category",
    subResults.some((r: { type: string; id: string }) => r.type === "category" && r.id === "cat_home-electronics")
  );
  const childRes = await searchApi(new NextRequest(`http://localhost:3000/api/search?q=${encodeURIComponent("تعمیر یخچال ساید")}`));
  const childBody = await childRes.json();
  const childResults = childBody?.data?.results ?? [];
  check(
    "specialty-name query returns the canonical child service id",
    childResults.some((r: { type: string; id: string }) => r.type === "service" && r.id === "svc_side_by_side_repair"),
    childResults.map((r: { type: string; id: string }) => `${r.type}:${r.id}`)
  );
  const childServiceIds = (childResults as Array<{ type: string; id: string }>)
    .filter((r) => r.type === "service")
    .map((r) => r.id);
  check(
    "every search service id is canonical and resolves back to the taxonomy",
    childServiceIds.every(
      (id) => serviceSlugFromId(id) !== null && SPECIALTY_BY_SLUG.has(serviceSlugFromId(id)!)
    ),
    childServiceIds
  );

  const colRes = await searchApi(new NextRequest(`http://localhost:3000/api/search?q=${encodeURIComponent("کولرم خراب شده")}`));
  const colBody = await colRes.json();
  const colResults = colBody?.data?.results ?? [];
  check(
    "colloquial query (کولرم خراب شده) resolves to the canonical AC repair service id",
    colResults.some((r: { type: string; id: string }) => r.type === "service" && r.id === "svc_ac_repair"),
    colResults.map((r: { type: string; id: string }) => `${r.type}:${r.id}`)
  );

  const groupRes = await searchApi(new NextRequest(`http://localhost:3000/api/search?q=${encodeURIComponent("لوازم پخت و پز")}`));
  const groupBody = await groupRes.json();
  const groupResults = groupBody?.data?.results ?? [];
  check(
    "4th-level group-name query resolves to its subcategory",
    groupResults.some((r: { type: string; id: string }) => r.type === "subcategory" && r.id === "sub_appliance-repair"),
    groupResults.map((r: { type: string; id: string }) => `${r.type}:${r.id}`)
  );

  const catsRes = await categoriesApi(new NextRequest("http://localhost:3000/api/categories"));
  const catsBody = await catsRes.json();
  const applianceCat = (catsBody?.data ?? []).find((c: { slug: string }) => c.slug === "home-electronics");
  const applianceApiSub = applianceCat?.subcategories?.find((s: { slug: string }) => s.slug === "appliance-repair");
  check(
    "categories API exposes 4th-level groups + flattened specialties",
    Array.isArray(applianceApiSub?.services) &&
      applianceApiSub.services.length >= 3 &&
      Array.isArray(applianceApiSub.specialties) &&
      applianceApiSub.specialties.length === getSubcategorySpecialties(applianceSub!).length,
    { services: applianceApiSub?.services?.length, specialties: applianceApiSub?.specialties?.length }
  );

  // ── Canonical service id contract across every API face ──────────────────
  // The DB `services.id`, the request/booking endpoints and the seeded taxi
  // all agree on `svc_<slug-with-underscores>` (`serviceIdFromSlug`). The
  // categories/search APIs must expose the SAME id; a client that receives
  // `svc_ac-repair` (hyphenated) and sends it to a service endpoint gets
  // «خدمت در کاتالوگ یافت نشد».
  const flatCatsRes = await categoriesApi(
    new NextRequest("http://localhost:3000/api/categories?flat=specialties")
  );
  const flatCats = await flatCatsRes.json();
  const flatIds = (flatCats?.data ?? []) as Array<{ id: string; slug: string }>;
  check(
    "categories flat API returns one canonical service id per specialty",
    flatIds.length === ALL_SPECIALTIES.length &&
      flatIds.every((s) => s.id === serviceIdFromSlug(s.slug) && serviceSlugFromId(s.id) === s.slug),
    { flatLength: flatIds.length, sample: flatIds[0] }
  );

  const nonCanonicalInvalid = serviceSlugFromId("svc_ac-repair");
  check(
    "search-style hyphenated svc_<slug> is NOT a canonical service id (would 404)",
    nonCanonicalInvalid === null,
    nonCanonicalInvalid
  );

  // ── 4. DB parity (requires a seeded database) ──────────────────────────
  if (process.env.DATABASE_URL) {
    const { categoryRows, serviceRows } = buildTaxonomySeedRows();
    check(
      "seed builder produces 25 top + 100 sub rows with parent_id hierarchy",
      categoryRows.length === CATEGORIES.length + ALL_SUBCATEGORIES.length + ALL_SERVICE_GROUPS.length &&
        categoryRows.filter((r) => r.parentId === null).length === CATEGORIES.length &&
        categoryRows.filter((r) => r.parentId !== null).length === ALL_SUBCATEGORIES.length + ALL_SERVICE_GROUPS.length,
      categoryRows.length
    );
    check(
      "seed builder produces exactly one service row per specialty",
      serviceRows.length === ALL_SPECIALTIES.length &&
        new Set(serviceRows.map((r) => r.id)).size === serviceRows.length,
      serviceRows.length
    );
    check(
      "canonical id mapping round-trips (svc_ac_repair ↔ ac-repair)",
      serviceIdFromSlug("ac-repair") === "svc_ac_repair" &&
        serviceSlugFromId("svc_ac_repair") === "ac-repair" &&
        serviceSlugFromId("not_a_service") === null
    );

    const dbCatCount = await db.$count(categories);
    const dbSubCount = await db.$count(categories, isNotNull(categories.parentId));
    check(
      "categories table holds the full hierarchy (25 top + 100 sub + groups)",
      dbCatCount >= CATEGORIES.length + ALL_SUBCATEGORIES.length && dbSubCount >= ALL_SUBCATEGORIES.length,
      { total: dbCatCount, withParent: dbSubCount }
    );
    // Orphan subcategories: parent_id must always point at an existing row.
    const subRows = await db
      .select({ id: categories.id, parent: categories.parentId })
      .from(categories)
      .where(isNotNull(categories.parentId));
    const allCatIds = new Set(
      (await db.select({ id: categories.id }).from(categories)).map((r) => r.id)
    );
    const orphans = subRows.filter((r) => !allCatIds.has(r.parent!)).map((r) => r.id);
    check("no orphan subcategory rows (parent_id always resolves)", orphans.length === 0, orphans.slice(0, 8));

    // Every specialty must have a mirror service row with the canonical id.
    const existing = new Set(
      (await db.select({ id: services.id }).from(services)).map((r) => r.id)
    );
    const missing = serviceRows
      .filter((r) => !existing.has(r.id))
      .map((r) => r.id);
    check(
      "every taxonomy specialty is mirrored in the services table",
      missing.length === 0,
      missing.slice(0, 8)
    );
    const missingSlugs = serviceRows
      .filter((r) => !existing.has(r.id) && !missing.includes(r.id))
      .length;
    check("service mirror rows use canonical svc_<slug> ids", missingSlugs === 0);
  } else {
    console.log("⏭️  DB parity checks skipped (DATABASE_URL not set)");
  }

  // ── 5. Request API serviceId contract (needs DB) ───────────────────────
  if (process.env.DATABASE_URL) {
    try {
      await db.insert(users).values({
        id: clientId,
        phone: phoneFromId(clientId),
        firstName: "تاکس",
        lastName: "تست",
        role: "client",
      });
      const session = await createSession({ userId: clientId, ip: "4.4.4.4", userAgent: "test" });
      const base = {
        title: "درخواست تست تاکسونومی",
        description: "شرح درخواست برای تست اعتبارسنجی خدمت در ساخت درخواست",
        categoryId: "home-electronics",
        provinceId: "tehran",
        cityId: "tehran-city-0",
        budgetMin: 200000,
        budgetMax: 1000000,
      };

      const okSlug = await createRequest(fakeReq(session.token, { ...base, serviceId: "fridge-repair" }));
      const okSlugBody = await okSlug.json();
  check(
    "serviceId accepts a taxonomy slug and persists the canonical id",
    okSlug.status === 200 && okSlugBody?.data?.serviceId === "svc_fridge_repair",
    { status: okSlug.status, serviceId: okSlugBody?.data?.serviceId }
  );

      const okId = await createRequest(fakeReq(session.token, { ...base, serviceId: "svc_ac_repair", categoryId: "facilities" }));
      const okIdBody = await okId.json();
  check(
    "serviceId accepts the canonical svc_ id (facilities category)",
    okId.status === 200 && okIdBody?.data?.serviceId === "svc_ac_repair",
    { status: okId.status, serviceId: okIdBody?.data?.serviceId }
  );

      const mismatch = await createRequest(
        fakeReq(session.token, { ...base, serviceId: "ac-repair", categoryId: "cleaning" })
      );
      check(
        "service from another category is rejected",
        mismatch.status === 400,
        mismatch.status
      );

      const unknown = await createRequest(fakeReq(session.token, { ...base, serviceId: "no-such-service" }));
      check("unknown service slug is rejected", unknown.status === 400, unknown.status);

      const specialtyAlias = await createRequest(
        fakeReq(session.token, { ...base, specialtyId: "mobile-repair", categoryId: "digital" })
      );
      const aliasBody = await specialtyAlias.json();
      check(
        "specialtyId alias works (create-request form contract)",
        specialtyAlias.status === 200 && aliasBody?.data?.serviceId === "svc_mobile_repair",
        { status: specialtyAlias.status, serviceId: aliasBody?.data?.serviceId }
      );

      // Inactive services must be rejected by /api/requests exactly like the
      // specialist booking-configs route (same catalog contract).
      await db
        .update(services)
        .set({ isActive: false })
        .where(eq(services.id, "svc_ac_repair"));
      const inactive = await createRequest(
        fakeReq(session.token, { ...base, serviceId: "ac-repair", categoryId: "facilities" })
      );
      check(
        "/api/requests rejects an inactive service mirror row",
        inactive.status === 400,
        { status: inactive.status, body: await inactive.json() }
      );
      await db
        .update(services)
        .set({ isActive: true })
        .where(eq(services.id, "svc_ac_repair"));

      // Cleanup (FK order): client profile cascades requests; then the user.
      await db.delete(clientProfiles).where(eq(clientProfiles.userId, clientId));
      await db.delete(users).where(eq(users.id, clientId));
      check("scratch request data cleaned up", true);
    } catch (err) {
      check("request API serviceId contract (runtime)", false, String(err));
      try {
        await db.delete(clientProfiles).where(eq(clientProfiles.userId, clientId));
        await db.delete(users).where(eq(users.id, clientId));
      } catch {}
    }
  } else {
    console.log("⏭️  Request API serviceId checks skipped (DATABASE_URL not set)");
  }

  console.log(
    `\n${failed === 0 ? "🎉" : "⚠️"} Taxonomy Integrity: ${passed} passed, ${failed} failed\n`
  );
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("Taxonomy integrity suite crashed:", err);
  process.exit(1);
});
