"use client";

import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowRight,
  CheckCircle,
  Clock,
  FileText,
  MessageSquare,
  Send,
  XCircle,
  Eye,
  Pencil,
  Trash2,
  Paperclip,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Tabs } from "@/components/ui/Tabs";
import { EmptyState } from "@/components/ui/EmptyState";
import { CardSkeleton } from "@/components/ui/Skeleton";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { showToast } from "@/components/ui/Toast";
import { AppPage } from "@/components/layout/AppPage";
import { PageHeader } from "@/components/ui/PageHeader";
import { formatRelativeTime, formatToman } from "@/core/utils/jalali";
import { playClickTick } from "@/core/sound/soundEngine";
import { useOffersQuery, useCancelOfferMutation } from "@/core/hooks/queries/offers";

interface Offer {
  id: string;
  requestId: string;
  price: number;
  estimatedDays: number | null;
  description: string | null;
  attachments: string[];
  status: string;
  createdAt: string;
  updatedAt: string;
  requestTitle: string | null;
  requestStatus: string | null;
  categoryName: string | null;
  clientName: string | null;
}

type StatusVariant = "default" | "success" | "warning" | "danger" | "info";
const statusMap: Record<string, { label: string; variant: StatusVariant; icon: React.ReactNode }> = {
  pending: { label: "در انتظار بررسی", variant: "warning", icon: <Clock size={12} /> },
  accepted: { label: "پذیرفته شده", variant: "success", icon: <CheckCircle size={12} /> },
  rejected: { label: "رد شده", variant: "danger", icon: <XCircle size={12} /> },
  withdrawn: { label: "پس گرفته شده", variant: "default", icon: <XCircle size={12} /> },
  expired: { label: "منقضی شده", variant: "danger", icon: <Clock size={12} /> },
};

export default function SpecialistOffersPage() {
  const searchParams = useSearchParams();
  const [activeTab, setActiveTab] = useState(searchParams.get("tab") || "all");
  const [cancelTarget, setCancelTarget] = useState<Offer | null>(null);

  // P6: offers are TanStack server state; cancelling invalidates the shared
  // ["offers"] cache so the tab counts + totals refresh from server truth.
  const offersQuery = useOffersQuery();
  const cancelMutation = useCancelOfferMutation();

  const offers = offersQuery.data ?? [];
  const loading = offersQuery.isPending;
  const cancelling = cancelMutation.isPending;

  const filtered = activeTab === "all" ? offers : offers.filter((o) => o.status === activeTab);

  const totalValue = offers
    .filter((o) => o.status === "accepted")
    .reduce((sum, o) => sum + Number(o.price || 0), 0);

  const cancelOffer = () => {
    if (!cancelTarget) return;
    playClickTick();
    cancelMutation.mutate(cancelTarget.id, {
      onSuccess: () => {
        showToast("success", "پیشنهاد شما پس گرفته شد");
        setCancelTarget(null);
      },
      onError: (err) => {
        showToast("error", err instanceof Error ? err.message : "خطا در لغو پیشنهاد");
      },
    });
  };

  return (
    <AppPage maxWidth="4xl">
      <div className="space-y-6">
        <PageHeader
          backHref="/specialist/dashboard"
          backLabel="بازگشت به میز کار"
          title="پیشنهادهای ارسالی من"
          actions={
            <Link href="/specialist/opportunities">
              <Button size="sm" variant="outline">فرصت‌های جدید</Button>
            </Link>
          }
        />

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            { label: "کل پیشنهادها", value: offers.length.toLocaleString("fa-IR"), color: "text-accent" },
            { label: "در انتظار بررسی", value: offers.filter((o) => o.status === "pending").length.toLocaleString("fa-IR"), color: "text-warning" },
            { label: "پذیرفته شده", value: offers.filter((o) => o.status === "accepted").length.toLocaleString("fa-IR"), color: "text-success" },
            { label: "ارزش موفق", value: formatToman(totalValue), color: "text-success" },
          ].map((stat) => (
            <div key={stat.label} className="surface-card p-4">
              <div className={`num-tabular text-base font-bold ${stat.color}`}>{stat.value}</div>
              <div className="mt-0.5 text-[10px] text-text-muted">{stat.label}</div>
            </div>
          ))}
        </div>

        <Tabs
          tabs={[
            { id: "all", label: "همه آفرها", count: offers.length },
            { id: "pending", label: "در انتظار", count: offers.filter((o) => o.status === "pending").length },
            { id: "accepted", label: "پذیرفته شده", count: offers.filter((o) => o.status === "accepted").length },
            { id: "rejected", label: "رد شده", count: offers.filter((o) => o.status === "rejected").length },
            { id: "expired", label: "منقضی شده", count: offers.filter((o) => o.status === "expired").length },
          ]}
          activeTab={activeTab}
          onChange={setActiveTab}
        >
          {loading ? (
            <div className="space-y-3 pt-4">
              {Array.from({ length: 3 }).map((_, i) => <CardSkeleton key={i} />)}
            </div>
          ) : filtered.length === 0 ? (
            <div className="pt-4">
              <div className="surface-card">
                <EmptyState
                  icon={<Send size={32} />}
                  title="پیشنهادی در این وضعیت یافت نشد"
                  description="از بخش فرصت‌ها برای درخواست‌های جدید پیشنهاد ارسال کنید."
                  action={
                    <Link href="/specialist/opportunities">
                      <Button className="bg-blue-600 hover:bg-blue-500 text-xs font-bold rounded-xl">مشاهده فرصت‌ها</Button>
                    </Link>
                  }
                />
              </div>
            </div>
          ) : (
            <div className="space-y-3 pt-4">
              {filtered.map((offer) => {
                const status = statusMap[offer.status] || statusMap.pending;
                return (
                  <div
                    key={offer.id}
                    className="surface-card surface-card-hover card-lift p-5"
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap mb-1 text-xs">
                          <Badge variant={status.variant} size="sm">
                            <span className="flex items-center gap-1">{status.icon}{status.label}</span>
                          </Badge>
                          {offer.categoryName && <Badge variant="info" size="sm">{offer.categoryName}</Badge>}
                          {offer.clientName && (
                            <span className="text-[11px] text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-md">
                              مشتری: {offer.clientName}
                            </span>
                          )}
                        </div>
                        <h3 className="font-bold text-sm text-white mb-1">{offer.requestTitle || "درخواست"}</h3>
                        <p className="text-xs text-zinc-300 line-clamp-2 leading-relaxed mb-3">
                          {offer.description}
                        </p>
                        <div className="flex items-center gap-4 text-xs text-zinc-400 flex-wrap">
                          <span className="text-emerald-400 font-bold">{formatToman(offer.price)}</span>
                          <span>{offer.estimatedDays?.toLocaleString("fa-IR")} روز کاری</span>
                          <span className="text-zinc-500">{formatRelativeTime(offer.createdAt)}</span>
                        </div>
                      </div>

                      <div className="flex flex-col gap-1.5 shrink-0">
                        <Link href={`/specialist/opportunities/${offer.requestId}`}>
                          <Button variant="outline" size="sm" className="w-full text-xs border-zinc-800">
                            <Eye size={13} className="ml-1" />
                            مشاهده
                          </Button>
                        </Link>
                        {offer.status === "pending" && (
                          <Button variant="danger" size="sm" className="w-full text-xs" onClick={() => setCancelTarget(offer)}>
                            <Trash2 size={13} className="ml-1" />
                            لغو
                          </Button>
                        )}
                        {offer.status === "accepted" && (
                          <Link href="/chat">
                            <Button size="sm" className="w-full bg-emerald-600 hover:bg-emerald-500 text-xs font-bold">
                              <MessageSquare size={13} className="ml-1" />
                              گفتگو
                            </Button>
                          </Link>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Tabs>
      </div>

      <ConfirmDialog
        open={cancelTarget !== null}
        onClose={() => setCancelTarget(null)}
        onConfirm={cancelOffer}
        loading={cancelling}
        title="لغو پیشنهاد"
        description={
          cancelTarget
            ? `پیشنهاد ${formatToman(cancelTarget.price)} برای «${cancelTarget.requestTitle || "درخواست"}» پس گرفته می‌شود.`
            : ""
        }
        confirmText="بله، لغو شود"
        variant="danger"
      />
    </AppPage>
  );
}
