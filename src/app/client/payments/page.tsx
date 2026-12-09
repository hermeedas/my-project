"use client";

import { useState } from "react";
import Link from "next/link";
import {
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle,
  Clock,
  CreditCard,
  DollarSign,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Tabs } from "@/components/ui/Tabs";
import { EmptyState } from "@/components/ui/EmptyState";
import { CardSkeleton } from "@/components/ui/Skeleton";
import { PageHeader } from "@/components/ui/PageHeader";
import { AppPage } from "@/components/layout/AppPage";
import { formatJalaliDate, formatToman } from "@/core/utils/jalali";
import { playClickTick } from "@/core/sound/soundEngine";
import { usePaymentsQuery } from "@/core/hooks/queries/payments";

interface PaymentRecord {
  id: string;
  requestId: string;
  requestTitle: string | null;
  amount: number;
  commissionAmount: number;
  settlementAmount: number;
  status: string;
  gatewayRef: string | null;
  paidAt: string | null;
  createdAt: string;
  escrowStatus: string | null;
  refundStatus: string | null;
}

type StatusVariant = "default" | "success" | "warning" | "danger" | "info";
const statusMap: Record<string, { label: string; variant: StatusVariant; icon: React.ReactNode }> = {
  paid: { label: "پرداخت شده", variant: "info", icon: <CheckCircle size={14} /> },
  held_in_escrow: { label: "پرداخت محافظت‌شده", variant: "warning", icon: <ShieldCheck size={14} /> },
  settled: { label: "تسویه شده", variant: "success", icon: <CheckCircle size={14} /> },
  refunded: { label: "بازگشت داده شد", variant: "danger", icon: <ArrowDownLeft size={14} /> },
  refund_processing: { label: "در انتظار نتیجه بازگشت", variant: "warning", icon: <Clock size={14} /> },
  partially_refunded: { label: "بازگشت جزئی ثبت‌شده", variant: "warning", icon: <ArrowDownLeft size={14} /> },
  cancelled: { label: "لغو شده", variant: "danger", icon: <XCircle size={14} /> },
};

const refundStatusMap: Record<string, { label: string; variant: StatusVariant }> = {
  requested: { label: "درخواست بازگشت", variant: "warning" },
  under_review: { label: "بازگشت در بررسی", variant: "warning" },
  approved: { label: "بازگشت تایید شد", variant: "info" },
  processing: { label: "در انتظار نتیجه درگاه / تطبیق", variant: "warning" },
  rejected: { label: "بازگشت رد شد", variant: "danger" },
  completed: { label: "بازگشت انجام شد", variant: "success" },
};

function effectiveStatus(p: PaymentRecord): string {
  if (p.refundStatus === "completed") return "refunded";
  if (p.escrowStatus === "refunded" || p.status === "refunded") return "refunded";
  return p.escrowStatus || p.status;
}

export default function ClientPaymentsPage() {
  const [activeTab, setActiveTab] = useState("all");

  // P6: payment history is TanStack server state (read-only cache). MONEY
  // SAFETY: no optimistic updates anywhere on this page — the list only ever
  // reflects server truth.
  const paymentsQuery = usePaymentsQuery();
  const payments = paymentsQuery.data ?? [];
  const loading = paymentsQuery.isPending;

  const filtered =
    activeTab === "all"
      ? payments
      : payments.filter((p) => effectiveStatus(p) === activeTab);

  const totalSpent = payments
    .filter((p) => effectiveStatus(p) !== "refunded")
    .reduce((s, p) => s + p.amount, 0);
  const activeEscrow = payments
    .filter((p) => effectiveStatus(p) === "held_in_escrow")
    .reduce((s, p) => s + p.amount, 0);
  const totalRefunded = payments
    .filter((p) => effectiveStatus(p) === "refunded")
    .reduce((s, p) => s + p.amount, 0);

  return (
    <AppPage maxWidth="4xl">
      <div className="space-y-6">
        <PageHeader
          backHref="/client/dashboard"
          backLabel="بازگشت به میز کار"
          title="تاریخچه تراکنش‌ها"
        />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="surface-card p-4">
            <div className="mb-2 flex h-9 w-9 items-center justify-center rounded-xl bg-accent/15 text-accent">
              <DollarSign size={18} />
            </div>
            <div className="num-tabular text-lg font-black text-text">{formatToman(totalSpent)}</div>
            <div className="mt-0.5 text-[11px] text-text-muted">مجموع پرداختی‌های شما</div>
          </div>
          <div className="surface-card p-4">
            <div className="mb-2 flex h-9 w-9 items-center justify-center rounded-xl bg-warning/15 text-warning">
              <ShieldCheck size={18} />
            </div>
            <div className="num-tabular text-lg font-black text-warning">{formatToman(activeEscrow)}</div>
            <div className="mt-0.5 text-[11px] text-text-muted">پرداخت محافظت‌شده در جریان</div>
          </div>
          <div className="surface-card p-4">
            <div className="mb-2 flex h-9 w-9 items-center justify-center rounded-xl bg-success/15 text-success">
              <ArrowDownLeft size={18} />
            </div>
            <div className="num-tabular text-lg font-black text-success">{formatToman(totalRefunded)}</div>
            <div className="mt-0.5 text-[11px] text-text-muted">مجموع مبالغ عودت داده شده</div>
          </div>
        </div>

        <Tabs
          tabs={[
            { id: "all", label: "همه تراکنش‌ها", count: payments.length },
            { id: "held_in_escrow", label: "پرداخت محافظت‌شده" },
            { id: "settled", label: "تسویه شده با متخصص" },
            { id: "refunded", label: "بازگشت داده شده" },
          ]}
          activeTab={activeTab}
          onChange={(tab) => {
            playClickTick();
            setActiveTab(tab);
          }}
        >
          {loading ? (
            <div className="space-y-3 pt-1">
              {Array.from({ length: 3 }).map((_, i) => <CardSkeleton key={i} />)}
            </div>
          ) : filtered.length === 0 ? (
            <div className="surface-card">
              <EmptyState
                icon={<CreditCard size={32} />}
                title="تراکنشی در این وضعیت یافت نشد"
                description="پس از پرداخت برای پروژه‌ها، جزئیات تراکنش‌ها اینجا نمایش داده می‌شود."
              />
            </div>
          ) : (
            <div className="space-y-2.5">
              {filtered.map((p) => {
                const eff = effectiveStatus(p);
                const isRefund = eff === "refunded";
                const status = isRefund
                  ? { label: "بازگشت وجه", variant: "success" as const, icon: <ArrowDownLeft size={13} /> }
                  : statusMap[eff] || { label: p.status, variant: "default" as const, icon: <Clock size={13} /> };
                const refundMeta = p.refundStatus ? refundStatusMap[p.refundStatus] : null;

                return (
                  <div key={p.id} className="surface-card surface-card-hover p-4">
                    <div className="flex items-center justify-between gap-4">
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                          isRefund ? "bg-success/15 text-success" : "bg-accent/15 text-accent"
                        }`}>
                          {isRefund ? <ArrowDownLeft size={16} /> : <ArrowUpRight size={16} />}
                        </div>
                        <div className="min-w-0">
                          <Link href={`/client/requests/${p.requestId}`} onClick={playClickTick} className="block truncate text-sm font-bold text-text hover:text-accent">
                            {p.requestTitle || p.requestId}
                          </Link>
                          <div className="mt-0.5 text-[11px] text-text-muted">
                            {formatJalaliDate(p.paidAt || p.createdAt)}
                          </div>
                        </div>
                      </div>

                      <div className="shrink-0 text-left">
                        <div className={`num-tabular text-sm font-bold ${isRefund ? "text-success" : "text-text"}`}>
                          {isRefund ? "+" : "−"}{formatToman(p.amount)}
                        </div>
                        <div className="mt-1 flex items-center justify-end gap-1">
                          {refundMeta && (
                            <Badge variant={refundMeta.variant} size="sm">{refundMeta.label}</Badge>
                          )}
                          <Badge variant={status.variant} size="sm">
                            <span className="flex items-center gap-1">{status.icon}{status.label}</span>
                          </Badge>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Tabs>
      </div>
    </AppPage>
  );
}
