"use client";

import Link from "next/link";
import {
  FileSpreadsheet,
  LayoutDashboard,
  Receipt,
  ShieldCheck,
  Download,
  ChevronLeft,
} from "lucide-react";
import { RolePanelShell, type PanelNavItem } from "@/components/staff/RolePanelShell";
import { Button } from "@/components/ui/Button";
import { showToast, ToastContainer } from "@/components/ui/Toast";
import { playClickTick } from "@/core/sound/soundEngine";

const navItems: PanelNavItem[] = [
  { href: "/finance", label: "داشبورد مالی", icon: <LayoutDashboard size={18} /> },
  { href: "/admin/finance", label: "تراکنش‌ها", icon: <Receipt size={18} /> },
  { href: "/admin/reports/finance", label: "گزارش مالی", icon: <FileSpreadsheet size={18} /> },
];

export default function FinancePanel() {
  const exportReport = () => {
    playClickTick();
    showToast("info", "گزارش محافظت‌شده در حال آماده‌سازی است...");
    window.location.assign("/api/finance/export");
  };

  return (
    <RolePanelShell
      roleKey="financial_manager"
      roleLabel="مدیر مالی"
      title="میز کار مدیریت مالی"
      subtitle="گزارش‌های مالی فقط از داده‌های ثبت‌شده در سامانه نمایش داده می‌شوند."
      navItems={navItems}
      accent="amber"
    >
      <ToastContainer />
      <div className="space-y-6 font-sans">
        <section className="rounded-3xl border border-amber-500/20 bg-amber-500/5 p-6 sm:p-8">
          <div className="flex items-start gap-4">
            <ShieldCheck size={24} className="mt-1 shrink-0 text-amber-300" />
            <div>
              <h2 className="text-base font-bold text-white">نمایش نمونه‌های ساختگی حذف شد</h2>
              <p className="mt-2 max-w-3xl text-sm leading-7 text-zinc-300">
                این صفحه دیگر صف تسویه یا ارقام نمونه را به‌عنوان داده واقعی نشان نمی‌دهد. برای بررسی پرداخت‌ها، بازپرداخت‌ها و برداشت‌های ثبت‌شده از داشبورد عملیاتی استفاده کنید.
              </p>
              <Link href="/admin/finance" className="mt-4 inline-flex items-center gap-1 text-sm font-bold text-amber-300 hover:text-amber-200">
                مشاهده داده‌های مالی ثبت‌شده
                <ChevronLeft size={16} />
              </Link>
            </div>
          </div>
        </section>

        <section className="rounded-3xl border border-zinc-800 bg-zinc-900/60 p-6 sm:p-8">
          <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
            <div>
              <h2 className="text-base font-bold text-white">خروجی تراکنش‌های ثبت‌شده</h2>
              <p className="mt-1 text-xs leading-6 text-zinc-400">دریافت CSV با کنترل دسترسی و تایید مجدد هویت. داده‌های بانکی محرمانه در این خروجی قرار نمی‌گیرند.</p>
            </div>
            <Button size="sm" className="bg-blue-600 text-xs font-bold hover:bg-blue-500" onClick={exportReport}>
              <Download size={14} className="ml-1" />
              دریافت CSV
            </Button>
          </div>
        </section>
      </div>
    </RolePanelShell>
  );
}
