// ─── DB-AWARE SERVICE BOOKING PROFILE ───────────────────────────────────────
// `deriveWorkflowProfile()` (service-workflow.ts) only knows the seeded
// taxonomy. This module resolves the same profile for ANY catalog service in
// the database — seeded or admin-created — using the ONE shared risk rule
// (service_risk_overrides → seeded classifier → fail closed).
//
// Fail-closed contract (identical in spirit to the seeded path):
//   • unknown service            → null (callers 404, never guess)
//   • unclassifiable risk        → MEDIUM-tier allow-list, never direct_booking
//   • deposit                    → only when a date/venue category or HIGH+ risk
//   • past qualifications        → never rewritten; only future decisions change
//
// A DB override of a seeded service ALWAYS wins here too — an admin pinning a
// seeded LOW service to HIGH must see HIGH semantics in the booking path.

import { eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { services } from "@/db/schema";
import { serviceIdFromSlug } from "@/db/service-ids";
import {
  classifyServiceWorkflow,
  bookingTypeForMode,
  type ServiceBookingMode,
  type ServiceWorkflowProfile,
  type ServiceWorkflowCategory,
} from "@/db/service-workflow";
import { riskRank, type ServiceRiskLevel } from "@/db/service-risk";
import { resolveRiskProfiles, fetchServiceCategoryChain } from "@/db/catalog";
import { DEFAULT_DEPOSIT_PERCENTAGE } from "@/db/service-deposit";
import { DEPOSIT_REQUIRED_CATEGORY_SLUGS } from "@/db/deposit-policy";

type Db = NodePgDatabase;

const DEPOSIT_CATEGORY_SET: ReadonlySet<string> = new Set(DEPOSIT_REQUIRED_CATEGORY_SLUGS);

const REASON_FA: Record<ServiceWorkflowCategory, string> = {
  appointment: "خدمت وقت‌محور — رزرو در بازه زمانی مشخص",
  consultation: "خدمت مشاوره‌ای — جلسه مشاوره (حضوری یا آنلاین)",
  inspection: "خدمت بازرسی/کارشناسی — بازدید و گزارش کتبی",
  project_meeting: "جلسه پروژه",
  project: "کار پروژه‌ای — تحویل مرحله‌ای در چند جلسه",
  shift: "کار شیفتی — حضور مستمر در محل (پرستاری، نگهبانی)",
  multi_day: "خدمت چندروزه — تور یا اقامت",
  no_booking: "رزرو آنلاین فعال نیست",
};

export interface ResolvedServiceBooking {
  /** Canonical DB row id (svc_…). */
  serviceId: string;
  slug: string;
  /** Subcategory the service belongs to (direct FK on services.category_id). */
  categoryId: string;
  name: string;
  /** Service row + subcategory + top-level category all active. */
  selectable: boolean;
  isActive: boolean;
  /** Engine-ready profile. Risk is fail-closed to MEDIUM — never LOW by accident. */
  profile: ServiceWorkflowProfile;
  /** DB-resolved risk (override → seeded → null fail-closed). */
  risk: ServiceRiskLevel | null;
  riskSource: "override" | "taxonomy" | "none";
  depositRequired: boolean;
  depositPercentage: number;
}

function modesForRisk(rank: number): ServiceBookingMode[] {
  if (rank === 0) return ["direct_booking", "approval_required", "disabled"];
  if (rank === 1) return ["approval_required", "consultation_only", "disabled"];
  return ["approval_required", "disabled"];
}

/**
 * Resolve any service identifier (slug or canonical svc_ id, seeded or
 * DB-native) to its booking profile. Returns null ONLY when no services row
 * exists — every other failure mode is fail-closed, never permissive.
 */
export async function resolveServiceBookingProfile(
  db: Db,
  raw: string | null | undefined
): Promise<ResolvedServiceBooking | null> {
  const rawValue = String(raw ?? "").trim();
  if (!rawValue) return null;

  // Candidate id from a slug; the raw value itself when already canonical.
  let row = (
    await db
      .select({
        id: services.id,
        slug: services.slug,
        name: services.name,
        isActive: services.isActive,
        categoryId: services.categoryId,
      })
      .from(services)
      .where(eq(services.id, serviceIdFromSlug(rawValue)))
      .limit(1)
  )[0];
  if (!row && rawValue.startsWith("svc_")) {
    row = (
      await db
        .select({
          id: services.id,
          slug: services.slug,
          name: services.name,
          isActive: services.isActive,
          categoryId: services.categoryId,
        })
        .from(services)
        .where(eq(services.id, rawValue))
        .limit(1)
    )[0];
  }
  if (!row) {
    const bySlug = await db
      .select({
        id: services.id,
        slug: services.slug,
        name: services.name,
        isActive: services.isActive,
        categoryId: services.categoryId,
      })
      .from(services)
      .where(eq(services.slug, rawValue))
      .limit(1);
    row = bySlug[0];
  }
  if (!row) return null;

  // Walk the category tree so a service inside an inactive subtree (or an
  // inactive 4th-level group) is not bookable — same depth-aware rule as
  // selection. Fail-closed when the chain is broken.
  const chain = await fetchServiceCategoryChain(db, row.categoryId);
  const subSlug = chain.sub?.slug ?? chain.top?.slug ?? "";
  const topSlug = chain.top?.slug ?? "";
  const selectable = row.isActive && chain.fullyActive;

  const riskMap = await resolveRiskProfiles(db, [{ id: row.id, slug: row.slug, name: row.name }]);
  const resolved = riskMap.get(row.id);
  const risk = resolved?.risk ?? null;

  // Fail-closed: an unclassifiable service is treated as MEDIUM for booking
  // purposes — allowed to be booked ONLY with approval, never direct.
  const effectiveRisk: ServiceRiskLevel = risk ?? "MEDIUM";
  const rank = riskRank(effectiveRisk);
  const defaultBookingMode: ServiceBookingMode = effectiveRisk === "LOW" ? "direct_booking" : "approval_required";
  // The workflow classification is derived from the DB row itself (name +
  // category tree) — never from the static seed, so an admin edit to a
  // service's name or category reclassifies it here without a redeploy.
  const defaultServiceCategory: ServiceWorkflowCategory = classifyServiceWorkflow({
    slug: row.slug,
    name: row.name,
    categorySlug: topSlug,
    subcategorySlug: subSlug,
  });

  const depositRequired =
    DEPOSIT_CATEGORY_SET.has(topSlug) || rank >= riskRank("HIGH");

  const profile: ServiceWorkflowProfile = {
    slug: row.slug,
    name: row.name,
    categorySlug: topSlug,
    subcategorySlug: subSlug,
    risk: effectiveRisk,
    defaultServiceCategory,
    defaultBookingMode,
    defaultBookingType: bookingTypeForMode(defaultBookingMode),
    allowedBookingModes: modesForRisk(rank),
    supportsDeposit: depositRequired,
    supportsMilestones: defaultServiceCategory === "project" || defaultServiceCategory === "multi_day",
    requiresScheduling: defaultServiceCategory !== "project" && defaultServiceCategory !== "multi_day",
    reasonFa: REASON_FA[defaultServiceCategory],
  };

  return {
    serviceId: row.id,
    slug: row.slug,
    categoryId: row.categoryId,
    name: row.name,
    selectable,
    isActive: row.isActive,
    profile,
    risk,
    riskSource: resolved?.riskSource ?? "none",
    depositRequired,
    depositPercentage: depositRequired ? DEFAULT_DEPOSIT_PERCENTAGE : 0,
  };
}
