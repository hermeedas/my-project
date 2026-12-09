// ─── SERVICE WORKFLOW PROFILE — derived from the canonical taxonomy ─────────
// "How is this service actually delivered?" — an hourly visit, a consultation,
// an inspection, a multi-week project, a night shift, a multi-day tour.
//
// `service_booking_configs.service_category` and `.booking_mode` already model
// this, and `bookings` stores both — but NOTHING ever wrote them. They kept
// their column defaults (`appointment` / `direct_booking`) for all 901 services,
// and `POST /api/bookings` accepted both **from the request body** as a
// fallback, so a caller could attempt to downgrade `approval_required` to
// `direct_booking` for a service the platform had never classified.
//
// This module gives those columns a SERVER-DERIVED default, using the same
// audited technique as `service-risk.ts`: category base + precise Persian name
// patterns + first match wins. It derives from `taxonomy.ts` and never adds a
// service list.
//
// Pattern discipline (the traps this file must not fall into, all verified
// against the 901 taxonomy names):
//   • «تور» is a substring of «موتور» → tour patterns are anchored
//     (`(?:^|\s)تور(?:\s|$)`) and scoped to the tourism category, so
//     «سرویس موتورخانه», «تعمیر موتور خودرو» and «پیک موتوری» stay appointments.
//   • «ساخت» is a substring of «ساختمان» → build patterns require a following
//     space, so «نقاشی ساختمان» is only a project because it is listed
//     explicitly, not by accident.
//   • «نگهداری» covers both childcare AND pool maintenance → shift patterns are
//     scoped to health-care / pet-care / cleaning, so «سرویس و نگهداری استخر»
//     stays an appointment.
//   • «مراقبت» covers «مراقبت آزمون آنلاین» → scoped the same way.
//
// The distribution this produces (asserted in `service-workflow.test.ts`):
//   appointment 751 · project 58 · consultation 48 · multi_day 18 · shift 17 ·
//   inspection 9  = 901.
//
// SECURITY CONTRACT: `deriveWorkflowProfile()` is the only source of these
// values. A specialist may override within `allowedBookingModes`; a customer
// may never dictate any of it. Same contract as `assertNoClientPaymentAuthority`
// for payment mode.

import { ALL_SPECIALTIES, CATEGORY_BY_SLUG, serviceSlugFromId, type FlatSpecialty } from "./taxonomy";
import { getServiceRiskProfile, riskRank, type ServiceRiskLevel } from "./service-risk";
import { shouldRequireDepositForService } from "./service-deposit";

/** Every value of the `booking_service_category` enum (after migration 0032). */
export type ServiceWorkflowCategory =
  | "appointment"
  | "consultation"
  | "inspection"
  | "project_meeting"
  | "project"
  | "shift"
  | "multi_day"
  | "no_booking";

/** Every value of the `booking_mode` enum. */
export type ServiceBookingMode =
  | "direct_booking"
  | "approval_required"
  | "consultation_only"
  | "disabled";

/** Every value of the `booking_type` enum. */
export type ServiceBookingType = "direct" | "approval_required" | "no_booking";

// ── Runtime mirrors of the unions above ─────────────────────────────────────
// Derived with `satisfies`, so TypeScript fails the build if a value is added to
// a union and not here (or vice versa). Validators, the migration test and the
// Phase 2 capability registry all need to ask "is this a real enum member?" at
// runtime, and a second hand-written list is exactly the drift this module
// exists to prevent.

/** Runtime list of every `booking_service_category` value. */
export const SERVICE_WORKFLOW_CATEGORIES = [
  "appointment",
  "consultation",
  "inspection",
  "project_meeting",
  "project",
  "shift",
  "multi_day",
  "no_booking",
] as const satisfies readonly ServiceWorkflowCategory[];

/** Runtime list of every `booking_mode` value. */
export const SERVICE_BOOKING_MODES = [
  "direct_booking",
  "approval_required",
  "consultation_only",
  "disabled",
] as const satisfies readonly ServiceBookingMode[];

/** Runtime list of every `booking_type` value. */
export const SERVICE_BOOKING_TYPES = [
  "direct",
  "approval_required",
  "no_booking",
] as const satisfies readonly ServiceBookingType[];

/** Is `value` one of the persisted service-category enum members? */
export function isServiceWorkflowCategory(value: unknown): value is ServiceWorkflowCategory {
  return typeof value === "string" &&
    (SERVICE_WORKFLOW_CATEGORIES as readonly string[]).includes(value);
}

/** Is `value` one of the persisted booking-mode enum members? */
export function isServiceBookingMode(value: unknown): value is ServiceBookingMode {
  return typeof value === "string" &&
    (SERVICE_BOOKING_MODES as readonly string[]).includes(value);
}

export interface ServiceWorkflowProfile {
  slug: string;
  name: string;
  categorySlug: string;
  subcategorySlug: string;
  risk: ServiceRiskLevel;
  /** Server-derived workflow category — the column's new default. */
  defaultServiceCategory: ServiceWorkflowCategory;
  /** Server-derived booking mode — never `direct_booking` above LOW risk. */
  defaultBookingMode: ServiceBookingMode;
  /** Server-derived booking type, consistent with `defaultBookingMode`. */
  defaultBookingType: ServiceBookingType;
  /** The modes a SPECIALIST may switch to. A client may never pick from these. */
  allowedBookingModes: ServiceBookingMode[];
  /** Deposit default, from the taxonomy-derived deposit policy. */
  supportsDeposit: boolean;
  /** True for deliverable/phased work (project, multi_day). */
  supportsMilestones: boolean;
  /** True when the service is sold as a time slot rather than a deliverable. */
  requiresScheduling: boolean;
  /** Persian justification, for the specialist UI and audit logs. */
  reasonFa: string;
}

// ── Workflow classification rules ───────────────────────────────────────────

const INSPECTION_NAME =
  /نشت‌یابی|نشت يابي|نشت‌يابي|عیب‌یابی|عیب یابی|دیاگ|کارشناسی|ارزیابی|بازرسی/;

const CONSULTATION_NAME =
  /مشاوره|مشاور |وکالت|وکیل|رژیم|تغذیه|روانشناس|روان‌شناس/;

/** Continuous on-site care of a person or animal — sold by the shift. */
const SHIFT_CARE_NAME =
  /پرستار|پرستاری|نگهداری کودک|نگهداری نوزاد|مراقبت از|همراه بیمار|شبانه روزی|شبانه‌روزی/;
const SHIFT_CARE_CATEGORIES = new Set(["health-care", "pet-care", "cleaning"]);

/** Guarding / protection — sold by the shift. */
const SHIFT_GUARD_NAME = /نگهبانی|نگهبان|حراست|بادیگارد|حفاظت/;
const SHIFT_GUARD_CATEGORIES = new Set(["security"]);

/** Trips and tours — multi-day by nature. Anchored so «موتور» never matches. */
const MULTI_DAY_NAME = /(?:^|\s)تور(?:\s|$)|گردشگری|اردو|بوم گردی|بوم‌گردی|طبیعت گردی/;
const MULTI_DAY_CATEGORIES = new Set(["tourism"]);

/** Deliverable-based work: scoped, quoted, multi-session. */
const PROJECT_DIGITAL_NAME =
  /طراحی سایت|برنامه‌نویسی|برنامه نویسی|توسعه|طراحی رابط|ساخت ربات|طراحی فروشگاه|طراحی دیتابیس|طراحی اپ|وردپرس|API/;
const PROJECT_BUILDING_NAME =
  /بازسازی|تخریب|(?:^|\s)ساخت\s|فونداسیون|سوله|استخر و سونا|داربست|نمای ساختمان|نماسازی|نقاشی ساختمان|وال پست|دیوار حائل/;
const PROJECT_INDUSTRIAL_NAME = /(?:^|\s)ساخت\s|قالب سازی|احداث/;
/** Every design/art specialty is a deliverable, not a visit. */
const PROJECT_WHOLE_CATEGORIES = new Set(["design-art"]);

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

/**
 * Classifies one specialty. Deterministic, first match wins — the same shape as
 * `classifyServiceRisk()`, so the two derivations read alike and stay auditable.
 */
export interface WorkflowClassifiable {
  slug: string;
  name: string;
  categorySlug: string;
  subcategorySlug: string;
}

export function classifyServiceWorkflow(s: WorkflowClassifiable): ServiceWorkflowCategory {
  const cat = s.categorySlug;
  const name = s.name;

  if (INSPECTION_NAME.test(name)) return "inspection";
  if (CONSULTATION_NAME.test(name)) return "consultation";
  if (SHIFT_CARE_CATEGORIES.has(cat) && SHIFT_CARE_NAME.test(name)) return "shift";
  if (SHIFT_GUARD_CATEGORIES.has(cat) && SHIFT_GUARD_NAME.test(name)) return "shift";
  if (MULTI_DAY_CATEGORIES.has(cat) && MULTI_DAY_NAME.test(name)) return "multi_day";
  if (PROJECT_WHOLE_CATEGORIES.has(cat)) return "project";
  if (cat === "digital" && PROJECT_DIGITAL_NAME.test(name)) return "project";
  if (cat === "building-repair" && PROJECT_BUILDING_NAME.test(name)) return "project";
  if (cat === "industrial" && PROJECT_INDUSTRIAL_NAME.test(name)) return "project";

  return "appointment";
}

/** Booking mode from risk: only LOW-risk services may ever default to direct. */
function bookingModeForRisk(risk: ServiceRiskLevel): ServiceBookingMode {
  return risk === "LOW" ? "direct_booking" : "approval_required";
}

/**
 * The modes a SPECIALIST may switch this service to. Risk narrows the set — a
 * MEDIUM+ service can never be flipped to `direct_booking` by anyone. Turning a
 * service off (`disabled`) is always allowed.
 */
function allowedModesForRisk(risk: ServiceRiskLevel): ServiceBookingMode[] {
  const rank = riskRank(risk);
  if (rank === 0) return ["direct_booking", "approval_required", "disabled"];
  if (rank === 1) return ["approval_required", "consultation_only", "disabled"];
  return ["approval_required", "disabled"];
}

/** Maps a booking mode onto the `booking_type` column. Exported so every write
 *  path derives the type instead of accepting it from a client. */
export function bookingTypeForMode(mode: ServiceBookingMode): ServiceBookingType {
  if (mode === "direct_booking") return "direct";
  if (mode === "disabled") return "no_booking";
  return "approval_required";
}

/** Build the full profile for one specialty. */
function buildProfile(s: FlatSpecialty): ServiceWorkflowProfile {
  const risk = getServiceRiskProfile(s.slug);
  const riskLevel: ServiceRiskLevel = risk?.risk ?? "MEDIUM";
  const workflow = classifyServiceWorkflow(s);
  const defaultBookingMode = bookingModeForRisk(riskLevel);
  return {
    slug: s.slug,
    name: s.name,
    categorySlug: s.categorySlug,
    subcategorySlug: s.subcategorySlug,
    risk: riskLevel,
    defaultServiceCategory: workflow,
    defaultBookingMode,
    defaultBookingType: bookingTypeForMode(defaultBookingMode),
    allowedBookingModes: allowedModesForRisk(riskLevel),
    supportsDeposit: shouldRequireDepositForService(s.slug),
    supportsMilestones: workflow === "project" || workflow === "multi_day",
    // Projects and multi-day tours are sold as a scoped deliverable with a start
    // date, not as one of the specialist's daily slots.
    requiresScheduling: workflow !== "project" && workflow !== "multi_day",
    reasonFa: REASON_FA[workflow],
  };
}

/** Workflow profile for every specialty — built once from the canonical taxonomy. */
export const SERVICE_WORKFLOW_PROFILES: ServiceWorkflowProfile[] =
  ALL_SPECIALTIES.map(buildProfile);

/** Slug → workflow profile lookup (O(1)). */
export const WORKFLOW_BY_SLUG: Map<string, ServiceWorkflowProfile> = new Map(
  SERVICE_WORKFLOW_PROFILES.map((p) => [p.slug, p])
);

/** Accepts a taxonomy slug (`ac-repair`) or a service id (`svc_ac_repair`). */
export function deriveWorkflowProfile(slugOrServiceId: string | null | undefined): ServiceWorkflowProfile | null {
  if (!slugOrServiceId) return null;
  const slug = serviceSlugFromId(slugOrServiceId) ?? slugOrServiceId;
  return WORKFLOW_BY_SLUG.get(slug) ?? null;
}

/**
 * The workflow category to persist for a service. Unknown services fall back to
 * `no_booking` — fail-closed: a service the platform cannot classify must not
 * silently become a directly-bookable appointment.
 */
export function deriveServiceCategory(slugOrServiceId: string | null | undefined): ServiceWorkflowCategory {
  return deriveWorkflowProfile(slugOrServiceId)?.defaultServiceCategory ?? "no_booking";
}

/**
 * Is `requested` a mode this specialist is allowed to set for this service?
 * Used by the config write path so an override can never widen the risk-derived
 * allow-list.
 */
export function isAllowedBookingMode(
  slugOrServiceId: string | null | undefined,
  requested: string | null | undefined
): boolean {
  const profile = deriveWorkflowProfile(slugOrServiceId);
  if (!profile || typeof requested !== "string") return false;
  return (profile.allowedBookingModes as string[]).includes(requested);
}

/** Distribution across the 901 specialties — asserted by the workflow test. */
export const WORKFLOW_STATS: Record<ServiceWorkflowCategory, number> = SERVICE_WORKFLOW_PROFILES.reduce(
  (acc, p) => {
    acc[p.defaultServiceCategory] = (acc[p.defaultServiceCategory] ?? 0) + 1;
    return acc;
  },
  {
    appointment: 0,
    consultation: 0,
    inspection: 0,
    project_meeting: 0,
    project: 0,
    shift: 0,
    multi_day: 0,
    no_booking: 0,
  } as Record<ServiceWorkflowCategory, number>
);

// Fail fast at import time: every category referenced by a rule must be real.
for (const set of [SHIFT_CARE_CATEGORIES, SHIFT_GUARD_CATEGORIES, MULTI_DAY_CATEGORIES, PROJECT_WHOLE_CATEGORIES]) {
  for (const slug of set) {
    if (!CATEGORY_BY_SLUG.has(slug)) {
      throw new Error(
        `[service-workflow] "${slug}" is not a canonical taxonomy category slug — ` +
          `workflow derivation must come from src/db/taxonomy.ts.`
      );
    }
  }
}

/** Human-readable Persian label for a workflow category. */
export function workflowLabelFa(category: ServiceWorkflowCategory): string {
  switch (category) {
    case "appointment":
      return "وقت ملاقات";
    case "consultation":
      return "جلسه مشاوره";
    case "inspection":
      return "بازدید و کارشناسی";
    case "project_meeting":
      return "جلسه پروژه";
    case "project":
      return "پروژه‌ای (تحویل مرحله‌ای)";
    case "shift":
      return "شیفتی (حضور مستمر)";
    case "multi_day":
      return "چندروزه";
    case "no_booking":
      return "بدون رزرو آنلاین";
  }
}
