"use client";

// ─── CAPABILITY-AWARE NAV LINKS (Phase 3 §J item, delivered in Phase 4) ─────
// The specialist workspace menu, rendered from the SAME resolved capability list
// the dashboard uses — one query, one cache entry, one truth.
//
// THE RULE THIS OBEYS (§G.4)
//   A locked capability stays VISIBLE with a lock affordance. It is never
//   removed from the menu, because removing it is a dead-end: the specialist
//   cannot discover the feature exists, cannot see what it needs, and has no path
//   to unlock it. A hidden capability IS omitted — and the endpoint behind it
//   still returns 403, so omitting it is presentation, not permission.
//
// Nothing here authorizes anything. These are links; every destination and every
// action on it is re-checked server-side (§I.3.4). A stale or tampered cache can
// at worst show a link the server will refuse, which is exactly the pre-existing
// behaviour of a static menu — never the reverse.

import Link from "next/link";
import { Lock } from "lucide-react";
import { playClickTick } from "@/core/sound/soundEngine";
import { useCapabilitiesQuery } from "@/core/hooks/queries/capabilities";
import { CAPABILITY_MODULE_BY_KEY } from "./modules";

/**
 * Which capabilities the menu surfaces, in menu order.
 *
 * A menu is not a dashboard: four or five destinations is what fits in a
 * dropdown. The rest stay reachable from the dashboard, which renders every
 * module. Deliberately includes one capability that is usually locked
 * (`payout`/earnings) so the lock affordance is something a real specialist
 * actually sees rather than a code path that never runs.
 */
const NAV_CAPABILITY_KEYS = ["offers", "jobs", "calendar", "payout", "services"] as const;

export interface CapabilityNavLinksProps {
  /** Fires the capability query only for a specialist session. */
  enabled: boolean;
  /** Called after navigation so the dropdown can close. */
  onNavigate?: () => void;
  className?: string;
}

export function CapabilityNavLinks({
  enabled,
  onNavigate,
  className = "flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-text-secondary transition-colors hover:bg-surface-hover hover:text-text",
}: CapabilityNavLinksProps) {
  const capabilitiesQuery = useCapabilitiesQuery(enabled);
  const capabilities = capabilitiesQuery.data?.capabilities;

  // While the capability list is unknown, render the links WITHOUT lock state
  // rather than nothing: hiding the menu until a fetch resolves would make the
  // workspace look broken, and an unadorned link is never a permission grant.
  // (The reverse — showing an action the server will refuse — is fine here
  // because these are navigations to pages, not protected mutations.)
  const byKey = new Map((capabilities ?? []).map((c) => [c.key, c]));

  return (
    <>
      {NAV_CAPABILITY_KEYS.map((key) => {
        const meta = CAPABILITY_MODULE_BY_KEY.get(key);
        if (!meta) return null;

        const capability = byKey.get(key);
        // Hidden → omitted entirely. Unknown (still loading) → shown unadorned.
        if (capability?.status === "hidden") return null;
        const locked = capability?.status === "locked";

        const href = capability?.href ?? meta.href ?? "/specialist/dashboard";

        return (
          <Link
            key={key}
            href={href}
            onClick={() => {
              playClickTick();
              onNavigate?.();
            }}
            className={className}
            data-nav-capability={key}
            data-nav-locked={locked ? "true" : "false"}
            // A locked link still navigates: the destination page explains the
            // lock and offers the next action. That is the ladder, not a dead-end.
            aria-label={
              locked
                ? `${meta.titleFa} — قفل، برای دیدن پیش‌نیازها باز کنید`
                : meta.titleFa
            }
          >
            {locked ? (
              <Lock size={15} aria-hidden="true" className="text-text-faint" />
            ) : (
              meta.icon
            )}
            <span className="min-w-0 flex-1 truncate">{meta.titleFa}</span>
            {locked && (
              <span className="shrink-0 rounded-md bg-surface-3 px-1.5 py-0.5 text-[9px] font-bold text-text-muted">
                قفل
              </span>
            )}
          </Link>
        );
      })}
    </>
  );
}
