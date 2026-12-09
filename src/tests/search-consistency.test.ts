// ─── KARIXO SEARCH CONSISTENCY SUITE (P3) ─────────────────────────────────
// Verifies the DB-first search cutover:
//   - the static specialist registry (src/db/specialists.ts) is retired and
//     no runtime route imports it anymore
//   - development demo seed records remain excluded from public search,
//     sitemap and profile metadata even when seeded in local databases
//   - a newly registered + approved specialist appears in global search AND
//     the sitemap without any code change (acceptance criterion)
//   - unverified / inactive / unavailable and reserved demo specialists NEVER
//     appear in public surfaces (search + sitemap + profile metadata)
//   - Persian-robust matching works against the DB (ZWNJ / letterforms /
//     digits via buildPersianLikePattern — even where the old in-memory
//     matchesQuery missed it)
//   - pagination/limit bounds are respected
//   - the agent matchmaker still returns DB specialists after the refactor
//
// Talks to a real database (same pattern as the other suites): requires
// DATABASE_URL. Migration 0028 is NOT needed for this suite; provinces/cities
// are seeded idempotently from ./geography.

import { NextRequest } from "next/server";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { users, specialistProfiles, specialistServices, provinces, cities } from "@/db/schema";
import { PROVINCES } from "@/db/geography";
import { buildSpecialistSeedRows } from "@/db/specialist-seed-data";
import {
  searchSpecialistsDb,
  getSitemapSpecialists,
  getSpecialistByIdDb,
  PUBLIC_SPECIALIST_CONDITIONS,
} from "@/services/search/specialistSearch";
import { buildPersianLikePattern, normalizePersian, matchesQuery } from "@/core/utils/persianSearch";
import { GET as searchApi } from "@/app/api/search/route";
import { buildSitemapEntries } from "@/services/seo/sitemapEntries";
import { getIndexableServiceMatrix } from "@/services/seo/serviceSeo";
import { metadata as profileMetadata } from "@/app/specialists/[id]/layout";
import { karixoAgent } from "@/core/agent/KarixoAgentCore";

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

/** Deterministic pseudo-phone from an id — unique per seed. */
function phoneFromId(id: string, prefix: string): string {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) % 1_000_000;
  return `${prefix}${String(h).padStart(7, "0")}`;
}

async function insertSpecialist(opts: {
  id: string;
  firstName: string;
  lastName: string;
  bio: string;
  skills?: string[];
  verificationStatus: "approved" | "pending" | "rejected";
  isAvailable: boolean;
  isActive: boolean;
  rating?: string;
}): Promise<void> {
  const userId = `usr_${opts.id}`;
  await db.insert(users).values({
    id: userId,
    phone: phoneFromId(opts.id, "0935"),
    firstName: opts.firstName,
    lastName: opts.lastName,
    role: "specialist",
    isActive: opts.isActive,
    isVerified: opts.verificationStatus === "approved",
  });
  await db.insert(specialistProfiles).values({
    id: opts.id,
    userId,
    bio: opts.bio,
    skills: opts.skills ?? [],
    verificationStatus: opts.verificationStatus,
    isAvailable: opts.isAvailable,
    rating: opts.rating ?? "4.5",
    provinceId: "tehran",
    cityId: "tehran-city-0",
  } as any);
}

async function deleteSpecialist(id: string): Promise<void> {
  const userId = `usr_${id}`;
  await db.delete(specialistProfiles).where(eq(specialistProfiles.id, id));
  await db.delete(users).where(eq(users.id, userId));
}

async function main() {
  console.log("\n🔎 Karixo Search Consistency Suite (P3)");
  console.log("==================================================");

  if (!process.env.DATABASE_URL) {
    console.error("❌ DATABASE_URL is required for the search consistency suite");
    process.exit(1);
  }

  const stamp = `${Date.now()}`;
  const freshId = `spc_p3fresh_${stamp}`;
  const hiddenPendingId = `spc_p3pend_${stamp}`;
  const hiddenInactiveId = `spc_p3inact_${stamp}`;
  const hiddenUnavailableId = `spc_p3unav_${stamp}`;

  // The 16 curated demo records are pre-existing fixture data (seeded by
  // src/db/seed-db.ts and by any prior run of this suite). This suite must
  // never delete them — only rows it inserts in THIS run may be cleaned up.
  // Snapshot the rows that already exist before the seed block below and
  // narrow the set to that fact. The default is the full id set (safe on an
  // early exception): nothing user-visible is ever removed.
  const curated = buildSpecialistSeedRows();
  let previouslyExistingCurated = new Set(curated.profiles.map((p) => p.id ?? ""));

  try {
    // ── 0. Registry retired: no runtime importer left ──────────────────────
    check(
      "static registry src/db/specialists.ts is deleted",
      !existsSync(join(process.cwd(), "src", "db", "specialists.ts"))
    );
    const searchRouteSrc = readFileSync(join(process.cwd(), "src", "app", "api", "search", "route.ts"), "utf8");
    const sitemapSrc = readFileSync(join(process.cwd(), "src", "app", "sitemap.xml", "route.ts"), "utf8");
    const layoutSrc = readFileSync(
      join(process.cwd(), "src", "app", "specialists", "[id]", "layout.tsx"),
      "utf8"
    );
    check("search route no longer imports @/db/specialists", !searchRouteSrc.includes("@/db/specialists"));
    check("sitemap.ts no longer imports @/db/specialists", !sitemapSrc.includes("@/db/specialists"));
    check("specialist layout no longer imports @/db/specialists", !layoutSrc.includes("@/db/specialists"));
    check(
      "search route uses the DB-first service",
      searchRouteSrc.includes("searchSpecialistsDb")
    );

    // ── 1. Seed parity: curated records map exactly as before ──────────────
    const approved = curated.profiles.filter((p) => p.verificationStatus === "approved");
    const pending = curated.profiles.filter((p) => p.verificationStatus !== "approved");
    check("seed parity: 16 curated profiles", curated.profiles.length === 16, curated.profiles.length);
    check("seed parity: 15 approved + 1 intentionally-unverified", approved.length === 15 && pending.length === 1, {
      approved: approved.length,
      pending: pending.length,
    });
    const ids = new Set(curated.profiles.map((p) => p.id));
    check("seed parity: profile ids unique", ids.size === curated.profiles.length);
    const phones = new Set(curated.users.map((u) => u.phone));
    check("seed parity: user phones unique", phones.size === curated.users.length);
    check(
      "seed parity: every curated profile resolves >= 1 skill from taxonomy",
      curated.profiles.every((p) => (p.skills?.length ?? 0) >= 1)
    );
    check(
      "seed parity: users active + profiles isAvailable mirror the old registry",
      curated.users.every((u) => u.isActive === true) &&
        curated.profiles.every((p) => p.isAvailable === true)
    );
    check(
      "seed parity: curated fixtures include both approved and pending states",
      curated.profiles.some((p) => p.id === "spc_001" && p.verificationStatus === "approved") &&
        curated.profiles.some((p) => p.id === "spc_016" && p.verificationStatus === "pending")
    );

    // ── 2. Persian pattern builder behaves as documented ───────────────────
    const zwj = "کولر\u200cگازی";
    // Half-space in the QUERY becomes a % wildcard → matches half-spaced AND
    // spaced storage (same robustness as the old in-memory matchesQuery).
    const pat = buildPersianLikePattern(`کولر${"\u200c"}گازی`);
    check(
      "buildPersianLikePattern turns a half-space in the query into a wildcard",
      pat.includes("کولر%گازی") && pat.startsWith("%") && pat.endsWith("%"),
      pat
    );
    check("matchesQuery also matches the half-spaced query (in-memory parity)", matchesQuery(zwj, `کولر${"\u200c"}گازی`) === true);
    // Arabic Yeh in the query is normalized to Persian Yeh → matches storage.
    check(
      "buildPersianLikePattern normalizes Arabic letterforms in the query",
      buildPersianLikePattern("ياسمن").includes("یاسمن"),
      buildPersianLikePattern("ياسمن")
    );
    check("normalizePersian unifies Arabic/Persian letterforms", normalizePersian("ياسمن") === normalizePersian("یاسمن"));
    check("normalizePersian unifies all digit forms", normalizePersian("۱۲۳") === normalizePersian("123") && normalizePersian("١٢٣") === "123");
    check("buildPersianLikePattern escapes ILIKE metacharacters", buildPersianLikePattern("a_b") === "%a\\_b%");

    // ── 3. Seed curated rows into the DB and verify parity surfaces ────────
    const provRows = PROVINCES.map((p) => ({ id: p.slug, name: p.name, slug: p.slug }));
    await db.insert(provinces).values(provRows).onConflictDoNothing();
    const cityRows = PROVINCES.flatMap((p) =>
      p.counties.flatMap((county) =>
        county.cities.map((city) => ({ id: city.slug, provinceId: p.slug, name: city.name, slug: city.slug }))
      )
    );
    await db.insert(cities).values(cityRows).onConflictDoNothing();
    const preExistingRows = await db
      .select({ id: specialistProfiles.id })
      .from(specialistProfiles)
      .where(inArray(specialistProfiles.id, curated.profiles.map((p) => p.id ?? "")));
    previouslyExistingCurated = new Set(preExistingRows.map((r) => r.id));
    await db.insert(users).values(curated.users).onConflictDoNothing();
    await db.insert(specialistProfiles).values(curated.profiles as any).onConflictDoNothing();

    const allPublic = await searchSpecialistsDb({});
    const allIds = new Set(allPublic.map((s) => s.id));
    check("approved curated demo specialists are excluded from DB search", !allIds.has("spc_001") && !allIds.has("spc_002"), allIds.size);
    check("intentionally-unverified specialist never visible to DB search", !allIds.has("spc_016"));

    const sitemapRows = await getSitemapSpecialists();
    const sitemapIds = new Set(sitemapRows.map((s) => s.id));
    check("sitemap excludes approved curated demo specialists", !sitemapIds.has("spc_001"));
    check("sitemap excludes the unverified specialist", !sitemapIds.has("spc_016"));
    check("sitemap rows expose lastModified timestamps", sitemapRows.every((s) => s.updatedAt instanceof Date));

    // ── 4. Acceptance: NEW approved specialist appears with no code change ─
    const freshName = "آرمین";
    const freshBio = `متخصص تعمیر ${zwj} با تجربهٔ عیب‌یابی و سرویس تجهیزات خانگی`;
    await insertSpecialist({
      id: freshId,
      firstName: freshName,
      lastName: "نوآزمون",
      bio: freshBio,
      skills: ["تعمیر کولر گازی"],
      verificationStatus: "approved",
      isAvailable: true,
      isActive: true,
      rating: "4.9",
    });

    const bySearch = await searchSpecialistsDb({ search: zwj });
    check("new approved specialist found via Persian-robust DB search", bySearch.some((s) => s.id === freshId), bySearch.map((s) => s.id));
    const bySearchSpaced = await searchSpecialistsDb({ search: "کولر گازی" });
    check("space-typed query also matches half-spaced storage", bySearchSpaced.some((s) => s.id === freshId));

    const apiRes = await searchApi(new NextRequest(`http://localhost:3000/api/search?q=${encodeURIComponent("نوآزمون")}`));
    const apiBody = await apiRes.json();
    const apiSpecialist = apiBody?.data?.results?.find((r: { type: string }) => r.type === "specialist");
    check("global search API returns the new specialist", apiSpecialist && apiSpecialist.id === freshId, apiBody?.data?.results);
    check("search API result shape (id/type/title/subtitle/href)", (() => {
      const r = apiSpecialist;
      return r && typeof r.id === "string" && r.type === "specialist" && typeof r.title === "string" && typeof r.href === "string" && r.href === `/specialists/${freshId}`;
    })());
    const apiZwjRes = await searchApi(new NextRequest(`http://localhost:3000/api/search?q=${encodeURIComponent(zwj)}`));
    const apiZwjBody = await apiZwjRes.json();
    check(
      "global search API matches half-spaced queries (کولر‌گازی finds the profile)",
      (apiZwjBody?.data?.results ?? []).some((r: { type: string; id: string }) => r.type === "specialist" && r.id === freshId),
      apiZwjBody?.data?.results
    );

    const freshSitemap = await getSitemapSpecialists();
    check("new approved specialist appears in sitemap query", freshSitemap.some((s) => s.id === freshId));

    const sitemapOut = buildSitemapEntries(await getIndexableServiceMatrix());
    check("generated sitemap never emits user profile URLs", sitemapOut.every((e) => !e.url.includes("/specialists/")));
    const profileRobots = typeof profileMetadata.robots === "object" ? profileMetadata.robots : undefined;
    check("public product profiles do not publish names or indexable metadata", profileRobots?.index === false && !JSON.stringify(profileMetadata).includes(freshName));

    // ── 5. Hidden specialists never appear in public surfaces ──────────────
    await insertSpecialist({
      id: hiddenPendingId,
      firstName: "مخفی",
      lastName: "درانتظار",
      bio: "پروفایل در انتظار تایید مدارک",
      verificationStatus: "pending",
      isAvailable: true,
      isActive: true,
    });
    await insertSpecialist({
      id: hiddenInactiveId,
      firstName: "مخفی",
      lastName: "غیرفعال",
      bio: "حساب غیرفعال",
      verificationStatus: "approved",
      isAvailable: true,
      isActive: false,
    });
    await insertSpecialist({
      id: hiddenUnavailableId,
      firstName: "مخفی",
      lastName: "غیرقابلرزرو",
      bio: "متخصص مشغول",
      verificationStatus: "approved",
      isAvailable: false,
      isActive: true,
    });

    const hiddenQuery = await searchSpecialistsDb({ search: "مخفی" });
    check(
      "pending/inactive/unavailable never appear in DB search",
      !hiddenQuery.some((s) => [hiddenPendingId, hiddenInactiveId, hiddenUnavailableId].includes(s.id)),
      hiddenQuery.map((s) => s.id)
    );

    const hiddenSitemap = await getSitemapSpecialists();
    check(
      "pending/inactive/unavailable never appear in sitemap",
      !hiddenSitemap.some((s) => [hiddenPendingId, hiddenInactiveId, hiddenUnavailableId].includes(s.id))
    );

    const hiddenApiRes = await searchApi(new NextRequest(`http://localhost:3000/api/search?q=${encodeURIComponent("مخفی غیرقابلرزرو")}`));
    const hiddenApiBody = await hiddenApiRes.json();
    const hiddenApiHits = (hiddenApiBody?.data?.results ?? []).filter((r: { type: string }) => r.type === "specialist");
    check("hidden specialists never surface via the search API", hiddenApiHits.length === 0, hiddenApiHits);

    // Public metadata lookup is now gated by the same eligibility predicate.
    const hiddenMeta = await getSpecialistByIdDb(hiddenPendingId);
    check("getSpecialistByIdDb excludes non-public rows", hiddenMeta === null);

    // ── 6. Bounds ──────────────────────────────────────────────────────────
    const bounded = await searchSpecialistsDb({ limit: 3 });
    check("searchSpecialistsDb honors the limit bound", bounded.length <= 3, bounded.length);
    const boundedSitemap = await getSitemapSpecialists({ limit: 5 });
    check("getSitemapSpecialists honors the limit bound", boundedSitemap.length <= 5, boundedSitemap.length);

    const apiLimitRes = await searchApi(new NextRequest(`http://localhost:3000/api/search?q=${encodeURIComponent("مخفی")}&limit=1`));
    const apiLimitBody = await apiLimitRes.json();
    check("search API respects the limit param", (apiLimitBody?.data?.results ?? []).length <= 1, apiLimitBody?.data?.results?.length);

    // ── 7. Agent matchmaker regression (still DB-backed) ───────────────────
    // Intent filters by an active service link, not merely text in the bio.
    const unlinked = await karixoAgent.parseAndSearch(zwj);
    check("agent does not infer category membership from a bio", !unlinked.specialists.some((s) => s.id === freshId));
    await db.insert(specialistServices).values({ specialistId: freshId, serviceId: "svc_ac_repair", isActive: true });
    const agentRes = await karixoAgent.parseAndSearch(zwj);
    check(
      "agent parseAndSearch returns DB specialists after registry removal",
      Array.isArray(agentRes.specialists) &&
        agentRes.specialists.length >= 1 &&
        agentRes.specialists.some((s: { id: string }) => s.id === freshId) &&
        agentRes.specialists.every((s: { id: string }) => s.id !== "spc_001"),
      agentRes.specialists?.map((s: { id: string }) => s.id)
    );

    // ── 8. Public eligibility contract ────────────────────────────────────
    // Public eligibility has two halves. 0107 moved the account-side half
    // (role is `specialist`, account active, not soft-deleted, not suspended)
    // into `karixo_marketplace_specialist_accounts` — the only user-facing
    // route to a specialist's name — so the shared predicate now carries just
    // the profile-side conditions. Assert both halves are still enforced
    // instead of counting array entries. The account half is also covered
    // behaviourally above: `hiddenInactiveId` is an inactive *user* with an
    // approved, available profile and must never surface.
    check("PUBLIC_SPECIALIST_CONDITIONS is exported and non-empty", PUBLIC_SPECIALIST_CONDITIONS.length >= 1);

    const searchSource = readFileSync(join(process.cwd(), "src", "services", "search", "specialistSearch.ts"), "utf8");
    const conditionsStart = searchSource.indexOf("export const PUBLIC_SPECIALIST_CONDITIONS");
    const publicConditions = searchSource.slice(conditionsStart, searchSource.indexOf("];", conditionsStart));
    check(
      "PUBLIC_SPECIALIST_CONDITIONS gate on verified + available + demo exclusions",
      conditionsStart >= 0
        && /identityApprovedFilter\(\)/.test(publicConditions)
        && /eq\(specialistProfiles\.isAvailable, true\)/.test(publicConditions)
        && /DEVELOPMENT_ONLY_SPECIALIST_CONDITIONS/.test(publicConditions)
    );
    check(
      "public search joins the listing view instead of `users`",
      !/innerJoin\(users,/.test(searchSource)
        && /innerJoin\(marketplaceSpecialistAccounts, eq\(specialistProfiles\.userId, marketplaceSpecialistAccounts\.userId\)\)/.test(searchSource)
    );

    const listingView = readFileSync(join(process.cwd(), "drizzle", "0107_users_public_listing_visibility.sql"), "utf8");
    check(
      "listing view enforces specialist-role + active + not-deleted + not-suspended",
      /u\.role::text = 'specialist'/.test(listingView)
        && /u\.is_active/.test(listingView)
        && /u\.deleted_at IS NULL/.test(listingView)
        && /u\.suspended_at IS NULL/.test(listingView)
    );

  } finally {
    // Best-effort cleanup of everything THIS RUN inserted — including on a
    // thrown error — without touching pre-existing seeded/curated rows.
    // All run-inserted records (fresh/hidden specialists, curated rows this
    // run inserted) are removed here, including on an exception.
    try {
      await deleteSpecialist(freshId).catch(() => {});
      await deleteSpecialist(hiddenPendingId).catch(() => {});
      await deleteSpecialist(hiddenInactiveId).catch(() => {});
      await deleteSpecialist(hiddenUnavailableId).catch(() => {});
      for (const p of curated.profiles) {
        if (previouslyExistingCurated.has(p.id ?? "")) continue;
        try {
          await db.delete(specialistProfiles).where(eq(specialistProfiles.id, p.id ?? ""));
        } catch {
          /* ignore */
        }
        try {
          await db.delete(users).where(eq(users.id, p.userId ?? ""));
        } catch {
          /* ignore */
        }
      }
    } catch {
      /* ignore */
    }
  }

  console.log("==================================================");
  console.log(`📊 نتایج جستجو: ${passed} موفق، ${failed} ناموفق از ${passed + failed} تست`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("❌ search consistency suite crashed:", err);
  process.exit(1);
});
