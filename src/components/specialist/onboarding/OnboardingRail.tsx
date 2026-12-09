"use client";

// ─── RESUMABLE ONBOARDING RAIL (Phase 4) ────────────────────────────────────
// A guided ladder over the pages that ALREADY exist. It adds no new page and no
// new step vocabulary: the steps are `ONBOARDING_STEPS` from
// `core/specialist/onboardingState`, the progress is the server-derived
// `completedSteps`, and every rung deep-links into an existing route.
//
// THE INVARIANT THIS COMPONENT MUST NOT BREAK
//   `onboarding_state` is UX only. It is never read by `resolveCapabilities`,
//   `buildCapabilityContext` or `requireCapability`, so nothing here can grant
//   access: a specialist who PATCHes `step: "complete"` gets a rail that says
//   "done" and a server that still refuses every gated action. Conversely the
//   rail never BLOCKS — it is a progress display and a set of links, so a
//   specialist can always navigate directly to any page. Authorization stays
//   entirely server-side (§I.3.1).
//
// The "resume where you left off" framing is shown only when `inferred === false`,
// i.e. when the specialist actually wrote a step. Someone who never started gets
// the plain ladder instead of being told they left something unfinished.

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, Check, CircleDot, X } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/Badge";
import { CardSkeleton } from "@/components/ui/Skeleton";
import { playClickTick } from "@/core/sound/soundEngine";
import { ONBOARDING_STEPS } from "@/core/specialist/onboardingState";
import { queryKeys } from "@/core/hooks/queries/keys";
import {
  useOnboardingQuery,
  type OnboardingDto,
} from "@/core/hooks/queries/capabilities";
// `authHeaders` lives in the session module, not the query helper: apiQuery
// imports it from there too, so this matches the existing call sites.
import { authHeaders } from "@/components/auth/session";

interface StepMeta {
  step: (typeof ONBOARDING_STEPS)[number];
  titleFa: string;
  hintFa: string;
  /** The existing page that resolves this rung. No new routes. */
  href: string;
  actionFa: string;
}

/**
 * The ladder, in the canonical order of `ONBOARDING_STEPS`.
 *
 * `identity` and `documents` are two rungs over the SAME page because they are
 * two different facts on it: starting verification, and having documents in
 * review. Splitting them is what lets the rail say "submitted, awaiting review"
 * instead of leaving a specialist staring at an unfinished step they already
 * completed their part of.
 */
const STEP_META: readonly StepMeta[] = [
  {
    step: "identity",
    titleFa: "احراز هویت",
    hintFa: "کارت ملی و عکس سلفی را برای تایید هویت بارگذاری کنید",
    href: "/specialist/verification",
    actionFa: "شروع احراز هویت",
  },
  {
    step: "services",
    titleFa: "انتخاب خدمات",
    hintFa: "خدماتی که ارائه می‌دهید را انتخاب و پیکربندی کنید",
    href: "/specialist/services",
    actionFa: "انتخاب خدمت",
  },
  {
    step: "documents",
    titleFa: "مدارک تخصصی",
    hintFa: "پروانه کسب یا گواهینامه‌های تخصصی برای خدمات حساس",
    href: "/specialist/qualifications",
    actionFa: "بارگذاری مدارک",
  },
  {
    step: "complete",
    titleFa: "آماده فعالیت",
    hintFa: "همه چیز تایید شد؛ می‌توانید درخواست‌ها را ببینید",
    href: "/specialist/opportunities",
    actionFa: "دیدن فرصت‌ها",
  },
];

export interface OnboardingRailProps {
  /** Only specialists have onboarding; callers pass the session role check. */
  enabled?: boolean;
}

/**
 * Should the rail be on screen? Exported so the dashboard can answer the same
 * question from the same cache entry and suppress its own next-action banner
 * while the rail is what is guiding the specialist — one guiding surface at a
 * time, not two saying the same thing.
 *
 * Note this is a VISIBILITY question only. Nothing about it authorizes anything.
 */
export function isOnboardingRailVisible(data: OnboardingDto | null | undefined): boolean {
  if (!data) return false;
  return data.step !== "complete" && data.dismissedAt === null;
}

export function OnboardingRail({ enabled = true }: OnboardingRailProps) {
  const onboardingQuery = useOnboardingQuery(enabled);
  const queryClient = useQueryClient();
  const [dismissing, setDismissing] = useState(false);

  const data: OnboardingDto | undefined = onboardingQuery.data;

  if (!enabled) return null;
  if (onboardingQuery.isPending) return <CardSkeleton />;
  if (!isOnboardingRailVisible(data)) return null;
  // Non-null by the visibility check above; kept explicit for the type checker.
  if (!data) return null;

  const completed = new Set(data.completedSteps);
  const currentIndex = data.step
    ? ONBOARDING_STEPS.indexOf(data.step as (typeof ONBOARDING_STEPS)[number])
    : 0;

  /**
   * Records that the specialist reached a rung. Fire-and-forget and purely
   * cosmetic: if it fails the rail still works, and no capability changes either
   * way because the resolver never reads this column.
   */
  const advanceTo = async (step: string) => {
    try {
      await fetch("/api/specialists/me/onboarding", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ step }),
      });
    } catch {
      // Progress tracking is best-effort by design.
    }
  };

  const dismiss = async () => {
    setDismissing(true);
    playClickTick();
    try {
      const res = await fetch("/api/specialists/me/onboarding", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ dismissedAt: new Date().toISOString() }),
      });
      if (res.ok) {
        // Re-read rather than patch the cache locally: `dismissedAt` is the
        // server's value and the shared key means the dashboard sees it too.
        await queryClient.invalidateQueries({ queryKey: queryKeys.specialistOnboarding.all });
      }
    } catch {
      // A failed dismissal must not strand the rail in a loading state.
    } finally {
      setDismissing(false);
    }
  };

  const percent = Math.round((completed.size / ONBOARDING_STEPS.length) * 100);

  return (
    <section
      className="surface-card p-4"
      data-onboarding-step={data.step ?? "identity"}
      data-onboarding-inferred={data.inferred ? "true" : "false"}
      aria-labelledby="onboarding-rail-title"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="onboarding-rail-title" className="text-sm font-bold text-text">
            {data.inferred ? "مراحل شروع فعالیت" : "ادامه از همان‌جا که رها کردید"}
          </h2>
          <p className="mt-1 text-[11px] leading-relaxed text-text-secondary">
            {data.inferred
              ? "برای شروع فعالیت، این مراحل را کامل کنید. هر مرحله به همان صفحه‌ای می‌رود که کار در آن انجام می‌شود."
              : "پیشرفت شما ذخیره شده است؛ می‌توانید هر زمان ادامه دهید."}
          </p>
        </div>
        <button
          type="button"
          onClick={dismiss}
          disabled={dismissing}
          aria-label="بستن راهنمای شروع"
          className="shrink-0 rounded-lg p-1 text-text-faint transition-colors hover:text-text disabled:opacity-50"
        >
          <X size={15} aria-hidden="true" />
        </button>
      </div>

      <div
        className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-surface-3"
        role="progressbar"
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="پیشرفت مراحل شروع فعالیت"
      >
        <div
          className="h-full rounded-full bg-accent transition-[width] duration-500"
          style={{ width: `${percent}%` }}
        />
      </div>

      <ol className="mt-4 space-y-2">
        {STEP_META.map((meta, i) => {
          if (meta.step === "complete") return null;
          const done = completed.has(meta.step);
          const isCurrent = i === currentIndex && !done;

          return (
            <li key={meta.step} data-step={meta.step} data-step-done={done ? "true" : "false"}>
              <Link
                href={meta.href}
                onClick={() => {
                  playClickTick();
                  // Marking the rung reached is cosmetic; the server re-derives
                  // completedSteps from real rows and never trusts this.
                  void advanceTo(meta.step);
                }}
                className="flex items-start gap-3 rounded-xl bg-surface-2/60 px-3 py-2.5 transition-colors hover:bg-surface-2"
              >
                <span
                  className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
                    done
                      ? "bg-success/15 text-success"
                      : isCurrent
                        ? "bg-accent/15 text-accent-bright"
                        : "bg-surface-3 text-text-faint"
                  }`}
                  aria-hidden="true"
                >
                  {done ? <Check size={12} /> : <CircleDot size={12} />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold text-text">{meta.titleFa}</span>
                    {done ? (
                      <Badge variant="success" size="sm">
                        انجام شد
                      </Badge>
                    ) : isCurrent ? (
                      <Badge variant="accent" size="sm">
                        مرحله فعلی
                      </Badge>
                    ) : null}
                  </span>
                  <span className="mt-0.5 block text-[11px] leading-relaxed text-text-secondary">
                    {meta.hintFa}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1 self-center text-[11px] font-medium text-accent-bright">
                  {done ? "مشاهده" : meta.actionFa}
                  <ArrowLeft size={13} aria-hidden="true" />
                </span>
              </Link>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
