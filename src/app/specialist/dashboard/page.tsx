"use client";

import Link from "next/link";
import {
  Briefcase,
  CheckCircle,
  FileText,
  MessageSquare,
  Search,
  Star,
  ShieldCheck,
  Clock,
  TrendingUp,
  Wallet,
  ChevronLeft,
  AlertTriangle,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { CardSkeleton, KpiSkeleton } from "@/components/ui/Skeleton";
import { PageHeader } from "@/components/ui/PageHeader";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { AppPage } from "@/components/layout/AppPage";
import { RequestCard } from "@/components/marketplace/RequestCard";
import { useCurrentUser } from "@/core/hooks/useCurrentUser";
import { formatToman } from "@/core/utils/jalali";
import { playClickTick } from "@/core/sound/soundEngine";
import { deriveIdentityState, identityStateBadgeVariant, identityStateLabelFa } from "@/core/trust/identityStatus";
import {
  useSpecialistSummaryQuery,
  useSpecialistQualificationsQuery,
  type SpecialistQualificationSummary,
} from "@/core/hooks/queries/dashboard";
import { useRequestsQuery } from "@/core/hooks/queries/requests";
import { useCapabilitiesQuery } from "@/core/hooks/queries/capabilities";
import { CapabilityDashboard } from "@/components/specialist/capability/CapabilityDashboard";

// ─── Permanent احراز صلاحیت entry point on the specialist dashboard ──────────
// So a specialist who closed the verification flow is never lost: they always
// see which services need qualification, the current status and the next
// action, with a direct link to continue.
function QualificationCenterCard({
  data,
  loading,
}: {
  data: SpecialistQualificationSummary | null;
  loading: boolean;
}) {
  if (loading) {
    return <div className="surface-card p-5"><div className="h-16 animate-pulse rounded-xl bg-surface-muted" /></div>;
  }

  const total = data?.summary.totalServices ?? 0;
  const approved = data?.summary.approved ?? 0;
  const actionRequired = data?.summary.actionRequired ?? 0;
  const identityApproved = data?.identity.approved ?? false;
  const allClear = identityApproved && total > 0 && actionRequired === 0;

  return (
    <Link
      href="/specialist/qualifications"
      onClick={playClickTick}
      className="surface-card surface-card-hover card-lift block p-5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${
              allClear ? "bg-success/15 text-success" : "bg-warning/15 text-warning"
            }`}
          >
            {allClear ? <ShieldCheck size={22} /> : <AlertTriangle size={22} />}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold text-text">احراز صلاحیت خدمات</h2>
              {total > 0 && (
                <Badge variant={allClear ? "success" : "warning"} size="sm">
                  {approved.toLocaleString("fa-IR")} از {total.toLocaleString("fa-IR")} تایید‌شده
                </Badge>
              )}
            </div>
            <p className="mt-1 text-xs leading-relaxed text-text-secondary">
              {!identityApproved
                ? "احراز هویت شما هنوز کامل نشده است. برای فعال‌سازی خدمات، مدارک را تکمیل کنید."
                : total === 0
                  ? "هنوز خدمتی انتخاب نکرده‌اید. خدمات خود را انتخاب کنید تا صلاحیت هر کدام مشخص شود."
                  : actionRequired > 0
                    ? `${actionRequired.toLocaleString("fa-IR")} خدمت نیازمند اقدام شماست: مشاهده وضعیت و ادامه.`
                    : "همهٔ خدمات شما تایید شده‌اند. آماده دریافت سفارش هستید."}
            </p>
          </div>
        </div>
        <ChevronLeft size={16} className="shrink-0 text-text-faint" />
      </div>
    </Link>
  );
}

export default function SpecialistDashboard() {
  const session = useCurrentUser();

  // ── Rollout: ONE central capability-driven engine, flag-gated (§J) ───────
  // `feature.central_dashboard` decides which body renders. The flag comes from
  // the SAME capabilities query the engine uses (shared cache key, so this is
  // not an extra request), and it is resolved server-side against the
  // feature_flags table with role + rollout targeting already applied.
  //
  // The legacy body below is untouched and remains the fallback, so turning the
  // flag off reverts presentation instantly with no redeploy — and neither body
  // changes what the server permits (§I.3.1: presentation never authorizes).
  //
  // This component calls ONLY this one hook and then delegates: the two bodies
  // are separate components so each can call its own hooks unconditionally
  // (rules of hooks), instead of branching part-way through a hook list.
  const capabilitiesQuery = useCapabilitiesQuery();
  const useCentralEngine =
    capabilitiesQuery.data?.presentation?.["feature.central_dashboard"] === true;

  if (useCentralEngine) {
    return (
      <AppPage>
        <div className="space-y-8">
          <PageHeader
            eyebrow="میز کار متخصص"
            title={`سلام، ${session.user?.firstName || "متخصص"} گرامی`}
            description="هر بخش بر اساس خدمات انتخابی و وضعیت احراز شما فعال، قفل یا پنهان می‌شود. بخش‌های قفل‌شده پیش‌نیازهای خود را نشان می‌دهند تا مسیر باز کردنشان روشن باشد."
          />
          <CapabilityDashboard />
        </div>
      </AppPage>
    );
  }

  return <LegacySpecialistDashboard />;
}

/**
 * The pre-capability-engine dashboard, preserved verbatim as the flag-off
 * fallback. It owns its own hooks so the switch above can stay a pure decision.
 */
function LegacySpecialistDashboard() {
  const session = useCurrentUser();
  const role = session.user?.role || "specialist";

  // P6: summary + opportunities are TanStack server state (30 s cache). The
  // opportunities share the role-scoped ["requests","specialist"] key with
  // the opportunities pages, so they stay fresh across navigations.
  const summaryQuery = useSpecialistSummaryQuery();
  const opportunitiesQuery = useRequestsQuery(role);
  const qualificationsQuery = useSpecialistQualificationsQuery();

  const summary = summaryQuery.data ?? null;
  const opportunities = opportunitiesQuery.data ?? [];
  const qualifications = qualificationsQuery.data ?? null;
  const loading = summaryQuery.isPending;

  const identityState = deriveIdentityState(summary?.verificationStatus);
  const firstName = summary?.name?.split(" ")[0] || session.user?.firstName || "متخصص";

  const kpis = [
    {
      label: "فرصت‌های کاری",
      value: (summary?.newOpportunities ?? 0).toLocaleString("fa-IR"),
      hint: "درخواست باز در بازار",
      icon: <FileText size={16} />,
      color: "text-accent",
      href: "/specialist/opportunities",
    },
    {
      label: "پیشنهادهای فعال",
      value: (summary?.activeOffers ?? 0).toLocaleString("fa-IR"),
      hint: "آفر در انتظار پاسخ",
      icon: <Clock size={16} />,
      color: "text-warning",
      href: "/specialist/offers",
    },
    {
      label: "پروژه‌های در حال اجرا",
      value: (summary?.activeProjects ?? 0).toLocaleString("fa-IR"),
      hint: "پروژه فعال",
      icon: <Briefcase size={16} />,
      color: "text-info",
      href: "/specialist/projects",
    },
    {
      label: "درآمد ماه جاری",
      value: formatToman(summary?.monthlyEarnings ?? 0),
      hint: "تسویه شده در ۳۰ روز",
      icon: <TrendingUp size={16} />,
      color: "text-success",
      href: "/specialist/earnings",
    },
    {
      label: "امتیاز عملکرد",
      value:
        summary && summary.rating > 0
          ? summary.rating.toLocaleString("fa-IR", { maximumFractionDigits: 1 })
          : "۵.۰",
      hint: `${(summary?.totalReviews ?? 0).toLocaleString("fa-IR")} نظر ثبت شده`,
      icon: <Star size={16} />,
      color: "text-warning",
      href: summary?.id ? `/specialists/${summary.id}` : "/specialist/profile",
    },
    {
      label: "مبالغ تسویه‌شده",
      value: formatToman(summary?.availableBalance ?? 0),
      hint: "قابل واریز به شبا",
      icon: <Wallet size={16} />,
      color: "text-success",
      href: "/specialist/earnings",
    },
  ];

  return (
    <AppPage>
      <div className="space-y-8">
        <PageHeader
          eyebrow="میز کار متخصص"
          title={`سلام، ${firstName} گرامی`}
          description="فرصت‌های جدید را بررسی کنید، برای درخواست‌ها آفر ارسال کنید و درآمد ثبت‌شده و تسویه را شفاف پیگیری کنید."
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={identityStateBadgeVariant(identityState)} size="sm">
                {identityState === "approved"
                  ? <CheckCircle size={12} className="ml-1" />
                  : identityState === "pending" || identityState === "under_review"
                    ? <Clock size={12} className="ml-1" />
                    : <AlertTriangle size={12} className="ml-1" />}
                {identityStateLabelFa(identityState)}
              </Badge>
              <Badge variant="info" size="sm">
                <ShieldCheck size={12} className="ml-1" />
                امتیاز اعتماد: {(summary?.trustScore ?? 95).toLocaleString("fa-IR")}
              </Badge>
              <Link href="/chat" onClick={playClickTick}>
                <Button variant="ghost" size="sm">
                  <MessageSquare size={15} />
                  پیام‌ها
                </Button>
              </Link>
            </div>
          }
        />

        {loading ? (
          <KpiSkeleton count={6} />
        ) : (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            {kpis.map((stat) => (
              <Link
                key={stat.label}
                href={stat.href}
                onClick={playClickTick}
                className="surface-card surface-card-hover card-lift block p-4"
              >
                <div className={`${stat.color} mb-2`}>{stat.icon}</div>
                <div className="num-tabular truncate text-base font-bold text-text" dir="ltr">
                  {stat.value}
                </div>
                <div className="mt-1 text-xs font-medium text-text-secondary">{stat.label}</div>
                <div className="mt-0.5 text-[11px] text-text-muted">{stat.hint}</div>
              </Link>
            ))}
          </div>
        )}

        {/* ── Permanent احراز صلاحیت path — never lets the specialist get lost ── */}
        <QualificationCenterCard
          data={qualifications}
          loading={qualificationsQuery.isPending}
        />

        <Link
          href="/specialist/services"
          onClick={playClickTick}
          className="surface-card surface-card-hover card-lift block p-5"
        >
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-text">نحوه ارائه خدمات</h2>
              <p className="mt-1 text-xs leading-relaxed text-text-secondary">
                آنلاین، حضوری یا در محل مشتری — فقط تنظیمات مرتبط هر خدمت نمایش داده می‌شود.
              </p>
            </div>
            <ChevronLeft size={16} className="shrink-0 text-text-faint" />
          </div>
        </Link>

        <section>
          <SectionHeader
            icon={<Search size={16} />}
            title="فرصت‌های جدید بازار خدمات"
            href="/specialist/opportunities"
            hrefLabel="مشاهده تمامی فرصت‌ها"
          />

          {loading ? (
            <div className="space-y-3">
              {Array.from({ length: 3 }).map((_, i) => (
                <CardSkeleton key={i} />
              ))}
            </div>
          ) : opportunities.length === 0 ? (
            <div className="surface-card">
              <EmptyState
                icon={<Search size={32} />}
                title="درخواست جدیدی یافت نشد"
                description="به‌زودی درخواست‌های جدید کارفرمایان در این بخش قرار می‌گیرد."
              />
            </div>
          ) : (
            <div className="space-y-3">
              {opportunities.slice(0, 4).map((opp) => (
                <RequestCard
                  key={opp.id}
                  href={`/specialist/opportunities/${opp.id}`}
                  title={opp.title}
                  description={opp.description}
                  categoryName={opp.categoryName}
                  isUrgent={opp.isUrgent}
                  offerCount={opp.offerCount}
                  createdAt={opp.createdAt}
                  budgetMin={opp.budgetMin}
                  budgetMax={opp.budgetMax}
                  location={[opp.provinceName, opp.cityName].filter(Boolean).join("، ") || undefined}
                  onClick={playClickTick}
                />
              ))}
            </div>
          )}
        </section>
      </div>
    </AppPage>
  );
}
