"use client";

// ─── LockedCapability — the conversion surface (§G.4) ───────────────────────
// Generalized from the `QualificationCenterCard` pattern that already worked
// well on the specialist dashboard: a locked module is NEVER a dead-end and
// NEVER a redirect. It shows, in order:
//
//   capability name → status badge → structured prerequisite checklist with
//   per-item done/undone → the single next action → deep link
//
// Those four fields are exactly what `CapabilityState` guarantees for every
// locked state (§I.3.3), and the server fills them in — this component renders
// what it is given rather than re-deriving any of it. That matters: a second
// copy of "why is this locked?" on the client is a second source of truth, and
// the two would drift the first time a gate changed.
//
// Presentation only. Rendering this component grants nothing; the action behind
// the button is re-checked server-side at click time (§I.3.4).

import Link from "next/link";
import { AlertTriangle, Check, ChevronLeft, Lock, ShieldAlert, X } from "lucide-react";
import { Badge, type BadgeVariant } from "@/components/ui/Badge";
import { playClickTick } from "@/core/sound/soundEngine";
import type { CapabilityStateDto } from "@/core/hooks/queries/capabilities";

/** Persian label + badge tone per lock code. */
const CODE_TONE: Record<string, { variant: BadgeVariant; labelFa: string }> = {
  ACCOUNT_BLOCKED: { variant: "danger", labelFa: "حساب محدود شده" },
  VERIFICATION_REQUIRED: { variant: "warning", labelFa: "نیازمند احراز هویت" },
  QUALIFICATION_REQUIRED: { variant: "warning", labelFa: "نیازمند تاییدیه" },
  QUALIFICATION_SUSPENDED: { variant: "danger", labelFa: "تاییدیه معلق" },
  LICENSE_REQUIRED: { variant: "warning", labelFa: "نیازمند پروانه کسب" },
  LICENSE_EXPIRED: { variant: "danger", labelFa: "پروانه منقضی شده" },
  TIER_REQUIRED: { variant: "info", labelFa: "نیازمند ارتقای سطح" },
  BOOKING_DISABLED_BY_SYSTEM: { variant: "danger", labelFa: "رزرو غیرفعال" },
  BANK_CARD_REQUIRED: { variant: "warning", labelFa: "نیازمند حساب بانکی" },
  NOT_APPLICABLE: { variant: "default", labelFa: "کاربرد ندارد" },
  FEATURE_DISABLED: { variant: "default", labelFa: "غیرفعال" },
  ROLE_MISMATCH: { variant: "default", labelFa: "دسترسی ندارد" },
};

function tone(code: string) {
  return CODE_TONE[code] ?? { variant: "warning" as BadgeVariant, labelFa: "قفل شده" };
}

function statusIcon(code: string) {
  // A block or a suspension is a different conversation from "you have not
  // uploaded this yet", so the icon distinguishes them at a glance.
  if (code === "ACCOUNT_BLOCKED" || code === "QUALIFICATION_SUSPENDED" || code === "BOOKING_DISABLED_BY_SYSTEM") {
    return <ShieldAlert size={22} aria-hidden="true" />;
  }
  if (code === "LICENSE_EXPIRED") return <AlertTriangle size={22} aria-hidden="true" />;
  return <Lock size={22} aria-hidden="true" />;
}

export interface LockedCapabilityProps {
  capability: CapabilityStateDto;
  /** Compact variant for narrow surfaces (nav drawer, module header). */
  compact?: boolean;
  className?: string;
}

export function LockedCapability({ capability, compact = false, className = "" }: LockedCapabilityProps) {
  const { code, labelFa, reasonFa, prerequisites, nextAction, progress } = capability;
  const badge = tone(code);
  const done = prerequisites.filter((p) => p.done).length;

  return (
    <div
      className={`rounded-2xl border border-warning/25 bg-warning/[0.04] ${compact ? "p-3" : "p-5"} ${className}`}
      // A locked panel is a live region of the page for assistive tech: it
      // explains what is missing and what to do, which is the whole point of
      // keeping it visible instead of redirecting.
      role="status"
      aria-label={`${labelFa} — ${reasonFa}`}
    >
      <div className="flex items-start gap-3">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-warning/15 text-warning">
          {statusIcon(code)}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className={`font-bold text-text ${compact ? "text-xs" : "text-sm"}`}>{labelFa}</h3>
            <Badge variant={badge.variant} size="sm">
              {badge.labelFa}
            </Badge>
            {progress.total > 0 && (
              <span className="num-tabular text-[11px] text-text-muted" dir="ltr">
                {done.toLocaleString("fa-IR")}/{progress.total.toLocaleString("fa-IR")}
              </span>
            )}
          </div>

          <p className="mt-1 text-xs leading-relaxed text-text-secondary">{reasonFa}</p>

          {/* The structured checklist: what is needed, and which of it is done.
              This is the difference between "locked" and "locked, and here is
              the 2 of 4 you have already finished". */}
          {!compact && prerequisites.length > 0 && (
            <ul className="mt-3 space-y-1.5">
              {prerequisites.map((p) => (
                <li key={p.key} className="flex items-start gap-2 text-[11px] leading-relaxed">
                  <span
                    className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full ${
                      p.done ? "bg-success/20 text-success" : "bg-surface-hover text-text-faint"
                    }`}
                    aria-hidden="true"
                  >
                    {p.done ? <Check size={11} /> : <X size={11} />}
                  </span>
                  <span className={p.done ? "text-text-muted line-through" : "text-text-secondary"}>
                    {p.labelFa}
                    {p.detailFa && (
                      <span className="num-tabular mr-1.5 text-[10px] text-text-faint" dir="ltr">
                        ({p.detailFa})
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {/* Progress bar over the REQUIRED items, so the specialist can see how
              much of the ladder is left rather than guessing. */}
          {!compact && progress.total > 0 && (
            <div
              className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-surface-hover"
              role="progressbar"
              aria-valuenow={progress.percent}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={`پیشرفت پیش‌نیازهای ${labelFa}`}
            >
              <div
                className="h-full rounded-full bg-warning transition-[width] duration-500"
                style={{ width: `${Math.min(100, Math.max(0, progress.percent))}%` }}
              />
            </div>
          )}

          {/* The single next action. Never a list of everything — one step. */}
          {nextAction && (
            <Link
              href={nextAction.href}
              onClick={playClickTick}
              className={`mt-3 inline-flex items-center gap-1.5 rounded-xl bg-accent px-3.5 py-2 text-xs font-bold text-white transition-opacity hover:opacity-90 ${
                compact ? "mt-2" : ""
              }`}
            >
              {nextAction.labelFa}
              <ChevronLeft size={14} aria-hidden="true" />
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
