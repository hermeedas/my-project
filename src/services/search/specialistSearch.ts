// ─── KARIXO DB-FIRST SPECIALIST SEARCH SERVICE (P3) ───────────────────────
// The single DB-backed source for every user-facing specialist lookup that
// previously read the in-memory registry (global search, sitemap, profile
// metadata). Development/demo seed records are explicitly excluded from
// public queries, even if legacy rows remain in PostgreSQL.
//
// Public eligibility requires an active account, approved identity, current
// availability, and a non-demo profile ID. Identity approval is the shared
// `identityApprovedFilter()` predicate, never a raw string comparison.
// Search text uses buildPersianLikePattern (normalize query + ILIKE — ZWNJ /
// Arabic letterform / digit tolerant, byte-safe on SQL_ASCII and UTF-8) over
// the public display name and surname from
// karixo_marketplace_specialist_accounts, plus specialist_profiles.bio and
// skills. `users` itself is identity-bound (0102), so public reads never touch
// it directly — see drizzle/0107_users_public_listing_visibility.sql.
//
// All queries are parameterized (Drizzle); read-only; no auth surface.

import { and, desc, eq, isNull, notInArray, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import {
  specialistProfiles,
  marketplaceSpecialistAccounts,
  provinces,
  cities,
  reviews,
} from "@/db/schema";
import { identityApprovedFilter } from "@/db/identity-status";
import { isIdentityApproved } from "@/core/trust/qualification";
import { buildPersianLikePattern, normalizePersian } from "@/core/utils/persianSearch";
import {
  DEVELOPMENT_ONLY_SPECIALIST_PROFILE_IDS,
  isDevelopmentOnlySpecialistId,
} from "@/core/dev/testData";

/** Cap for sitemap size (plan §13: bounded sitemap query). */
export const SITEMAP_SPECIALIST_LIMIT = 50_000;
/** Cap for global-search specialist rows (route limit is the real cap). */
export const SEARCH_SPECIALIST_LIMIT = 50;

/**
 * Reserved development/demo specialist IDs. Their public eligibility fields
 * can look production-ready, so IDs are excluded independently of verification,
 * availability, ratings or activity.
 */
export const DEV_TEST_SPECIALIST_ID_PREFIX = "spc_";
export const DEV_TEST_SPECIALIST_ID_SUFFIXES = ["_dev"] as const;

export function isDevTestSpecialist(id: string | null | undefined): boolean {
  return isDevelopmentOnlySpecialistId(id);
}

export interface SpecialistSearchRow {
  id: string;
  userId: string;
  firstName: string;
  lastName: string;
  fullName: string;
  avatarUrl: string | null;
  bio: string;
  skills: string[];
  provinceId: string | null;
  provinceName: string | null;
  cityId: string | null;
  cityName: string | null;
  rating: number;
  totalReviews: number;
  completedJobs: number;
  experienceYears: number;
  basePrice: number;
  verificationStatus: string;
  isAvailable: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * SQL-level exclusion shared by every public specialist surface. Exact seeded
 * demo IDs cover legacy curated rows; the suffix pattern also blocks future
 * test-account profiles before pagination/ordering can expose them.
 */
export const DEVELOPMENT_ONLY_SPECIALIST_CONDITIONS: SQL[] = [
  notInArray(specialistProfiles.id, [...DEVELOPMENT_ONLY_SPECIALIST_PROFILE_IDS]),
  sql`${specialistProfiles.id} !~ '^spc_.*_dev$'`,
];

/**
 * Verified + available + non-demo predicate shared by public specialist
 * queries.
 *
 * The account-side half of public eligibility (role is `specialist`, account
 * active, not soft-deleted, not suspended, and the account actually has a
 * listed profile) is enforced by `karixo_marketplace_specialist_accounts`,
 * which 0102 made the only user-facing route to a specialist's name. Joining
 * that view is what makes a row public; the conditions that used to be stated
 * here against `users.*` are now structurally guaranteed by the join, so they
 * are deliberately not repeated. What remains here is the profile-side
 * predicate, which still has to hold for the specific profile row selected.
 */
export const PUBLIC_SPECIALIST_CONDITIONS: SQL[] = [
  identityApprovedFilter(),
  eq(specialistProfiles.isAvailable, true),
  ...DEVELOPMENT_ONLY_SPECIALIST_CONDITIONS,
];

const SEARCH_SELECT = {
  id: specialistProfiles.id,
  userId: specialistProfiles.userId,
  firstName: marketplaceSpecialistAccounts.firstName,
  lastName: marketplaceSpecialistAccounts.lastName,
  avatarUrl: marketplaceSpecialistAccounts.avatarUrl,
  bio: specialistProfiles.bio,
  skills: specialistProfiles.skills,
  provinceId: specialistProfiles.provinceId,
  provinceName: provinces.name,
  cityId: specialistProfiles.cityId,
  cityName: cities.name,
  rating: specialistProfiles.rating,
  totalReviews: specialistProfiles.totalReviews,
  completedJobs: specialistProfiles.completedJobs,
  experienceYears: specialistProfiles.experienceYears,
  minProjectPrice: specialistProfiles.minProjectPrice,
  verificationStatus: specialistProfiles.verificationStatus,
  isAvailable: specialistProfiles.isAvailable,
  createdAt: specialistProfiles.createdAt,
  updatedAt: specialistProfiles.updatedAt,
};

interface SpecialistRawRow {
  id: string;
  userId: string;
  firstName: string | null;
  lastName: string | null;
  avatarUrl: string | null;
  bio: string | null;
  skills: unknown;
  provinceId: string | null;
  provinceName: string | null;
  cityId: string | null;
  cityName: string | null;
  rating: string | null;
  totalReviews: number;
  completedJobs: number;
  experienceYears: number;
  minProjectPrice: string | null;
  verificationStatus: string;
  isAvailable: boolean;
  createdAt: Date;
  updatedAt: Date;
}

function toRow(r: SpecialistRawRow): SpecialistSearchRow {
  return {
    id: r.id,
    userId: r.userId,
    firstName: r.firstName ?? "",
    lastName: r.lastName ?? "",
    fullName: `${r.firstName ?? ""} ${r.lastName ?? ""}`.trim() || "متخصص",
    avatarUrl: r.avatarUrl,
    bio: r.bio ?? "",
    skills: (r.skills as string[]) ?? [],
    provinceId: r.provinceId,
    provinceName: r.provinceName ?? null,
    cityId: r.cityId,
    cityName: r.cityName ?? null,
    rating: r.rating == null ? 0 : Number(r.rating),
    totalReviews: r.totalReviews,
    completedJobs: r.completedJobs,
    experienceYears: r.experienceYears,
    basePrice: r.minProjectPrice != null ? Number(r.minProjectPrice) : 0,
    verificationStatus: r.verificationStatus,
    isAvailable: r.isAvailable,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

/**
 * Global-search specialist lookup: verified + active, optional Persian-robust
 * free-text, bounded. Ordered by rating then completed jobs (same default as
 * /api/specialists). Never throws on missing filters — only on DB failure.
 */
export async function searchSpecialistsDb(opts: {
  search?: string;
  limit?: number;
}): Promise<SpecialistSearchRow[]> {
  const conditions: SQL[] = [...PUBLIC_SPECIALIST_CONDITIONS];
  const q = opts.search?.trim() ?? "";
  // Skip the free-text filter when the query normalizes to nothing (e.g. a
  // bare space or stray joiner) — otherwise the joiner regex would match every
  // row and the "empty query" contract would leak all specialists.
  if (q && normalizePersian(q).trim()) {
    const pattern = buildPersianLikePattern(q);
    conditions.push(
      sql`(
        ${marketplaceSpecialistAccounts.firstName} ilike ${pattern} or
        ${marketplaceSpecialistAccounts.lastName} ilike ${pattern} or
        ${specialistProfiles.bio} ilike ${pattern} or
        ${specialistProfiles.skills}::text ilike ${pattern}
      )`
    );
  }
  const limit = Math.min(Math.max(1, opts.limit ?? 20), SEARCH_SPECIALIST_LIMIT);

  const rows = await db
    .select(SEARCH_SELECT)
    .from(specialistProfiles)
    .innerJoin(marketplaceSpecialistAccounts, eq(specialistProfiles.userId, marketplaceSpecialistAccounts.userId))
    .leftJoin(provinces, eq(specialistProfiles.provinceId, provinces.id))
    .leftJoin(cities, eq(specialistProfiles.cityId, cities.id))
    .where(and(...conditions))
    .orderBy(desc(specialistProfiles.rating), desc(specialistProfiles.completedJobs))
    .limit(limit);

  return rows.map(toRow);
}

/**
 * Bounded newest-first candidate set for discovery metadata. The shared SQL
 * predicate excludes non-public and demo rows; the profile-quality gate then
 * removes thin profiles before emitting public sitemap URLs.
 */
export async function getSitemapSpecialists(opts?: {
  limit?: number;
}): Promise<SpecialistSearchRow[]> {
  const limit = Math.min(Math.max(1, opts?.limit ?? SITEMAP_SPECIALIST_LIMIT), SITEMAP_SPECIALIST_LIMIT);
  const rows = await db
    .select(SEARCH_SELECT)
    .from(specialistProfiles)
    .innerJoin(marketplaceSpecialistAccounts, eq(specialistProfiles.userId, marketplaceSpecialistAccounts.userId))
    .leftJoin(provinces, eq(specialistProfiles.provinceId, provinces.id))
    .leftJoin(cities, eq(specialistProfiles.cityId, cities.id))
    .where(
      and(
        ...PUBLIC_SPECIALIST_CONDITIONS
      )
    )
    .orderBy(desc(specialistProfiles.updatedAt), desc(specialistProfiles.createdAt), specialistProfiles.id)
    .limit(limit);
  return rows.map(toRow).filter(isSpecialistIndexable);
}

/** Lightweight gate for the non-indexable profile shell. No personal fields. */
export async function hasPublicSpecialistProfile(id: string): Promise<boolean> {
  const rows = await db.select({ id: specialistProfiles.id }).from(specialistProfiles)
    .innerJoin(marketplaceSpecialistAccounts, eq(marketplaceSpecialistAccounts.userId, specialistProfiles.userId))
    .where(and(eq(specialistProfiles.id, id), ...PUBLIC_SPECIALIST_CONDITIONS)).limit(1);
  return rows.length > 0;
}

/**
 * Single publicly-eligible specialist by id for profile metadata/JSON-LD.
 * Non-public, inactive, unavailable and development-only records resolve to
 * null, matching the public profile page and API. DB failures degrade to null.
 */
export async function getSpecialistByIdDb(id: string): Promise<SpecialistSearchRow | null> {
  try {
    const rows = await db
      .select(SEARCH_SELECT)
      .from(specialistProfiles)
      .innerJoin(marketplaceSpecialistAccounts, eq(specialistProfiles.userId, marketplaceSpecialistAccounts.userId))
      .leftJoin(provinces, eq(specialistProfiles.provinceId, provinces.id))
      .leftJoin(cities, eq(specialistProfiles.cityId, cities.id))
      .where(and(eq(specialistProfiles.id, id), ...PUBLIC_SPECIALIST_CONDITIONS))
      .limit(1);
    return rows.length > 0 ? toRow(rows[0]) : null;
  } catch (err) {
    console.error(`[specialistSearch] getSpecialistByIdDb(${id}) failed:`, err);
    return null;
  }
}

/**
 * SEO indexability gate for a specialist profile. A profile may be indexed ONLY
 * when it is publicly eligible (approved identity + active account + available)
 * AND meets a minimum profile-quality bar (real bio + at least one skill) so
 * thin/empty profiles never enter the index. Uses the SAME public predicate as
 * every other public surface — one source of truth.
 *
 * Dev / test accounts (IDs matching `isDevTestSpecialist()`) are NEVER
 * indexable regardless of their other fields, so a misconfigured seed can
 * never leak "متخصص تاییدشده - تست" into the public search index.
 *
 * Public but incomplete profiles can still be opened; only profiles meeting
 * this separate quality threshold enter search and the sitemap.
 */
export function isSpecialistIndexable(s: SpecialistSearchRow | null): boolean {
  if (!s) return false;
  if (isDevTestSpecialist(s.id)) return false;
  const publiclyEligible =
    isIdentityApproved(s.verificationStatus) && s.isAvailable === true;
  const hasBio = (s.bio ?? "").trim().length >= 30;
  const hasSkills = Array.isArray(s.skills) && s.skills.length >= 1;
  return publiclyEligible && hasBio && hasSkills;
}

/**
 * Real, visible-review stats for a specialist, read from the `reviews` TABLE —
 * NOT the denormalized `specialist_profiles.total_reviews` counter (which may be
 * seeded/stale). Structured-data policy: rating markup may be emitted only when
 * genuine review rows exist. Returns { count, average } computed from actual
 * rows so on-page rating and JSON-LD always agree with reality.
 */
export async function getRealReviewStats(
  specialistId: string
): Promise<{ count: number; average: number }> {
  try {
    const [row] = await db
      .select({
        count: sql<number>`count(*)`.mapWith(Number),
        average: sql<number>`coalesce(avg(${reviews.rating}), 0)`.mapWith(Number),
      })
      .from(reviews)
      .where(and(eq(reviews.specialistId, specialistId), eq(reviews.isReported, false)));
    if (!row) return { count: 0, average: 0 };
    return { count: row.count, average: Math.round(row.average * 10) / 10 };
  } catch (err) {
    console.error(`[specialistSearch] getRealReviewStats(${specialistId}) failed:`, err);
    return { count: 0, average: 0 };
  }
}
