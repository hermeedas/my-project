"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import {
  CheckCircle,
  CreditCard,
  DollarSign,
  ShieldCheck,
  TrendingUp,
  XCircle,
  Wallet,
  RotateCcw,
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Tabs } from "@/components/ui/Tabs";
import { EmptyState } from "@/components/ui/EmptyState";
import { CardSkeleton } from "@/components/ui/Skeleton";
import { Button } from "@/components/ui/Button";
import { showToast } from "@/components/ui/Toast";
import { StaffPage } from "@/components/layout/StaffPage";
import { authHeaders } from "@/components/auth/session";
import { formatJalaliDate, formatToman } from "@/core/utils/jalali";
import { playClickTick, playSuccessChime } from "@/core/sound/soundEngine";

interface FinanceData {
  summary: {
    totalPayments: number;
    totalAmount: number;
    totalCommission: number;
    escrowHeldCount: number;
    escrowHeldAmount: number;
    escrowSettledAmount: number;
    pendingWithdrawals: number;
    pendingWithdrawalAmount: number;
    withdrawnAmount: number;
    activeRefunds: number;
    refundedAmount: number;
  };
  payments: Array<{
    id: string;
    requestId: string;
    requestTitle: string | null;
    customerName: string | null;
    amount: number;
    customerPayableAmount: number;
    platformFeeAmount: number;
    commissionAmount: number;
    settlementAmount: number;
    status: string;
    gatewayRef: string | null;
    paidAt: string | null;
    createdAt: string;
  }>;
  escrows: Array<{
    id: string;
    requestId: string;
    requestTitle: string | null;
    clientName: string | null;
    specialistName: string | null;
    amount: number;
    commissionAmount: number;
    settlementAmount: number;
    status: string;
    createdAt: string;
  }>;
  refunds: Array<{
    id: string;
    requestId: string;
    requestTitle: string | null;
    customerName: string | null;
    amount: number;
    reason: string;
    status: string;
    reviewNote: string | null;
    createdAt: string;
  }>;
  withdrawals: Array<{
    id: string;
    specialistName: string | null;
    amount: number;
    status: string;
    processedAt: string | null;
    createdAt: string;
  }>;
}

const escrowLabels: Record<string, { label: string; variant: "success" | "warning" | "danger" | "default" | "info" }> = {
  held_in_escrow: { label: "پرداخت محافظت‌شده", variant: "info" },
  service_completed: { label: "تکمیل شده", variant: "warning" },
  release_requested: { label: "در انتظار آزادسازی", variant: "warning" },
  settled: { label: "تسویه شده", variant: "success" },
  refunded: { label: "بازگشت وجه", variant: "danger" },
  refund_processing: { label: "در حال استرداد / تطبیق", variant: "warning" },
  disputed: { label: "اختلاف", variant: "danger" },
};

const refundLabels: Record<string, { label: string; variant: "success" | "warning" | "danger" | "default" | "info" }> = {
  requested: { label: "درخواست شده", variant: "warning" },
  under_review: { label: "در حال بررسی", variant: "warning" },
  approved: { label: "تایید شده", variant: "info" },
  processing: { label: "در انتظار نتیجه درگاه / تطبیق", variant: "warning" },
  rejected: { label: "رد شده", variant: "danger" },
  completed: { label: "تکمیل شد", variant: "success" },
};

const withdrawalLabels: Record<string, { label: string; variant: "success" | "warning" | "danger" | "default" }> = {
  pending: { label: "در انتظار بررسی", variant: "default" },
  processing: { label: "تایید شده، در انتظار انتقال", variant: "warning" },
  completed: { label: "انتقال ثبت‌شده؛ نیازمند مغایرت", variant: "warning" },
  failed: { label: "رد شد", variant: "danger" },
};

export default function AdminFinancePage() {
  const [data, setData] = useState<FinanceData | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState("payments");
  const [processingId, setProcessingId] = useState<string | null>(null);

  const load = () => {
    fetch("/api/admin/finance", { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => {
        if (d.success) setData(d.data);
      })
      .catch(() => showToast("error", "خطا در دریافت اطلاعات مالی"))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const runRefundAction = async (id: string, action: string) => {
    setProcessingId(`${id}:${action}`);
    playClickTick();
    try {
      const res = await fetch(`/api/refunds/${id}/process`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ action }),
      });
      const d = await res.json();
      if (res.ok) {
        playSuccessChime();
        showToast("success", d.message || "انجام شد");
        load();
      } else {
        showToast("error", d.message || "خطا");
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    } finally {
      setProcessingId(null);
    }
  };

  const runWithdrawalAction = async (id: string, action: string) => {
    const providerReference = action === "complete"
      ? window.prompt("شماره پیگیری ثبت‌شده از بانک را وارد کنید. ابتدا انتقال را در سامانه بانکی انجام دهید.")?.trim()
      : undefined;
    if (action === "complete" && (!providerReference || providerReference.length < 4)) return;
    setProcessingId(`${id}:${action}`);
    playClickTick();
    try {
      const res = await fetch(`/api/finance/withdrawals/${id}/process`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ action, providerReference }),
      });
      const d = await res.json();
      if (res.ok) {
        playSuccessChime();
        showToast("success", d.message || "انجام شد");
        load();
      } else {
        showToast("error", d.message || "خطا");
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    } finally {
      setProcessingId(null);
    }
  };

  return (
    <StaffPage title="عملیات مالی بازار (مشاهده و بررسی)" maxWidth="full">
      <Link href="/admin/finance/identity-billing" className="mb-4 inline-block rounded-lg border px-3 py-2 text-sm font-bold">صورتحساب استعلام هویت (محیط آزمایش)</Link>
      <div className="space-y-6">
        {loading ? (
          <div className="space-y-4">
            <CardSkeleton />
            <CardSkeleton />
          </div>
        ) : data ? (
          <>
            {/* Financial Summary */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
              {[
                { label: "پرداخت‌های موفق", value: formatToman(data.summary.totalAmount), hint: `${data.summary.totalPayments.toLocaleString("fa-IR")} تراکنش`, icon: <DollarSign size={20} />, color: "text-blue-400" },
                { label: "درآمد خالص ثبت‌شده پلتفرم", value: formatToman(data.summary.totalCommission), hint: "از دفترکل درآمد، پس از برگشت‌های ثبت‌شده", icon: <TrendingUp size={20} />, color: "text-emerald-400" },
                { label: "در انتظار تسویه", value: formatToman(data.summary.escrowHeldAmount), hint: `${data.summary.escrowHeldCount.toLocaleString("fa-IR")} پروژه فعال`, icon: <ShieldCheck size={20} />, color: "text-amber-400" },
                { label: "انتقال‌های ثبت‌شده", value: formatToman(data.summary.withdrawnAmount), hint: `${data.summary.pendingWithdrawals.toLocaleString("fa-IR")} درخواست در انتظار؛ انتقال ثبت‌شده نیازمند تطبیق است`, icon: <Wallet size={20} />, color: "text-cyan-400" },
                { label: "بازگشت وجه", value: formatToman(data.summary.refundedAmount), hint: `${data.summary.activeRefunds.toLocaleString("fa-IR")} درخواست فعال`, icon: <RotateCcw size={20} />, color: "text-red-400" },
                { label: "مبالغ تسویه‌شده", value: formatToman(data.summary.escrowSettledAmount), hint: "تسویه ثبت‌شده", icon: <CheckCircle size={20} />, color: "text-emerald-400" },
              ].map((s, i) => (
                <div key={i} className="surface-card card-lift p-5">
                  <div className={`${s.color} mb-2`}>{s.icon}</div>
                  <div className="truncate text-lg font-bold text-text" dir="ltr">{s.value}</div>
                  <div className="mt-1 text-xs text-text-secondary">{s.label}</div>
                  <div className="mt-0.5 text-[10px] text-text-muted">{s.hint}</div>
                </div>
              ))}
            </div>

            {/* Tabs: payments / escrows / refunds / withdrawals */}
            <Tabs
              tabs={[
                { id: "payments", label: "پرداخت‌ها", count: data.payments.length },
                { id: "escrows", label: "پرداخت محافظت‌شده", count: data.escrows.length },
                { id: "refunds", label: "بازگشت وجه", count: data.refunds.length },
                { id: "withdrawals", label: "برداشت‌ها", count: data.withdrawals.length },
              ]}
              activeTab={activeTab}
              onChange={(tab) => {
                playClickTick();
                setActiveTab(tab);
              }}
            >
              {activeTab === "payments" && (
                data.payments.length === 0 ? (
                  <EmptyState icon={<CreditCard size={40} className="text-zinc-600" />} title="پرداختی ثبت نشده است" />
                ) : (
                  <div className="overflow-x-auto rounded-2xl border border-border bg-surface">
                    <table className="data-table min-w-[720px]">
                      <thead>
                        <tr>
                          <th className="text-right px-4 py-3.5 font-medium">درخواست</th>
                          <th className="text-right px-4 py-3.5 font-medium">مشتری</th>
                          <th className="text-right px-4 py-3.5 font-medium">دریافتی مشتری</th>
                          <th className="text-right px-4 py-3.5 font-medium">درآمد پلتفرم</th>
                          <th className="text-right px-4 py-3.5 font-medium">وضعیت</th>
                          <th className="text-right px-4 py-3.5 font-medium">تاریخ</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.payments.map((p) => (
                          <tr key={p.id} className="border-b border-zinc-800/60 hover:bg-zinc-900/80 transition-colors">
                            <td className="px-4 py-3.5 max-w-[220px] truncate">
                              <Link href={`/requests/${p.requestId}`} className="font-bold text-white hover:text-blue-400">{p.requestTitle || p.requestId}</Link>
                            </td>
                            <td className="px-4 py-3.5 text-zinc-300">{p.customerName || "—"}</td>
                            <td className="px-4 py-3.5 font-bold text-white">{formatToman(p.customerPayableAmount)}</td>
                            <td className="px-4 py-3.5 text-emerald-400">{formatToman(p.platformFeeAmount)}</td>
                            <td className="px-4 py-3.5">
                              <Badge variant="success" size="sm">{p.status === "paid" ? "پرداخت شد" : p.status}</Badge>
                            </td>
                            <td className="px-4 py-3.5 text-zinc-400">{formatJalaliDate(p.paidAt || p.createdAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )
              )}

              {activeTab === "escrows" && (
                data.escrows.length === 0 ? (
                  <EmptyState icon={<ShieldCheck size={40} className="text-zinc-600" />} title="پرداخت محافظت‌شده‌ای ثبت نشده است" />
                ) : (
                  <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl overflow-x-auto shadow-xl">
                    <table className="w-full text-xs min-w-[760px]">
                      <thead>
                        <tr className="border-b border-zinc-800 bg-zinc-950/80 text-zinc-400">
                          <th className="text-right px-4 py-3.5 font-medium">درخواست</th>
                          <th className="text-right px-4 py-3.5 font-medium">مشتری</th>
                          <th className="text-right px-4 py-3.5 font-medium">متخصص</th>
                          <th className="text-right px-4 py-3.5 font-medium">مبلغ</th>
                          <th className="text-right px-4 py-3.5 font-medium">سهم متخصص</th>
                          <th className="text-right px-4 py-3.5 font-medium">وضعیت</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.escrows.map((e) => {
                          const meta = escrowLabels[e.status] || { label: e.status, variant: "default" as const };
                          return (
                            <tr key={e.id} className="border-b border-zinc-800/60 hover:bg-zinc-900/80 transition-colors">
                              <td className="px-4 py-3.5 max-w-[200px] truncate">
                                <Link href={`/requests/${e.requestId}`} className="font-bold text-white hover:text-blue-400">{e.requestTitle || e.requestId}</Link>
                              </td>
                              <td className="px-4 py-3.5 text-zinc-300">{e.clientName || "—"}</td>
                              <td className="px-4 py-3.5 text-zinc-300">{e.specialistName || "—"}</td>
                              <td className="px-4 py-3.5 text-zinc-300">{formatToman(e.amount)}</td>
                              <td className="px-4 py-3.5 font-bold text-emerald-400">{formatToman(e.settlementAmount)}</td>
                              <td className="px-4 py-3.5">
                                <Badge variant={meta.variant} size="sm">{meta.label}</Badge>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )
              )}

              {activeTab === "refunds" && (
                data.refunds.length === 0 ? (
                  <EmptyState icon={<RotateCcw size={40} className="text-zinc-600" />} title="درخواست بازگشت وجهی ثبت نشده است" />
                ) : (
                  <div className="space-y-3">
                    {data.refunds.map((r) => {
                      const meta = refundLabels[r.status] || { label: r.status, variant: "default" as const };
                      const actionable = ["requested", "under_review"].includes(r.status);
                      return (
                        <div key={r.id} className="bg-zinc-900/60 border border-zinc-800/80 rounded-2xl p-4">
                          <div className="flex items-start justify-between gap-4 flex-wrap">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 flex-wrap mb-1">
                                <Link href={`/client/requests/${r.requestId}`} className="font-bold text-sm text-white hover:text-blue-400">
                                  {r.requestTitle || r.requestId}
                                </Link>
                                <Badge variant={meta.variant} size="sm">{meta.label}</Badge>
                              </div>
                              <p className="text-xs text-zinc-300">{r.customerName} • {r.reason}</p>
                              <p className="text-[10px] text-zinc-400 mt-0.5">{formatJalaliDate(r.createdAt)} • {formatToman(r.amount)}</p>
                              {r.reviewNote && (
                                <p className="text-[10px] text-zinc-400 mt-1">یادداشت: {r.reviewNote}</p>
                              )}
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              {actionable && (
                                <>
                                  <Button size="sm" variant="success" className="text-xs font-bold" loading={processingId === `${r.id}:approve`} onClick={() => void runRefundAction(r.id, "approve")}>
                                    <CheckCircle size={14} className="ml-1" />
                                    تایید
                                  </Button>
                                  <Button size="sm" variant="danger" className="text-xs font-bold" loading={processingId === `${r.id}:reject`} onClick={() => void runRefundAction(r.id, "reject")}>
                                    <XCircle size={14} className="ml-1" />
                                    رد
                                  </Button>
                                </>
                              )}
                              {r.status === "approved" && (
                                <Button size="sm" className="bg-blue-600 hover:bg-blue-500 text-xs font-bold" loading={processingId === `${r.id}:complete`} onClick={() => void runRefundAction(r.id, "complete")}>
                                  <RotateCcw size={14} className="ml-1" />
                                  اجرای بازگشت وجه
                                </Button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )
              )}

              {activeTab === "withdrawals" && (
                data.withdrawals.length === 0 ? (
                  <EmptyState icon={<Wallet size={40} className="text-zinc-600" />} title="درخواست برداشتی ثبت نشده است" />
                ) : (
                  <div className="space-y-3">
                    {data.withdrawals.map((w) => {
                      const meta = withdrawalLabels[w.status] || { label: w.status, variant: "default" as const };
                      const actionable = ["pending", "processing"].includes(w.status);
                      return (
                        <div key={w.id} className="bg-zinc-900/60 border border-zinc-800/80 rounded-2xl p-4">
                          <div className="flex items-start justify-between gap-4 flex-wrap">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 flex-wrap mb-1">
                                <span className="font-bold text-sm text-white">{w.specialistName || "متخصص"}</span>
                                <Badge variant={meta.variant} size="sm">{meta.label}</Badge>
                              </div>
                              <p className="text-xs font-bold text-emerald-400">{formatToman(w.amount)}</p>
                              <p className="text-[10px] text-zinc-400 mt-0.5">{formatJalaliDate(w.createdAt)}{w.processedAt ? ` • پردازش: ${formatJalaliDate(w.processedAt)}` : ""}</p>
                            </div>
                            {actionable && (
                              <div className="flex items-center gap-2 shrink-0">
                                {w.status === "pending" ? (
                                  <Button size="sm" variant="success" className="text-xs font-bold" loading={processingId === `${w.id}:approve`} onClick={() => void runWithdrawalAction(w.id, "approve")}>
                                    <CheckCircle size={14} className="ml-1" />
                                    تایید برای انتقال
                                  </Button>
                                ) : (
                                  <Button size="sm" variant="success" className="text-xs font-bold" loading={processingId === `${w.id}:complete`} onClick={() => void runWithdrawalAction(w.id, "complete")}>
                                    <CheckCircle size={14} className="ml-1" />
                                    ثبت پیگیری انتقال
                                  </Button>
                                )}
                                {w.status === "pending" && (
                                  <Button size="sm" variant="danger" className="text-xs font-bold" loading={processingId === `${w.id}:reject`} onClick={() => void runWithdrawalAction(w.id, "reject")}>
                                    <XCircle size={14} className="ml-1" />
                                    رد
                                  </Button>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )
              )}
            </Tabs>
          </>
        ) : (
          <EmptyState icon={<DollarSign size={40} />} title="خطا در دریافت اطلاعات مالی" />
        )}
      </div>
    </StaffPage>
  );
}
