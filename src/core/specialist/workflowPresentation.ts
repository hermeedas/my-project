// ─── WORKFLOW PRESENTATION FACTS (Phase 4) ──────────────────────────────────
// Per-workflow-category facts for the specialist UI, DERIVED from the existing
// source of truth rather than restated.
//
// The rule this file exists to obey: `src/db/service-workflow.ts` already
// classifies every service in the canonical taxonomy into one of eight workflow
// categories and already knows, per service, whether the work is milestone-based,
// needs scheduling, supports a deposit, and which booking modes a specialist may
// switch to.
//
// A dashboard that re-declared "project work has milestones" would be a SECOND
// source of truth and would drift the first time a service was reclassified. So
// this module aggregates the existing profiles into one row per category and
// exports nothing that cannot be recomputed from them.
//
// Pure: no DB, no I/O, no client input. Deterministic module-load-time work.
//
// TEMPORARY COMPATIBILITY (documented, with a removal path): the aggregates
// below (allowedBookingModes union, supportsMilestones/requiresScheduling/
// supportsDeposit ANY) describe the workflow MODEL, not any specialist —
// enforcement lives in the DB-aware booking resolver and the capability
// resolver (both seed-free). `WORKFLOW_STATS` (a static seed count) was
// dropped from the panel deliberately: the live DB catalog may differ from
// the seed, and a stale "reference catalog" count must never be presented as
// catalog truth.

import {
  SERVICE_BOOKING_MODES,
  SERVICE_WORKFLOW_CATEGORIES,
  SERVICE_WORKFLOW_PROFILES,
  workflowLabelFa,
  type ServiceBookingMode,
  type ServiceWorkflowCategory,
} from "@/db/service-workflow";

/** The booking-mode label a specialist sees. Mirrors the persisted enum. */
export const BOOKING_MODE_LABEL_FA: Record<ServiceBookingMode, string> = {
  direct_booking: "رزرو مستقیم",
  approval_required: "نیازمند تایید شما",
  consultation_only: "فقط جلسه مشاوره",
  disabled: "بدون رزرو آنلاین",
};

export interface WorkflowCategoryFacts {
  category: ServiceWorkflowCategory;
  /** From `workflowLabelFa` — never restated here. */
  labelFa: string;
  /**
   * True when at least one service in this category is deliverable/phased work.
   * ANY, not ALL: the panel says "this workflow can use milestones", which is a
   * statement about the workflow model, not a promise about every service.
   */
  supportsMilestones: boolean;
  /** True when at least one service in this category is sold as a time slot. */
  requiresScheduling: boolean;
  /** True when at least one service in this category supports a deposit. */
  supportsDeposit: boolean;
  /**
   * The union of booking modes a SPECIALIST may switch to within this category.
   * A customer can never pick from these, and the server re-checks the choice
   * against the risk-derived allow-list on write (`isAllowedBookingMode`).
   */
  allowedBookingModes: ServiceBookingMode[];
  /** One-line Persian description of what the workflow means operationally. */
  summaryFa: string;
}

/**
 * Operational summary per category. This is presentation copy about the workflow
 * MODEL (how the work is delivered), not a business rule — the rules themselves
 * stay in `service-workflow.ts` and are surfaced through the fields above.
 */
const SUMMARY_FA: Record<ServiceWorkflowCategory, string> = {
  appointment: "کار در یک بازه زمانی مشخص، در محل مشتری یا آنلاین",
  consultation: "جلسه مشاوره؛ زمان‌بندی‌شده و بدون تحویل فیزیکی",
  inspection: "بازدید و کارشناسی پیش از اعلام قیمت نهایی",
  project_meeting: "جلسه هماهنگی پروژه، معمولاً پیش از شروع کار",
  project: "کار تحویل‌مرحله‌ای با مایلستون و تسویه مرحله‌به‌مرحله",
  shift: "حضور مستمر در شیفت‌های زمانی تعریف‌شده",
  multi_day: "پروژه چندروزه با برنامه روزانه و تحویل تدریجی",
  no_booking: "بدون رزرو آنلاین؛ توافق خارج از چرخه رزرو",
};

function aggregate(category: ServiceWorkflowCategory): WorkflowCategoryFacts {
  const profiles = SERVICE_WORKFLOW_PROFILES.filter(
    (p) => p.defaultServiceCategory === category
  );

  const modes = new Set<ServiceBookingMode>();
  for (const p of profiles) {
    for (const m of p.allowedBookingModes) modes.add(m);
  }
  // Keep the enum's own order so the UI never reshuffles modes between renders.
  const allowedBookingModes = SERVICE_BOOKING_MODES.filter((m) => modes.has(m));

  return {
    category,
    labelFa: workflowLabelFa(category),
    supportsMilestones: profiles.some((p) => p.supportsMilestones),
    requiresScheduling: profiles.some((p) => p.requiresScheduling),
    supportsDeposit: profiles.some((p) => p.supportsDeposit),
    allowedBookingModes,
    summaryFa: SUMMARY_FA[category],
  };
}

/** Facts for every workflow category, in the enum's canonical order. */
export const WORKFLOW_CATEGORY_FACTS: readonly WorkflowCategoryFacts[] =
  SERVICE_WORKFLOW_CATEGORIES.map(aggregate);

const BY_CATEGORY = new Map(
  WORKFLOW_CATEGORY_FACTS.map((f) => [f.category, f])
);

/**
 * Facts for one category. Total over the enum: every member has a row, so this
 * only returns undefined for a value that is not a real category — which the
 * caller should treat as "unknown workflow, render nothing" rather than guess.
 */
export function workflowFacts(
  category: ServiceWorkflowCategory | string | null | undefined
): WorkflowCategoryFacts | undefined {
  if (typeof category !== "string") return undefined;
  return BY_CATEGORY.get(category as ServiceWorkflowCategory);
}

export interface WorkflowGroup {
  facts: WorkflowCategoryFacts;
  services: Array<{
    serviceId: string;
    serviceName: string;
    bookingMode: ServiceBookingMode;
    isActive: boolean;
    priceOverride: number | null;
    durationMinutes: number | null;
    acceptsMilestoneWork: boolean;
  }>;
  /** Highest price the specialist set in this group, for the group header. */
  pricedCount: number;
}

/**
 * Groups a specialist's configured services by their persisted workflow
 * category. The category comes from the server (`service_booking_configs`,
 * itself derived from the taxonomy in Phase 1) — never from the service name and
 * never from a client-supplied value.
 *
 * Services whose category is not a real enum member are dropped rather than
 * bucketed into a catch-all: an unknown workflow must not silently inherit
 * another workflow's affordances.
 */
export function groupByWorkflow<
  T extends {
    serviceId: string;
    serviceName: string;
    serviceCategory: string;
    bookingMode: ServiceBookingMode;
    isActive: boolean;
    priceOverride: number | null;
    durationMinutes: number | null;
    acceptsMilestoneWork: boolean;
  }
>(configs: readonly T[]): WorkflowGroup[] {
  const buckets = new Map<ServiceWorkflowCategory, WorkflowGroup>();

  for (const c of configs) {
    const facts = workflowFacts(c.serviceCategory);
    if (!facts) continue;

    let group = buckets.get(facts.category);
    if (!group) {
      group = { facts, services: [], pricedCount: 0 };
      buckets.set(facts.category, group);
    }
    group.services.push({
      serviceId: c.serviceId,
      serviceName: c.serviceName,
      bookingMode: c.bookingMode,
      isActive: c.isActive,
      priceOverride: c.priceOverride,
      durationMinutes: c.durationMinutes,
      acceptsMilestoneWork: c.acceptsMilestoneWork,
    });
    if (c.priceOverride != null) group.pricedCount++;
  }

  // Canonical enum order, so two specialists with the same workflows see them in
  // the same sequence regardless of insertion order.
  return SERVICE_WORKFLOW_CATEGORIES.map((cat) => buckets.get(cat)).filter(
    (g): g is WorkflowGroup => g !== undefined
  );
}
