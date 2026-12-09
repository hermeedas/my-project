"use client";

// ─── SERVICE-SPECIFIC WORKFLOW PANEL (Phase 4) ──────────────────────────────
// Renders the workflows a specialist ACTUALLY does, grouped by the persisted
// `service_booking_configs.service_category`, so an appointment-only specialist
// sees appointment affordances and a project contractor sees milestones — from
// ONE component, not one dashboard per service family.
//
// WHY THE GROUPING IS DATA AND NOT CODE
//   The category on each row was derived server-side in Phase 1 from the
//   canonical taxonomy + risk classifier (`src/db/service-workflow.ts`). This
//   panel reads those rows and asks `workflowFacts()` what the workflow model
//   implies (milestones / scheduling / deposit / which booking modes may be
//   switched to). Nothing here reclassifies a service, and nothing here decides
//   permission: the whole panel sits inside `<CapabilityGate>` for
//   `service_workflow`, whose state the server resolved, and the endpoint behind
//   it refuses direct hits regardless of what this renders.
//
// The price shown per service is `price_override` — the column `api/bookings`
// reads to price a booking. Showing it here closes the loop opened in the
// services form: a specialist can see the price that will actually be charged.

import Link from "next/link";
import {
  ArrowLeft,
  CalendarClock,
  Coins,
  Layers,
  Lock,
  ShieldCheck,
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { CardSkeleton } from "@/components/ui/Skeleton";
import { playClickTick } from "@/core/sound/soundEngine";
import { formatToman } from "@/core/utils/jalali";
import {
  BOOKING_MODE_LABEL_FA,
  groupByWorkflow,
  type WorkflowGroup,
} from "@/core/specialist/workflowPresentation";
import { useServiceConfigsQuery } from "@/core/hooks/queries/serviceConfigs";
import type { CapabilityStateDto } from "@/core/hooks/queries/capabilities";
import { CapabilityGate } from "./CapabilityGate";

function Affordances({ group }: { group: WorkflowGroup }) {
  const { facts } = group;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {facts.supportsMilestones && (
        <Badge variant="accent" size="sm">
          <Layers size={11} aria-hidden="true" />
          تسویه مرحله‌ای
        </Badge>
      )}
      {facts.requiresScheduling && (
        <Badge variant="info" size="sm">
          <CalendarClock size={11} aria-hidden="true" />
          زمان‌بندی‌شده
        </Badge>
      )}
      {facts.supportsDeposit && (
        <Badge variant="warning" size="sm">
          <Coins size={11} aria-hidden="true" />
          پیش‌پرداخت
        </Badge>
      )}
    </div>
  );
}

function WorkflowGroupCard({ group }: { group: WorkflowGroup }) {
  const { facts } = group;
  // Milestone work lives on the projects page; time-slot work on the calendar;
  // pricing back on the services form that writes it. These are the pages that
  // already exist — the panel links to them instead of duplicating them.
  const deepLink = facts.supportsMilestones
    ? "/specialist/projects"
    : facts.requiresScheduling
      ? "/specialist/booking"
      : "/specialist/services";

  return (
    <div
      className="surface-card p-4"
      data-workflow={facts.category}
      data-workflow-services={group.services.length}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-bold text-text">{facts.labelFa}</h3>
          <p className="mt-1 text-[11px] leading-relaxed text-text-secondary">{facts.summaryFa}</p>
        </div>
        <Link
          href={deepLink}
          onClick={playClickTick}
          className="flex shrink-0 items-center gap-1 text-[11px] font-medium text-accent-bright"
        >
          مدیریت
          <ArrowLeft size={13} aria-hidden="true" />
        </Link>
      </div>

      <div className="mt-3">
        <Affordances group={group} />
      </div>

      {/* The specialist's own services in this workflow, with the price that will
          actually be charged and the booking mode they may switch within. */}
      <ul className="mt-3 space-y-2">
        {group.services.map((s) => (
          <li
            key={s.serviceId}
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-2/60 px-3 py-2"
            data-service={s.serviceId}
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate text-xs font-medium text-text">{s.serviceName}</span>
              <span className="mt-0.5 block text-[10px] text-text-muted">
                {BOOKING_MODE_LABEL_FA[s.bookingMode] ?? s.bookingMode}
                {s.durationMinutes != null && s.durationMinutes > 0
                  ? ` · ${s.durationMinutes.toLocaleString("fa-IR")} دقیقه`
                  : ""}
                {s.acceptsMilestoneWork ? " · پذیرش کار مرحله‌ای" : ""}
              </span>
            </span>
            <span className="shrink-0 text-left">
              {s.priceOverride != null ? (
                <span className="num-tabular block text-xs font-bold text-text" dir="ltr">
                  {formatToman(s.priceOverride)}
                </span>
              ) : (
                <span className="block text-[10px] text-text-muted">قیمت پایه کاتالوگ</span>
              )}
              {!s.isActive && (
                <Badge variant="default" size="sm">
                  <Lock size={10} aria-hidden="true" />
                  غیرفعال
                </Badge>
              )}
            </span>
          </li>
        ))}
      </ul>

      {/* The modes this workflow permits. Rendered as information, not as
          controls: switching is done on the services page, where the server
          re-checks the choice against the risk-derived allow-list. */}
      {facts.allowedBookingModes.length > 0 && (
        <p className="mt-3 text-[10px] leading-relaxed text-text-muted">
          <ShieldCheck size={11} className="ml-1 inline" aria-hidden="true" />
          حالت‌های مجاز رزرو در این گردش‌کار:{" "}
          {facts.allowedBookingModes.map((m) => BOOKING_MODE_LABEL_FA[m]).join("، ")}
        </p>
      )}
    </div>
  );
}

export interface WorkflowPanelProps {
  /** Server-resolved state for `service_workflow`; null while loading. */
  capability: CapabilityStateDto | null;
  /** Only specialists may fetch their configs; callers pass the session role. */
  enabled?: boolean;
}

/**
 * The per-service workflow section of the central dashboard.
 *
 * Wrapped in the same `CapabilityGate` as every other module, so the three render
 * modes behave identically here: a specialist whose services are all
 * appointment-only gets `NOT_APPLICABLE` for milestone workflows and sees
 * nothing, while a specialist with no claimed services sees the lock panel
 * explaining that claiming a service is the rung they are on.
 */
export function WorkflowPanel({ capability, enabled = true }: WorkflowPanelProps) {
  const configsQuery = useServiceConfigsQuery(enabled);

  return (
    <CapabilityGate
      capability={capability}
      title="گردش‌کار خدمات شما"
      summaryFa="نحوه ارائه، زمان‌بندی و قیمت هر خدمت بر اساس گردش‌کار همان خدمت"
      href="/specialist/services"
      loadingFallback={<CardSkeleton />}
    >
      {configsQuery.isPending ? (
        <div className="grid gap-3 md:grid-cols-2">
          <CardSkeleton />
          <CardSkeleton />
        </div>
      ) : (
        (() => {
          const groups = groupByWorkflow(configsQuery.data?.configs ?? []);
          if (groups.length === 0) {
            return (
              <div className="surface-card p-4 text-center">
                <p className="text-xs text-text-secondary">
                  هنوز خدمتی پیکربندی نکرده‌اید. پس از افزودن خدمت، گردش‌کار متناسب با همان خدمت
                  (وقتی، پروژه‌ای، شیفتی یا چندروزه) اینجا نمایش داده می‌شود.
                </p>
                <Link
                  href="/specialist/services"
                  onClick={playClickTick}
                  className="mt-3 inline-flex items-center gap-1 text-[11px] font-medium text-accent-bright"
                >
                  افزودن خدمت
                  <ArrowLeft size={13} aria-hidden="true" />
                </Link>
              </div>
            );
          }
          return (
            <div className="grid gap-3 md:grid-cols-2">
              {groups.map((group) => (
                <WorkflowGroupCard key={group.facts.category} group={group} />
              ))}
            </div>
          );
        })()
      )}
    </CapabilityGate>
  );
}
