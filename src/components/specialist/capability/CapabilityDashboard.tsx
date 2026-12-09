"use client";

// ─── THE CENTRAL DASHBOARD ENGINE (Phase 3) ─────────────────────────────────
// One component, one module registry, one capability query. Which modules appear
// — and whether each appears enabled, locked or not at all — is decided by the
// server-resolved capability state, so the SAME engine serves every specialist
// and every service family. There is no per-service dashboard and no duplicated
// verification logic here: this file renders state, it does not compute it.
//
// Three things make it a conversion surface rather than a wall:
//   1. A single "next action" banner — one answer, not eleven locks.
//   2. Locked modules stay VISIBLE with their prerequisite checklist (§G.4), so
//      the specialist can see what unlocking gets them. Never a redirect.
//   3. Baseline modules render first, so a brand-new specialist sees a working
//      page with eleven things they can do right now.
//
// Presentation only. Every action behind these cards is re-checked server-side
// at click time (§I.3.4), so this cache being stale can never grant anything.

import Link from "next/link";
import { ArrowLeft, ChevronLeft, Layers, ClipboardCheck, Route } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { CardSkeleton } from "@/components/ui/Skeleton";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { CapabilityGate } from "./CapabilityGate";
import { WorkflowPanel } from "./WorkflowPanel";
import {
  OnboardingRail,
  isOnboardingRailVisible,
} from "@/components/specialist/onboarding/OnboardingRail";
import {
  orderedModules,
  withState,
  type CapabilityModuleMeta,
} from "./modules";
import { playClickTick } from "@/core/sound/soundEngine";
import { formatToman } from "@/core/utils/jalali";
import {
  useCapabilitiesQuery,
  useOnboardingQuery,
  type CapabilityStateDto,
} from "@/core/hooks/queries/capabilities";
import { useCurrentUser } from "@/core/hooks/useCurrentUser";
import {
  useSpecialistSummaryQuery,
  useSpecialistQualificationsQuery,
} from "@/core/hooks/queries/dashboard";

const TIER_LABEL_FA: Record<string, string> = {
  new: "متخصص جدید",
  verified: "متخصص تاییدشده",
  trusted: "متخصص قابل اعتماد",
};

/** The live number each module shows, from the existing summary query. */
function metricFor(
  key: string,
  summary: Awaited<ReturnType<typeof useSpecialistSummaryQuery>>["data"] | null
): { value: string; hint: string } | null {
  if (!summary) return null;
  const fa = (n: number) => n.toLocaleString("fa-IR");
  switch (key) {
    case "opportunities":
      return { value: fa(summary.newOpportunities ?? 0), hint: "درخواست باز در بازار" };
    case "offers":
      return { value: fa(summary.activeOffers ?? 0), hint: "آفر در انتظار پاسخ" };
    case "jobs":
      return { value: fa(summary.activeProjects ?? 0), hint: "پروژه فعال" };
    case "wallet":
      return {
        value: formatToman(summary.availableBalance ?? 0),
        hint: "قابل برداشت",
      };
    case "payout":
      return {
        value: formatToman(summary.monthlyEarnings ?? 0),
        hint: "درآمد ۳۰ روز اخیر",
      };
    case "analytics":
      return {
        value:
          summary.rating > 0
            ? summary.rating.toLocaleString("fa-IR", { maximumFractionDigits: 1 })
            : "—",
        hint: `${fa(summary.totalReviews ?? 0)} نظر · اعتماد ${fa(summary.trustScore ?? 0)}`,
      };
    case "qualifications":
      return null;
    default:
      return null;
  }
}

/** The compact body rendered inside a module (visible blurred while locked). */
function ModuleBody({
  module,
  capability,
  summary,
  qualificationCopy,
}: {
  module: CapabilityModuleMeta;
  capability: CapabilityStateDto | null;
  summary: Awaited<ReturnType<typeof useSpecialistSummaryQuery>>["data"] | null;
  qualificationCopy: string | null;
}) {
  const metric = metricFor(module.key, summary);
  const href = capability?.href ?? module.href ?? "#";

  return (
    <Link
      href={href}
      onClick={playClickTick}
      className="surface-card surface-card-hover card-lift flex h-full flex-col justify-between gap-3 p-4"
    >
      <div className="flex items-start justify-between gap-2">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent/12 text-accent-bright">
          {module.icon}
        </span>
        <ChevronLeft size={15} className="shrink-0 text-text-faint" aria-hidden="true" />
      </div>

      <div className="min-w-0">
        {metric ? (
          <div className="num-tabular truncate text-lg font-bold text-text" dir="ltr">
            {metric.value}
          </div>
        ) : (
          <div className="text-sm font-bold text-text">{module.titleFa}</div>
        )}
        <div className="mt-0.5 text-[11px] leading-relaxed text-text-secondary">
          {metric ? `${metric.hint} · ${module.titleFa}` : (qualificationCopy ?? module.summaryFa)}
        </div>
      </div>
    </Link>
  );
}

export function CapabilityDashboard() {
  const capabilitiesQuery = useCapabilitiesQuery();
  const summaryQuery = useSpecialistSummaryQuery();
  const qualificationsQuery = useSpecialistQualificationsQuery();
  const onboardingQuery = useOnboardingQuery();
  // Per-service configs are specialist-only; the role check keeps a non-specialist
  // session from firing a request the server would answer with 403.
  const { user } = useCurrentUser();
  const isSpecialist = user?.role === "specialist";

  const data = capabilitiesQuery.data ?? null;
  const summary = summaryQuery.data ?? null;
  const loading = capabilitiesQuery.isPending;
  const capabilities = data?.capabilities;

  // One qualification line reused by the qualifications module, so the card and
  // the existing QualificationCenterCard cannot tell two different stories.
  const q = qualificationsQuery.data;
  const qualificationCopy = q
    ? q.identity.approved
      ? q.summary.totalServices === 0
        ? "هنوز خدمتی انتخاب نکرده‌اید"
        : q.summary.actionRequired > 0
          ? `${q.summary.actionRequired.toLocaleString("fa-IR")} خدمت نیازمند اقدام شماست`
          : `${q.summary.approved.toLocaleString("fa-IR")} از ${q.summary.totalServices.toLocaleString("fa-IR")} خدمت تایید شده`
      : "احراز هویت هنوز کامل نشده است"
    : null;

  if (capabilitiesQuery.isError) {
    return (
      <div className="surface-card p-5 text-center">
        <p className="text-xs text-text-secondary">
          دریافت وضعیت توانمندی‌ها ناموفق بود. دسترسی شما به بخش‌های مختلف بدون تغییر باقی می‌ماند.
        </p>
        <Button variant="outline" size="sm" className="mt-3" onClick={() => capabilitiesQuery.refetch()}>
          تلاش دوباره
        </Button>
      </div>
    );
  }

  const primary = withState(orderedModules("primary"), capabilities);
  const grid = withState(orderedModules("grid"), capabilities);
  const nextAction = data?.nextAction ?? null;
  const standing = data?.standing ?? null;
  // `service_workflow` is rendered by its own panel, so pull its state out of the
  // same resolved list — one query, one truth, no second fetch.
  const workflowCapability =
    capabilities?.find((c) => c.key === "service_workflow") ?? null;
  // One guiding surface at a time: while the resumable rail is on screen it is
  // what tells the specialist what to do next, so the single-next-action banner
  // steps aside instead of repeating it.
  const railVisible = isOnboardingRailVisible(onboardingQuery.data);

  return (
    <div className="space-y-8">
      {/* ── Standing rail: where the specialist is on the ladder ─────────── */}
      {standing && (
        <div className="surface-card flex flex-wrap items-center gap-2 p-4">
          <Badge variant={standing.identityApproved ? "success" : "warning"} size="sm">
            {standing.identityApproved ? "هویت تایید شده" : "در انتظار احراز هویت"}
          </Badge>
          <Badge variant="info" size="sm">
            {TIER_LABEL_FA[standing.permissionLevel] ?? standing.permissionLevel}
          </Badge>
          <Badge variant="default" size="sm">
            <span className="num-tabular" dir="ltr">
              اعتماد {standing.trustScore.toLocaleString("fa-IR")}
            </span>
          </Badge>
          <Badge variant="default" size="sm">
            <span className="num-tabular" dir="ltr">
              پروفایل {standing.profileCompletion.toLocaleString("fa-IR")}٪
            </span>
          </Badge>
          <Badge variant="default" size="sm">
            <span className="num-tabular" dir="ltr">
              {standing.claimedServices.toLocaleString("fa-IR")} خدمت فعال
            </span>
          </Badge>
          {data && (
            <span className="num-tabular mr-auto text-[11px] text-text-muted" dir="ltr">
              {data.summary.enabled.toLocaleString("fa-IR")}/
              {data.summary.total.toLocaleString("fa-IR")} بخش فعال
            </span>
          )}
        </div>
      )}

      {/* ── Resumable onboarding (Phase 4). Server-derived progress over the
             pages that already exist; dismissible, and never an authorization
             gate — writing a step here changes no capability. ─────────────── */}
      <OnboardingRail enabled={isSpecialist} />

      {/* ── The single next action. One answer, not a list of locks. ─────── */}
      {loading ? (
        <CardSkeleton />
      ) : (
        !railVisible && nextAction && (
          <Link
            href={nextAction.href}
            onClick={playClickTick}
            className="surface-card surface-card-hover card-lift flex items-center gap-4 border-accent/30 bg-accent/[0.06] p-5"
          >
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-accent/15 text-accent-bright">
              <ClipboardCheck size={22} aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-bold text-text">
                قدم بعدی: {nextAction.actionLabelFa}
              </span>
              <span className="mt-0.5 block text-xs leading-relaxed text-text-secondary">
                {nextAction.reasonFa} — با انجام این کار «{nextAction.capabilityLabelFa}» فعال می‌شود.
              </span>
            </span>
            <ArrowLeft size={18} className="shrink-0 text-accent-bright" aria-hidden="true" />
          </Link>
        )
      )}

      {/* ── Primary ladder modules ───────────────────────────────────────── */}
      <section>
        <SectionHeader
          icon={<Route size={16} />}
          title="مسیر فعالیت شما"
          href="/specialist/qualifications"
          hrefLabel="احراز صلاحیت خدمات"
        />
        {loading ? (
          <div className="grid gap-3 md:grid-cols-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <CardSkeleton key={i} />
            ))}
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {primary.map(({ module, capability }) => (
              <CapabilityGate
                key={module.key}
                capability={capability}
                title={module.titleFa}
                summaryFa={module.summaryFa}
                href={module.href}
                loadingFallback={<CardSkeleton />}
              >
                <ModuleBody
                  module={module}
                  capability={capability}
                  summary={summary}
                  qualificationCopy={qualificationCopy}
                />
              </CapabilityGate>
            ))}
          </div>
        )}
      </section>

      {/* ── Service-specific workflows (Phase 4) ─────────────────────────── */}
      {/* Grouped by the persisted `service_booking_configs.service_category`, so
          the workflow model shown is the one the server derived from the
          canonical taxonomy — never re-classified here, and never per-service
          duplicated: one panel, data-driven. */}
      <section>
        <SectionHeader
          icon={<Layers size={16} />}
          title="گردش‌کار خدمات"
          href="/specialist/services"
          hrefLabel="پیکربندی خدمات"
        />
        <WorkflowPanel capability={workflowCapability} enabled={isSpecialist} />
      </section>

      {/* ── Supporting grid ──────────────────────────────────────────────── */}
      <section>
        <SectionHeader icon={<ChevronLeft size={16} />} title="ابزارها و مالی" />
        {loading ? (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <CardSkeleton key={i} />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
            {grid.map(({ module, capability }) => (
              <CapabilityGate
                key={module.key}
                capability={capability}
                loadingFallback={<CardSkeleton />}
              >
                <ModuleBody
                  module={module}
                  capability={capability}
                  summary={summary}
                  qualificationCopy={qualificationCopy}
                />
              </CapabilityGate>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
