// ─── CAPABILITY REGISTRY — the ONE map of "what may this specialist do?" ─────
// Phase 2 of the specialist capability engine
// (docs/specialist-capability-engine-forensic-audit.md §G.2, §H-12, §I).
//
// WHY THIS FILE EXISTS
//   Before it, "is this specialist allowed to X?" was answered in ~20 places by
//   ~5 different ladders: `verification_status` string compares, `verification_level`,
//   `deriveIdentityLevel`, `getSpecialistPermissionLevel`, and per-page ad-hoc
//   checks. Two of ~20 specialist action endpoints actually enforced anything
//   (§D.5, F-13). Every UI lock added on top of that is a false sense of
//   security, because the server never agreed with it.
//
//   This registry is the single authority. Each capability maps to EXACTLY ONE
//   resolver gate, and that gate is delegated to the engine that already owns
//   the question — it is never re-implemented here:
//
//     identity        → deriveIdentityState / isIdentityApproved  (core/trust/identityStatus)
//     eligibility     → getServiceEligibility                     (core/trust/qualification)
//     booking tier    → getSpecialistPermissionLevel              (core/booking/permissionSystem)
//     prerequisites   → getServiceRequirementsWithRisk / evaluateRequirements (db/service-requirements; risk from DB)
//     workflow scope  → persisted service_booking_configs (DB; gap-filled from DB rows)
//     rollout         → evaluateFeatureFlag                       (core/config/feature-flags)
//
// WHY CODE, NOT A DB TABLE (§H-12)
//   Keeping it in code makes it type-safe, exhaustively checkable, and
//   drift-testable exactly like the RBAC registry. A DB table of capabilities
//   could desync from the engines that answer the questions, and an editable
//   capability matrix is an editable privilege matrix. Admin-tunable *knobs*
//   (thresholds) stay in system_settings; the *structure* stays here.
//
// SCOPE NOTE (approved)
//   Rows 18 (`contracts`) and 19 (`reviews`) from §G.2 are deliberately NOT
//   registered: they are new modules with no page and no API today, and the
//   approved scope gates only what already exists. Adding them later is a
//   one-line registry entry plus a page — not a redesign.
//
// SECURITY CONTRACT (§I.3)
//   1. `hidden` in the UI NEVER implies permitted. A hidden capability's
//      endpoints must still 403 — see requireCapability.ts.
//   2. `enabled` derives ONLY from server-resolved DB state. No client input,
//      no URL param, no caller-supplied serviceId can raise a state.
//   3. Every `locked` state carries {code, reasonFa, prerequisites, nextAction}.
//      A locked state with no next action is a bug, and the resolver + test
//      suite treat it as one: a lock the specialist cannot act on is a
//      dead-end, and dead-ends lose the conversion.
// ─────────────────────────────────────────────────────────────────────────────

import type { ServiceWorkflowCategory } from "@/db/service-workflow";

// ─── Keys ───────────────────────────────────────────────────────────────────

/**
 * The fixed capability enum. §G.2 rows 1–17 and 20.
 *
 * Fixed on purpose: a capability is a privilege surface, so the set must be
 * reviewable in one place and change only in code review. `isValidCapabilityKey`
 * rejects anything else, so a typo in a route becomes a 403 rather than a
 * silently-ungated endpoint.
 */
export const CAPABILITY_KEYS = [
  // ── baseline: enabled at registration (§G.2 rows 1–10, 16) ─────────────
  "profile",
  "messages",
  "notifications",
  "opportunities",
  "services",
  "qualifications",
  "documents",
  "portfolio",
  "analytics",
  "support",
  "wallet",
  // ── gated ──────────────────────────────────────────────────────────────
  "offers", // 11 — service-scoped (eligibility per service)
  "jobs", // 12 — service-scoped, re-checked at every transition
  "pricing", // 13 — identity approved
  "calendar", // 14 — tier-scoped (booking ladder)
  "booking", // 15 — tier-scoped + eligibility + config
  "payout", // 17 — identity approved AND an approved bank card
  // ── workflow-scoped (§G.2 row 20) ──────────────────────────────────────
  "service_workflow",
] as const;

export type CapabilityKey = (typeof CAPABILITY_KEYS)[number];

export function isValidCapabilityKey(value: unknown): value is CapabilityKey {
  return typeof value === "string" && (CAPABILITY_KEYS as readonly string[]).includes(value);
}

// ─── Vocabulary ─────────────────────────────────────────────────────────────

/** The three render/enforcement states (§G.4). */
export type CapabilityStatus = "enabled" | "locked" | "hidden";

/**
 * Why a capability is in its state. Reuses the existing `EligibilityCode`
 * spellings verbatim where an eligibility gate answers the question, so an
 * offer rejection and a capability lock say the same thing about the same fact.
 */
export type CapabilityCode =
  | "OK"
  // hidden
  | "ROLE_MISMATCH"
  | "FEATURE_DISABLED"
  | "NOT_APPLICABLE"
  // locked — account
  | "ACCOUNT_BLOCKED"
  // locked — identity
  | "VERIFICATION_REQUIRED"
  // locked — service eligibility (existing EligibilityCode spellings)
  | "QUALIFICATION_REQUIRED"
  | "QUALIFICATION_SUSPENDED"
  | "LICENSE_REQUIRED"
  | "LICENSE_EXPIRED"
  // locked — tier
  | "TIER_REQUIRED"
  | "BOOKING_DISABLED_BY_SYSTEM"
  // locked — resource
  | "BANK_CARD_REQUIRED";

/**
 * Which single gate owns the decision. This is the fix for F-6: a capability
 * has exactly one authority, so two ladders can never disagree about it.
 */
export type CapabilityScope =
  /** No gate beyond the session role — enabled at registration. */
  | "baseline"
  /** Decided by `getServiceEligibility` for at least one claimed service. */
  | "service"
  /** Decided by `getSpecialistPermissionLevel` (the one booking ladder). */
  | "tier"
  /** Decided by identity plus a separate owned resource (bank card). */
  | "resource"
  /** Decided by whether any claimed service uses this workflow at all. */
  | "workflow";

export interface CapabilityDefinition {
  readonly key: CapabilityKey;
  readonly scope: CapabilityScope;
  /** Persian, specialist-facing. */
  readonly labelFa: string;
  readonly descriptionFa: string;
  /** The page this capability renders. Null = no dedicated page (in-profile). */
  readonly href: string | null;
  /** Baseline capabilities are enabled at registration (§G.2 rows 1–10, 16). */
  readonly baseline: boolean;
  /** Requires `identityState === "approved"`. */
  readonly requiresIdentity?: boolean;
  /** Requires a booking tier above `new`. */
  readonly requiresTier?: boolean;
  /** Requires at least one bank card with an approved verification status. */
  readonly requiresApprovedBankCard?: boolean;
  /** Requires at least one claimed service whose eligibility is OK. */
  readonly requiresEligibleService?: boolean;
  /**
   * For `service_workflow`: the workflow categories this capability applies to.
   * A specialist with only appointment services never sees the milestone
   * workflow — and hitting its endpoint directly is still a 403 (§I.3.1).
   */
  readonly appliesToWorkflows?: readonly ServiceWorkflowCategory[];
  /** Feature flag that must be on, else the capability is hidden (§I.1 step 2). */
  readonly featureFlag?: string;
}

// ─── The registry ───────────────────────────────────────────────────────────

export const CAPABILITY_REGISTRY: readonly CapabilityDefinition[] = [
  // ── Baseline: a brand-new specialist can do all of these. This is what makes
  //    onboarding a ladder rather than a wall — there is always something to do.
  {
    key: "profile",
    scope: "baseline",
    labelFa: "پروفایل متخصص",
    descriptionFa: "ویرایش اطلاعات فردی، معرفی و مهارت‌ها",
    href: "/specialist/profile",
    baseline: true,
  },
  {
    key: "messages",
    scope: "baseline",
    labelFa: "پیام‌ها",
    descriptionFa: "گفتگو با مشتریان و پشتیبانی",
    href: "/chat",
    baseline: true,
  },
  {
    key: "notifications",
    scope: "baseline",
    labelFa: "اعلان‌ها",
    descriptionFa: "رویدادها و هشدارهای حساب کاربری",
    href: "/notifications",
    baseline: true,
  },
  {
    key: "opportunities",
    scope: "baseline",
    labelFa: "فرصت‌های کاری",
    descriptionFa: "مشاهده درخواست‌های ثبت‌شده مشتریان",
    href: "/specialist/opportunities",
    baseline: true,
  },
  {
    key: "services",
    scope: "baseline",
    labelFa: "انتخاب خدمات",
    descriptionFa: "افزودن و پیکربندی خدماتی که ارائه می‌دهید",
    href: "/specialist/services",
    baseline: true,
  },
  {
    key: "qualifications",
    scope: "baseline",
    labelFa: "تاییدیه‌های خدمت",
    descriptionFa: "مشاهده وضعیت تاییدیه هر خدمت و مدارک لازم",
    href: "/specialist/qualifications",
    baseline: true,
  },
  {
    key: "documents",
    scope: "baseline",
    labelFa: "بارگذاری مدارک",
    descriptionFa: "ارسال مدارک هویت و پروانه کسب برای بررسی",
    href: "/specialist/verification",
    baseline: true,
  },
  {
    key: "portfolio",
    scope: "baseline",
    labelFa: "نمونه‌کارها",
    descriptionFa: "افزودن نمونه کار و تصویر پروژه‌های انجام‌شده",
    href: "/specialist/profile",
    baseline: true,
  },
  {
    key: "analytics",
    scope: "baseline",
    labelFa: "تحلیل و اعتبار",
    descriptionFa: "امتیاز اعتماد، آمار عملکرد و گزارش پروفایل",
    href: "/specialist/trust",
    baseline: true,
  },
  {
    key: "support",
    scope: "baseline",
    labelFa: "پشتیبانی",
    descriptionFa: "ثبت و پیگیری تیکت پشتیبانی",
    href: "/support",
    baseline: true,
  },
  {
    key: "wallet",
    scope: "baseline",
    labelFa: "کیف پول و درآمد",
    descriptionFa: "مشاهده درآمد، تراکنش‌ها و موجودی (فقط خواندنی)",
    href: "/specialist/earnings",
    baseline: true,
  },

  // ── Service-scoped: the eligibility engine already owns this question.
  {
    key: "offers",
    scope: "service",
    labelFa: "ارسال پیشنهاد",
    descriptionFa: "ثبت قیمت و پیشنهاد روی درخواست‌های مشتریان",
    href: "/specialist/offers",
    baseline: false,
    requiresIdentity: true,
    requiresEligibleService: true,
  },
  {
    key: "jobs",
    scope: "service",
    labelFa: "اجرای کار",
    descriptionFa: "شروع، پیشبرد و تکمیل پروژه‌های در دست اجرا",
    href: "/specialist/projects",
    baseline: false,
    requiresIdentity: true,
    requiresEligibleService: true,
  },
  {
    key: "pricing",
    scope: "service",
    labelFa: "تنظیم قیمت خدمات",
    descriptionFa: "تعیین قیمت و تعرفه برای هر خدمت",
    href: "/specialist/services",
    baseline: false,
    requiresIdentity: true,
  },

  // ── Tier-scoped: ONE ladder (getSpecialistPermissionLevel) owns both.
  {
    key: "calendar",
    scope: "tier",
    labelFa: "تقویم و زمان‌بندی",
    descriptionFa: "تنظیم ساعات کاری و بازه‌های قابل رزرو",
    href: "/specialist/booking",
    baseline: false,
    requiresIdentity: true,
    requiresTier: true,
  },
  {
    key: "booking",
    scope: "tier",
    labelFa: "پذیرش رزرو",
    descriptionFa: "دریافت، تایید و مدیریت رزروهای مشتریان",
    href: "/specialist/bookings",
    baseline: false,
    requiresIdentity: true,
    requiresTier: true,
    requiresEligibleService: true,
  },

  // ── Resource-scoped: identity AND an owned, approved resource.
  {
    key: "payout",
    scope: "resource",
    labelFa: "برداشت وجه",
    descriptionFa: "انتقال درآمد به حساب بانکی تاییدشده",
    href: "/specialist/bank-cards",
    baseline: false,
    requiresIdentity: true,
    requiresApprovedBankCard: true,
  },

  // ── Workflow-scoped (§G.2 row 20): milestones only exist for project and
  //    multi-day work, so a specialist with only appointment services never
  //    sees this module — and hitting it directly is still refused.
  {
    key: "service_workflow",
    scope: "workflow",
    labelFa: "گردش کار پروژه‌ای",
    descriptionFa: "تعریف مرحله، پیشرفت و تسویه پروژه‌های بلندمدت",
    href: "/specialist/projects",
    baseline: false,
    requiresIdentity: true,
    requiresEligibleService: true,
    appliesToWorkflows: ["project", "multi_day"],
  },
];

/** Key → definition lookup (built once). */
export const CAPABILITY_BY_KEY: ReadonlyMap<CapabilityKey, CapabilityDefinition> = new Map(
  CAPABILITY_REGISTRY.map((definition) => [definition.key, definition])
);

export function getCapabilityDefinition(key: CapabilityKey): CapabilityDefinition {
  // Non-optional return: the registry is exhaustive over CAPABILITY_KEYS, and
  // the suite asserts that, so a lookup cannot miss.
  const definition = CAPABILITY_BY_KEY.get(key);
  if (!definition) {
    throw new Error(`[capabilities] unregistered capability key: ${String(key)}`);
  }
  return definition;
}

// ─── Where to send a specialist to unlock something ─────────────────────────

/**
 * The single next action per lock code. A locked capability without a way out
 * is a dead-end (§I.3.3), so every non-OK code maps to a page.
 */
export const NEXT_ACTION_FOR_CODE: Readonly<
  Record<Exclude<CapabilityCode, "OK">, { labelFa: string; href: string }>
> = {
  ROLE_MISMATCH: { labelFa: "ورود با حساب متخصص", href: "/register?role=specialist" },
  FEATURE_DISABLED: { labelFa: "بازگشت به داشبورد", href: "/specialist/dashboard" },
  NOT_APPLICABLE: { labelFa: "افزودن خدمت مرتبط", href: "/specialist/services" },
  ACCOUNT_BLOCKED: { labelFa: "تماس با پشتیبانی", href: "/support" },
  VERIFICATION_REQUIRED: { labelFa: "تکمیل احراز هویت", href: "/specialist/verification" },
  QUALIFICATION_REQUIRED: { labelFa: "ثبت تاییدیه خدمت", href: "/specialist/qualifications" },
  QUALIFICATION_SUSPENDED: { labelFa: "پیگیری وضعیت تاییدیه", href: "/specialist/qualifications" },
  LICENSE_REQUIRED: { labelFa: "بارگذاری پروانه کسب", href: "/specialist/verification" },
  LICENSE_EXPIRED: { labelFa: "به‌روزرسانی پروانه کسب", href: "/specialist/verification" },
  TIER_REQUIRED: { labelFa: "ارتقای سطح متخصص", href: "/specialist/trust" },
  BOOKING_DISABLED_BY_SYSTEM: { labelFa: "بررسی سیاست‌های رزرو", href: "/specialist/trust" },
  BANK_CARD_REQUIRED: { labelFa: "افزودن حساب بانکی", href: "/specialist/bank-cards" },
};

/** Persian explanation of a lock code — shown on the locked module itself. */
export const CODE_REASON_FA: Readonly<Record<CapabilityCode, string>> = {
  OK: "فعال",
  ROLE_MISMATCH: "این بخش فقط برای حساب متخصص در دسترس است",
  FEATURE_DISABLED: "این قابلیت در حال حاضر غیرفعال است",
  NOT_APPLICABLE: "برای خدمات انتخابی شما کاربرد ندارد",
  ACCOUNT_BLOCKED: "حساب کاربری شما موقتا محدود شده است",
  VERIFICATION_REQUIRED: "ابتدا باید هویت شما تایید شود",
  QUALIFICATION_REQUIRED: "تاییدیه این خدمت هنوز صادر نشده است",
  QUALIFICATION_SUSPENDED: "تاییدیه این خدمت موقتا تعلیق شده است",
  LICENSE_REQUIRED: "برای این خدمت مجوز قانونی لازم است",
  LICENSE_EXPIRED: "اعتبار مجوز این خدمت به پایان رسیده است",
  TIER_REQUIRED: "برای فعال‌سازی رزرو باید به سطح تاییدشده برسید",
  BOOKING_DISABLED_BY_SYSTEM: "رزرو به دلیل سیاست عدم‌حضور غیرفعال شده است",
  BANK_CARD_REQUIRED: "برای برداشت وجه به یک حساب بانکی تاییدشده نیاز دارید",
};
