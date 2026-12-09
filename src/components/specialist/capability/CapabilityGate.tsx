"use client";

// ─── CapabilityGate — the ONE render-mode switch (§G.4) ─────────────────────
// Every gated module in the central dashboard is wrapped in this, so the three
// render modes are implemented exactly once instead of once per page:
//
//   enabled → the module renders normally
//   locked  → module header + blurred/summary body + <LockedCapability> panel.
//              NEVER a redirect: a redirect is a dead-end, and a dead-end loses
//              the conversion. The specialist must be able to see what the
//              module is, what it needs, and what to do next.
//   hidden  → nothing rendered and nothing linked — but the endpoint behind it
//              still returns 403 (§I.3.1), so hiding is never permitting.
//
// While capabilities load, the gate renders the module SKELETON rather than the
// module itself: showing a gated action before the state is known would flash a
// button the server is about to refuse.
//
// Rendered elements carry `data-capability` + `data-capability-status` so the
// three modes are directly observable in the DOM. `hidden` deliberately renders
// NO element at all — the absence of the attribute IS the contract, and the
// endpoint behind it still returns 403.

import type { ReactNode } from "react";
import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { LockedCapability } from "./LockedCapability";
import { CardSkeleton } from "@/components/ui/Skeleton";
import { playClickTick } from "@/core/sound/soundEngine";
import type { CapabilityStateDto } from "@/core/hooks/queries/capabilities";

export interface CapabilityGateProps {
  /** The server-resolved state for this module, or null while loading. */
  capability: CapabilityStateDto | null;
  /** Rendered when the capability is enabled. */
  children: ReactNode;
  /** Module heading kept visible while locked, so the surface is not a mystery. */
  title?: string;
  /** One-line summary kept visible (blurred body) while locked. */
  summaryFa?: string;
  /** Optional deep link on the locked header, separate from the next action. */
  href?: string | null;
  /** Rendered instead of the default skeleton while loading. */
  loadingFallback?: ReactNode;
  className?: string;
}

export function CapabilityGate({
  capability,
  children,
  title,
  summaryFa,
  href,
  loadingFallback,
  className = "",
}: CapabilityGateProps) {
  // Loading: skeleton, never the live module.
  if (!capability) {
    return <>{loadingFallback ?? <CardSkeleton />}</>;
  }

  // Hidden: not rendered, not linked. The server still refuses direct hits.
  if (capability.status === "hidden") return null;

  if (capability.status === "enabled") {
    return (
      <div
        className={className}
        data-capability={capability.key}
        data-capability-status="enabled"
      >
        {children}
      </div>
    );
  }

  // Locked: header + blurred body + the conversion panel.
  return (
    <section
      className={className}
      data-capability={capability.key}
      data-capability-status="locked"
      data-capability-code={capability.code}
      aria-labelledby={title ? `cap-${capability.key}` : undefined}
    >
      {(title || summaryFa) && (
        <div className="mb-3 flex items-start justify-between gap-3">
          <div className="min-w-0">
            {title && (
              <h2 id={`cap-${capability.key}`} className="text-sm font-bold text-text">
                {title}
              </h2>
            )}
            {summaryFa && (
              <p className="mt-1 text-xs leading-relaxed text-text-secondary">{summaryFa}</p>
            )}
          </div>
          {href && (
            <Link
              href={href}
              onClick={playClickTick}
              className="flex shrink-0 items-center gap-1 text-[11px] font-medium text-accent-bright"
            >
              مشاهده
              <ChevronLeft size={13} aria-hidden="true" />
            </Link>
          )}
        </div>
      )}

      {/* The module body stays PRESENT but inert and blurred — visible proof of
          what unlocking gets you, with no interactive element to mis-click.
          `aria-hidden` + `inert` keep assistive tech and the tab order out of
          content the specialist cannot act on yet. */}
      <div
        className="pointer-events-none relative mb-3 select-none overflow-hidden rounded-2xl opacity-45 blur-[3px]"
        aria-hidden="true"
        // Boolean, NOT `inert=""`: React treats an empty string on a boolean
        // attribute as FALSE and warns, which would silently leave the blurred
        // body focusable — keyboard users could tab into an action the server is
        // about to refuse. React 19 types `inert` as `boolean | undefined`.
        inert
      >
        {children}
      </div>

      <LockedCapability capability={capability} />
    </section>
  );
}
