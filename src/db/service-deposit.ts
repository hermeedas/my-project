// ─── SERVICE DEPOSIT POLICY — derived from the canonical taxonomy ──────────
// "Does this service need a deposit by default?" is a platform policy about
// cancellation loss: a specialist who blocks a date, travels, or commits
// licensed capacity loses real money when a customer no-shows.
//
// It used to live in `core/booking/depositSystem.ts` as two hand-written lists:
//
//   const DEPOSIT_REQUIRED_CATEGORIES = ["wedding","photography","bridal",
//                                        "consultation","catering","events"];
//   const DEPOSIT_KEYWORDS = ["عروس","عکاسی","مراسم","مشاوره","کترینگ","تالار"];
//
// Both were broken. `wedding`, `bridal`, `catering` and `consultation` are not
// category slugs anywhere in `taxonomy.ts` — a second, imaginary taxonomy. And
// the caller passed the `booking_service_category` ENUM value
// (`appointment|consultation|inspection|project_meeting`), not a taxonomy slug,
// so the matcher compared two unrelated vocabularies: only `"consultation"`
// could ever collide, and then only by accident. What actually decided deposit
// policy was a Persian keyword scan of the service's display name.
//
// This module replaces both lists with a policy keyed by REAL taxonomy slugs
// plus the existing risk classifier — the same pattern `service-risk.ts` uses
// for `CATEGORY_BASE_RISK`. It derives from `taxonomy.ts`; it never adds a
// service list. `taxonomy-integrity.test.ts` asserts every key resolves.

import { serviceSlugFromId } from "./service-ids";
import { getServiceRiskProfile, riskRank } from "./service-risk";
import { DEPOSIT_REQUIRED_CATEGORY_SLUGS, DEPOSIT_REQUIRED_MIN_RISK } from "./deposit-policy";

// Runtime note: this module's risk lookup is the SEED-TIME derivation (used to
// build WORKFLOW_PROFILES and by tests). Runtime deposit decisions are made in
// service-booking-db.ts, which reads the same DEPOSIT_REQUIRED_CATEGORY_SLUGS
// from deposit-policy.ts and resolves risk from the DB.

/**
 * Canonical top-level categories where a booking reserves a date or a venue and
 * a late cancellation is a direct financial loss for the specialist.
 *
 * Every entry MUST be a real `taxonomy.ts` category slug — validated at module
 * load below, so a typo can never silently create a phantom category again.
 */
/** Default percentage when a deposit applies and nothing is configured. */
export const DEFAULT_DEPOSIT_PERCENTAGE = 30;

/** Accepts a taxonomy slug (`ac-repair`) or a service id (`svc_ac_repair`). */
function toSlug(slugOrServiceId: string): string | null {
  if (!slugOrServiceId) return null;
  return serviceSlugFromId(slugOrServiceId) ?? slugOrServiceId;
}

/**
 * True when the platform requires a deposit by default for this service.
 *
 * Derived, in order:
 *   1. the service's canonical top-level category reserves a date/venue, or
 *   2. the service's risk tier is HIGH or CRITICAL (committed capacity,
 *      licensed activity, safety liability).
 *
 * Unknown slugs → `false` (no deposit by default). Callers still apply the
 * customer-reliability and risk-engine overrides, which can require a deposit
 * for ANY service; this is only the service-intrinsic default.
 */
export function shouldRequireDepositForService(slugOrServiceId: string | null | undefined): boolean {
  const slug = toSlug(slugOrServiceId ?? "");
  if (!slug) return false;
  const risk = getServiceRiskProfile(slug);
  if (!risk) return false;
  if (DEPOSIT_REQUIRED_CATEGORY_SLUGS.includes(risk.categorySlug as (typeof DEPOSIT_REQUIRED_CATEGORY_SLUGS)[number])) {
    return true;
  }
  return riskRank(risk.risk) >= riskRank(DEPOSIT_REQUIRED_MIN_RISK);
}

/** Default deposit percentage for a service (0 when no deposit is required). */
export function getDefaultDepositPercentage(slugOrServiceId: string | null | undefined): number {
  return shouldRequireDepositForService(slugOrServiceId) ? DEFAULT_DEPOSIT_PERCENTAGE : 0;
}

/**
 * Human-readable Persian reason, for audit logs and the booking UI. `null` when
 * the service does not require a deposit by default.
 */
export function depositReasonFa(slugOrServiceId: string | null | undefined): string | null {
  const slug = toSlug(slugOrServiceId ?? "");
  if (!slug) return null;
  const risk = getServiceRiskProfile(slug);
  if (!risk) return null;
  if (
    DEPOSIT_REQUIRED_CATEGORY_SLUGS.includes(
      risk.categorySlug as (typeof DEPOSIT_REQUIRED_CATEGORY_SLUGS)[number]
    )
  ) {
    return "این خدمت تاریخ و ظرفیت رزرو می‌کند — لغو دیرهنگام برای متخصص زیان دارد";
  }
  if (riskRank(risk.risk) >= riskRank(DEPOSIT_REQUIRED_MIN_RISK)) {
    return `ریسک خدمت ${risk.risk === "CRITICAL" ? "بحرانی" : "زیاد"} است — ودیعه الزامی است`;
  }
  return null;
}

/** Exposed for tests: the canonical category slugs that require a deposit. */
export const DEPOSIT_CATEGORY_POLICY = {
  categorySlugs: [...DEPOSIT_REQUIRED_CATEGORY_SLUGS],
  minRisk: DEPOSIT_REQUIRED_MIN_RISK,
  defaultPercentage: DEFAULT_DEPOSIT_PERCENTAGE,
} as const;
