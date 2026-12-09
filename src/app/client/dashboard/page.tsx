"use client";

import Link from "next/link";
import {
  Plus,
  MessageSquare,
  Star,
  Clock,
  Compass,
  FileText,
  CreditCard,
  AlertCircle,
  LifeBuoy,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { CardSkeleton } from "@/components/ui/Skeleton";
import { PageHeader } from "@/components/ui/PageHeader";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { ErrorState } from "@/components/ui/ErrorState";
import { AppPage } from "@/components/layout/AppPage";
import { RequestCard } from "@/components/marketplace/RequestCard";
import { SpecialistCard } from "@/components/marketplace/SpecialistCard";
import { useCurrentUser } from "@/core/hooks/useCurrentUser";
import { playClickTick } from "@/core/sound/soundEngine";
import { useRequestsQuery } from "@/core/hooks/queries/requests";
import { useConversationsQuery } from "@/core/hooks/queries/chat";
import { useTopSpecialistsQuery } from "@/core/hooks/queries/dashboard";
import {
  getCustomerRequestNextAction,
  isCustomerRequestOpen,
} from "@/core/client/customerRequestNextAction";

export default function ClientDashboard() {
  const session = useCurrentUser();
  const role = session.user?.role || "client";

  // P6: dashboard widgets are TanStack server state (30 s cache) — requests,
  // top specialists and recent conversations reuse the same keys as the
  // requests / chat pages, so navigating between them never refetches.
  const requestsQuery = useRequestsQuery(role);
  const specialistsQuery = useTopSpecialistsQuery();
  const conversationsQuery = useConversationsQuery(session.user?.id ?? null);

  const requests = requestsQuery.data ?? [];
  const specialists = specialistsQuery.data ?? [];
  const conversations = (conversationsQuery.data ?? []).slice(0, 4);
  const loading = requestsQuery.isPending;
  const loadError = requestsQuery.isError;
  const specialistsLoading = specialistsQuery.isPending;

  const loadRequests = () => {
    void requestsQuery.refetch();
  };

  const openRequests = requests.filter((r) => isCustomerRequestOpen(r.status));
  const attentionItems = openRequests
    .map((r) => ({ request: r, next: getCustomerRequestNextAction(r.status, r.id) }))
    .filter((item) => item.next?.attention)
    .slice(0, 3);
  const firstName = session.user?.firstName || "کارفرما";

  return (
    <AppPage>
      <div className="space-y-8">
        <PageHeader
          eyebrow="میز کار کارفرما"
          title={`سلام، ${firstName} گرامی`}
          description="سفارش‌های خود را پیگیری کنید، متخصصان برتر را انتخاب کنید و وضعیت مالی معامله را شفاف دنبال کنید."
          actions={
            <>
              <Link href="/explore" onClick={playClickTick}>
                <Button size="md" variant="secondary">
                  <Compass size={16} />
                  کاوش در بازار
                </Button>
              </Link>
              <Link href="/client/create-request" onClick={playClickTick}>
                <Button size="md" className="cta-shine">
                  <Plus size={16} />
                  ثبت سفارش جدید
                </Button>
              </Link>
            </>
          }
        />

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Link
            href="/client/requests"
            onClick={playClickTick}
            className="surface-card surface-card-hover card-lift p-4 text-center"
          >
            <FileText size={18} className="mx-auto mb-1.5 text-accent" />
            <div className="text-xs font-bold text-text">سفارش‌های من</div>
            <div className="num-tabular mt-0.5 text-[11px] text-text-muted">
              {requests.length.toLocaleString("fa-IR")} درخواست
            </div>
          </Link>
          <Link href="/chat" onClick={playClickTick} className="surface-card surface-card-hover card-lift p-4 text-center">
            <MessageSquare size={18} className="mx-auto mb-1.5 text-info" />
            <div className="text-xs font-bold text-text">گفتگوها</div>
            <div className="num-tabular mt-0.5 text-[11px] text-text-muted">
              {conversations.length.toLocaleString("fa-IR")} فعال
            </div>
          </Link>
          <Link
            href="/client/payments"
            onClick={playClickTick}
            className="surface-card surface-card-hover card-lift p-4 text-center"
          >
            <CreditCard size={18} className="mx-auto mb-1.5 text-success" />
            <div className="text-xs font-bold text-text">تراکنش‌ها</div>
            <div className="mt-0.5 text-[11px] text-text-muted">پرداخت و تسویه</div>
          </Link>
          <Link
            href="/client/favorites"
            onClick={playClickTick}
            className="surface-card surface-card-hover card-lift p-4 text-center"
          >
            <Star size={18} className="mx-auto mb-1.5 text-warning" />
            <div className="text-xs font-bold text-text">نشان‌شده‌ها</div>
            <div className="mt-0.5 text-[11px] text-text-muted">متخصصان منتخب</div>
          </Link>
          {/* Every user can always find the record of their own tickets:
              the list, the thread and the per-ticket history. */}
          <Link
            href="/support"
            onClick={playClickTick}
            className="surface-card surface-card-hover card-lift p-4 text-center"
          >
            <LifeBuoy size={18} className="mx-auto mb-1.5 text-info" />
            <div className="text-xs font-bold text-text">تیکت‌ها و سوابق</div>
            <div className="mt-0.5 text-[11px] text-text-muted">پیگیری و تاریخچه</div>
          </Link>
        </div>

        {!loading && !loadError && attentionItems.length > 0 && (
          <section>
            <SectionHeader icon={<AlertCircle size={16} className="text-warning" />} title="نیازمند اقدام شما" />
            <div className="space-y-3">
              {attentionItems.map(({ request: req, next }) => {
                if (!next) return null;
                return (
                  <RequestCard
                    key={req.id}
                    href={next.href}
                    title={req.title}
                    status={req.status}
                    isUrgent={req.isUrgent}
                    highlight
                    onClick={playClickTick}
                    footer={<p className="text-xs font-bold text-warning">{next.label}</p>}
                  />
                );
              })}
            </div>
          </section>
        )}

        <section>
          <SectionHeader
            icon={<Clock size={16} />}
            title="سفارش‌های جاری شما"
            href="/client/requests"
            hrefLabel="مشاهده همه"
          />

          {loading ? (
            <div className="space-y-3">
              {Array.from({ length: 3 }).map((_, i) => (
                <CardSkeleton key={i} />
              ))}
            </div>
          ) : loadError ? (
            <ErrorState
              title="سفارش‌ها در دسترس نیستند"
              description="ارتباط با سرور برقرار نشد. دوباره تلاش کنید."
              retryLabel="تلاش مجدد"
              onRetry={loadRequests}
            />
          ) : openRequests.length === 0 ? (
            <div className="surface-card">
              <EmptyState
                icon={<FileText size={32} />}
                title="سفارش فعالی ندارید"
                description="نیاز خود را ثبت کنید تا متخصصان واجد شرایط به شما پیشنهاد ارسال کنند."
                action={
                  <div className="flex justify-center gap-2">
                    <Link href="/client/create-request" onClick={playClickTick}>
                      <Button size="sm">ثبت سفارش جدید</Button>
                    </Link>
                    <Link href="/explore" onClick={playClickTick}>
                      <Button variant="outline" size="sm">
                        کاوش در بازار
                      </Button>
                    </Link>
                  </div>
                }
              />
            </div>
          ) : (
            <div className="space-y-3">
              {openRequests.slice(0, 5).map((req) => {
                const next = getCustomerRequestNextAction(req.status, req.id);
                return (
                  <RequestCard
                    key={req.id}
                    href={`/client/requests/${req.id}`}
                    title={req.title}
                    categoryName={req.categoryName}
                    status={req.status}
                    isUrgent={req.isUrgent}
                    offerCount={req.offerCount}
                    createdAt={req.createdAt}
                    onClick={playClickTick}
                    footer={
                      next && (
                        <p className={`text-xs ${next.attention ? "font-bold text-warning" : "text-text-muted"}`}>
                          قدم بعدی: {next.label}
                        </p>
                      )
                    }
                  />
                );
              })}
            </div>
          )}
        </section>

        {(specialistsLoading || specialists.length > 0) && (
          <section>
            <SectionHeader
              icon={<Star size={16} className="text-warning" />}
              title="متخصص‌های پیشنهادی با بالاترین امتیاز"
              href="/specialists"
              hrefLabel="مشاهده همه متخصصین"
            />
            {specialistsLoading ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {Array.from({ length: 4 }).map((_, i) => (
                  <CardSkeleton key={i} />
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {specialists.slice(0, 4).map((sp) => (
                  <SpecialistCard
                    key={sp.id}
                    href={`/specialists/${sp.id}`}
                    name={sp.name}
                    rating={sp.rating}
                    completedJobs={sp.completedJobs}
                    trustScore={sp.trustScore}
                    skills={sp.skills}
                    compact
                    onClick={playClickTick}
                  />
                ))}
              </div>
            )}
          </section>
        )}
      </div>
    </AppPage>
  );
}
