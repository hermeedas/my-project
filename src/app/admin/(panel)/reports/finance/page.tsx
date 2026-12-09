"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { ArrowRight, DollarSign, TrendingUp, Wallet, RotateCcw, ShieldCheck } from "lucide-react";
import { EmptyState } from "@/components/ui/EmptyState";
import { CardSkeleton } from "@/components/ui/Skeleton";
import { authHeaders } from "@/components/auth/session";
import { formatJalaliDate, formatToman } from "@/core/utils/jalali";
import { playClickTick } from "@/core/sound/soundEngine";

interface FinanceSummary {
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
    commissionAmount: number;
    createdAt: string;
  }>;
}

export default function AdminFinanceReportPage() {
  const [data, setData] = useState<FinanceSummary | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    fetch("/api/admin/finance", { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => {
        if (active && d.success) setData(d.data);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (loading) {
    return (
      <div className="min-h-screen bg-[#050507] p-8 flex items-center justify-center text-xs text-zinc-400">
        در حال تولید و تجمیع گزارش‌های مالی پلتفرم...
      </div>
    );
  }

  if (!data) {
    return (
      <div className="min-h-screen bg-[#050507] text-white p-8 flex items-center justify-center">
        <EmptyState icon={<DollarSign size={40} className="text-zinc-600" />} title="خطا در دریافت گزارش مالی" />
      </div>
    );
  }

  const s = data.summary;

  return (
    <div className="min-h-screen bg-[#050507] text-white flex flex-col font-sans">
      <header className="bg-[#050507]/80 backdrop-blur-xl border-b border-zinc-800/80 sticky top-0 z-30">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Link href="/admin/dashboard" className="flex items-center gap-2 text-xs font-medium text-zinc-400 hover:text-white transition-colors">
              <ArrowRight size={16} />
              <span>پنل مدیریت</span>
            </Link>
            <span className="text-zinc-700">|</span>
            <h1 className="font-bold text-sm text-white">گزارشات تجمیعی مالی و کمیسیون</h1>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6 flex-1 w-full">
        {/* Aggregates */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[
            { label: "درآمد کل (پرداخت‌ها)", value: formatToman(s.totalAmount), icon: <DollarSign size={20} />, color: "text-blue-400" },
            { label: "کمیسیون کاریکسو", value: formatToman(s.totalCommission), icon: <TrendingUp size={20} />, color: "text-emerald-400" },
            { label: "برداشت متخصصان", value: formatToman(s.withdrawnAmount), icon: <Wallet size={20} />, color: "text-cyan-400" },
            { label: "بازگشت وجه", value: formatToman(s.refundedAmount), icon: <RotateCcw size={20} />, color: "text-red-400" },
            { label: "در انتظار تسویه", value: formatToman(s.escrowHeldAmount), icon: <ShieldCheck size={20} />, color: "text-amber-400" },
            { label: "مبالغ تسویه‌شده", value: formatToman(s.escrowSettledAmount), icon: <TrendingUp size={20} />, color: "text-emerald-400" },
            { label: "در انتظار برداشت", value: formatToman(s.pendingWithdrawalAmount), icon: <Wallet size={20} />, color: "text-amber-400" },
            { label: "درخواست‌های فعال بازگشت", value: s.activeRefunds.toLocaleString("fa-IR"), icon: <RotateCcw size={20} />, color: "text-red-400" },
          ].map((r, i) => (
            <div key={i} className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-5 card-lift">
              <div className={`${r.color} mb-2`}>{r.icon}</div>
              <div className="text-base font-bold text-white truncate" dir="ltr">{r.value}</div>
              <div className="text-xs text-zinc-300 mt-1">{r.label}</div>
            </div>
          ))}
        </div>

        {/* Payments table */}
        {data.payments.length === 0 ? (
          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-8 text-center">
            <EmptyState icon={<DollarSign size={40} className="text-zinc-600" />} title="پرداختی برای گزارش وجود ندارد" />
          </div>
        ) : (
          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl overflow-x-auto shadow-xl">
            <table className="w-full text-xs min-w-[680px]">
              <thead>
                <tr className="border-b border-zinc-800 bg-zinc-950/80 text-zinc-400">
                  <th className="text-right px-4 py-3.5 font-medium">تاریخ</th>
                  <th className="text-right px-4 py-3.5 font-medium">درخواست</th>
                  <th className="text-right px-4 py-3.5 font-medium">مشتری</th>
                  <th className="text-right px-4 py-3.5 font-medium">مبلغ ناخالص</th>
                  <th className="text-right px-4 py-3.5 font-medium">کمیسیون</th>
                  <th className="text-right px-4 py-3.5 font-medium">سهم خالص متخصص</th>
                </tr>
              </thead>
              <tbody>
                {data.payments.map((p) => (
                  <tr key={p.id} className="border-b border-zinc-800/60 hover:bg-zinc-900/80 transition-colors">
                    <td className="px-4 py-3.5 text-zinc-400">{formatJalaliDate(p.createdAt)}</td>
                    <td className="px-4 py-3.5 max-w-[220px] truncate font-bold text-white">{p.requestTitle || p.requestId}</td>
                    <td className="px-4 py-3.5 text-zinc-300">{p.customerName || "—"}</td>
                    <td className="px-4 py-3.5 font-bold text-white">{formatToman(p.amount)}</td>
                    <td className="px-4 py-3.5 text-red-400">-{formatToman(p.commissionAmount)}</td>
                    <td className="px-4 py-3.5 font-bold text-emerald-400">+{formatToman(p.amount - p.commissionAmount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </main>
    </div>
  );
}
