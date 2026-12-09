"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Users,
  UserCheck,
  FileText,
  DollarSign,
  AlertCircle,
  TrendingUp,
  Settings,
  Shield,
  ShieldCheck,
  BarChart3,
  MessageSquare,
  Clock,
  Activity,
  Database,
  HardDrive,
  Mail,
  Phone,
  Server,
  Layers,
  UserCog,
  Lock,
  History,
  ChevronLeft,
  CheckCircle,
  Bell,
  Wrench,
  CreditCard,
  AlertTriangle,
  Bot,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { KarixoLogo } from "@/components/ui/KarixoLogo";
import { KpiSkeleton } from "@/components/ui/Skeleton";
import { formatJalaliLong, formatRelativeTime } from "@/core/utils/jalali";
import { useCurrentUser } from "@/core/hooks/useCurrentUser";
import { playClickTick } from "@/core/sound/soundEngine";

interface DashboardData {
  kpis: {
    totalUsers: number;
    activeSpecialists: number;
    activeRequests: number;
    totalRevenue: number;
    totalCommission: number;
    pendingSettlements: number;
    openDisputes: number;
    pendingVerifications: number;
    expiredVerifications: number;
  };
  charts: {
    revenueTrend: { label: string; value: number }[];
    requestTrend: { label: string; value: number }[];
    userGrowth: { label: string; value: number }[];
    conversion: { label: string; value: number }[];
  };
  recentActivity: { id: string; title: string; detail: string; at: string; type: string }[];
  urgentActions: {
    pendingVerifications: number;
    expiredVerifications: number;
    openDisputes: number;
    pendingSettlements: number;
    unansweredTickets: number;
  };
  systemHealth: Record<string, { ok: boolean; label: string; latencyMs?: number }>;
}

function MiniBarChart({ data, color = "#3b82f6", moneyFormat }: { data: { label: string; value: number }[]; color?: string; moneyFormat?: boolean }) {
  const max = Math.max(...data.map((d) => d.value)) || 1;
  return (
    <div className="flex items-end gap-2 h-32" dir="rtl">
      {data.map((point) => (
        <div key={point.label} className="flex-1 flex flex-col items-center gap-1.5 group">
          <span className="text-[9px] text-zinc-400 opacity-0 group-hover:opacity-100 transition-opacity">
            {moneyFormat ? `${(point.value / 1000000).toFixed(0)}M` : point.value.toLocaleString("fa-IR")}
          </span>
          <div className="w-full flex items-end" style={{ height: "90px" }}>
            <div
              className="w-full rounded-t-lg transition-all group-hover:opacity-80"
              style={{ height: `${(point.value / max) * 100}%`, background: `linear-gradient(to top, ${color}, ${color}99)` }}
            />
          </div>
          <span className="text-[9px] text-zinc-400 whitespace-nowrap">{point.label}</span>
        </div>
      ))}
    </div>
  );
}

const activityIcons: Record<string, React.ReactNode> = {
  specialist: <Wrench size={16} />,
  service: <CheckCircle size={16} />,
  payment: <CreditCard size={16} />,
  dispute: <AlertTriangle size={16} />,
  verification: <ShieldCheck size={16} />,
};

export default function AdminDashboard() {
  const router = useRouter();
  const session = useCurrentUser();

  const handleLogout = async () => {
    if (await session.logout()) router.replace("/");
  };
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    fetch("/api/admin/dashboard", { cache: "no-store" })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error("ADMIN_DASHBOARD_UNAVAILABLE");
        return result;
      })
      .then((result) => setData(result.data as DashboardData))
      .catch(() => setError(true));
  }, []);

  const adminLinks = [
    { href: "/admin/agent", label: "پایش ایجنت هوشمند", desc: "نظارت و داوری تصمیمات AI", icon: <Bot size={18} />, color: "text-cyan-400" },
    { href: "/admin/users", label: "مدیریت کاربران", desc: "جستجو و مدیریت کاربران", icon: <Users size={18} />, color: "text-blue-400" },
    { href: "/admin/specialists", label: "مدیریت متخصصین", desc: "بررسی مدارک و تایید", icon: <UserCheck size={18} />, color: "text-emerald-400" },
    { href: "/admin/analytics", label: "تحلیل کسب‌وکار", desc: "نمودار درآمد و KPIها", icon: <BarChart3 size={18} />, color: "text-purple-400" },
    { href: "/admin/finance", label: "مدیریت مالی", desc: "کمیسیون و تسویه‌ها", icon: <DollarSign size={18} />, color: "text-amber-400" },
    { href: "/admin/disputes", label: "مدیریت اختلافات", desc: "بررسی و حل دعاوی", icon: <AlertCircle size={18} />, color: "text-red-400" },
    { href: "/admin/tickets", label: "مدیریت تیکت‌ها", desc: "پشتیبانی و مکالمات", icon: <MessageSquare size={18} />, color: "text-cyan-400" },
    { href: "/admin/tickets/oversight", label: "نظارت بر تیکت‌ها", desc: "SLA، توزیع و عملکرد پشتیبان‌ها", icon: <BarChart3 size={18} />, color: "text-rose-400" },
    { href: "/admin/catalog", label: "مدیریت کاتالوگ خدمات", desc: "دسته‌بندی، تخصص و ریسک (دیتابیس)", icon: <Layers size={18} />, color: "text-emerald-400" },
    { href: "/admin/settings", label: "تنظیمات سیستم", desc: "قوانین و پارامترها", icon: <Settings size={18} />, color: "text-zinc-400" },
    { href: "/admin/system", label: "سلامت سرور و سرویس‌ها", desc: "وضعیت دیتابیس و پیامک", icon: <Shield size={18} />, color: "text-blue-400" },
  ];

  return (
    <div className="flex min-h-screen flex-col bg-bg text-text">
      <header className="sticky top-0 z-30 border-b border-border bg-bg/80 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-[1600px] items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <Link href="/" aria-label="کاریکسو" className="inline-flex shrink-0 items-center">
              <KarixoLogo size={32} priority />
            </Link>
            <span className="text-border-light">|</span>
            <span className="text-xs font-medium text-text-muted">مرکز فرماندهی مدیریت</span>
            <Badge variant="danger" size="sm">SUPER ADMIN</Badge>
          </div>
          <div className="flex items-center gap-2">
            <Link href="/">
              <Button variant="ghost" size="sm">مشاهده سایت</Button>
            </Link>
            <Button variant="ghost" size="sm" onClick={handleLogout} className="text-danger hover:bg-danger/10">
              خروج
            </Button>
          </div>
        </div>
      </header>

      <div className="mx-auto flex w-full max-w-[1600px] flex-1">
        <aside className="hidden min-h-[calc(100vh-64px)] w-64 shrink-0 border-l border-border bg-surface-muted p-3 lg:block">
          <nav className="space-y-0.5">
            {adminLinks.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                onClick={playClickTick}
                className="flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-xs font-medium text-text-muted transition-all hover:bg-surface hover:text-text"
              >
                <span className={link.color}>{link.icon}</span>
                {link.label}
              </Link>
            ))}
          </nav>
        </aside>

        <main className="min-w-0 flex-1 space-y-8 px-4 py-8 sm:px-8">
          <div className="surface-card flex flex-col justify-between gap-4 p-6 sm:flex-row sm:items-center">
            <div>
              <h1 className="mb-1 text-xl font-bold text-text">داشبورد مدیریت کل کاریکسو</h1>
              <p className="text-xs text-text-muted">{formatJalaliLong(new Date())}</p>
            </div>
            <Badge
              variant={data && Object.values(data.systemHealth).every((service) => service.ok) ? "success" : "warning"}
              size="sm"
            >
              <CheckCircle size={13} className="ml-1" />
              {!data ? "وضعیت سرویس‌ها نامشخص" : Object.values(data.systemHealth).every((service) => service.ok) ? "پایش‌های انجام‌شده سالم‌اند" : "یک یا چند سرویس نیازمند پیکربندی/بررسی‌اند"}
            </Badge>
          </div>

          {/* KPIs Grid */}
          <section>
            <h2 className="mb-3 text-sm font-bold text-text-muted">شاخص‌های کلیدی عملکرد پلتفرم</h2>
            {!data ? error ? (
              <div className="flex items-center justify-between gap-4 rounded-2xl border border-danger/20 bg-danger/10 p-5 text-sm">
                <span className="text-text-secondary">داده‌های داشبورد دریافت نشدند؛ ارقام صفر یا تخمینی نمایش داده نمی‌شوند.</span>
                <Button variant="outline" size="sm" onClick={() => window.location.reload()}>تلاش دوباره</Button>
              </div>
            ) : (
              <KpiSkeleton count={8} />
            ) : (
            <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-4">
              {[
                { label: "کل کاربران ثبت‌شده", value: data.kpis.totalUsers.toLocaleString("fa-IR"), icon: <Users size={18} />, color: "text-accent" },
                { label: "متخصصین فعال", value: data.kpis.activeSpecialists.toLocaleString("fa-IR"), icon: <UserCheck size={18} />, color: "text-success" },
                { label: "درخواست‌های باز", value: data.kpis.activeRequests.toLocaleString("fa-IR"), icon: <FileText size={18} />, color: "text-warning" },
                { label: "پرداخت‌های ثبت‌شده (ناخالص)", value: `${(data.kpis.totalRevenue / 1000000).toLocaleString("fa-IR")}M تومان`, icon: <DollarSign size={18} />, color: "text-success" },
                { label: "کمیسیون ثبت‌شده (ناخالص)", value: `${(data.kpis.totalCommission / 1000000).toLocaleString("fa-IR")}M تومان`, icon: <TrendingUp size={18} />, color: "text-accent" },
                { label: "تسویه‌های معلق", value: data.kpis.pendingSettlements.toLocaleString("fa-IR"), icon: <Clock size={18} />, color: "text-warning" },
                { label: "دعاوی و اختلافات", value: data.kpis.openDisputes.toLocaleString("fa-IR"), icon: <AlertCircle size={18} />, color: "text-danger" },
                { label: "احراز هویت در انتظار", value: data.kpis.pendingVerifications.toLocaleString("fa-IR"), icon: <ShieldCheck size={18} />, color: "text-[#a855f7]" },
                { label: "مدارک تأییدشده منقضی", value: data.kpis.expiredVerifications.toLocaleString("fa-IR"), icon: <Clock size={18} />, color: "text-danger" },
              ].map((stat) => (
                <div key={stat.label} className="surface-card surface-card-hover card-lift p-4">
                  <div className={`${stat.color} mb-2`}>{stat.icon}</div>
                  <div className="num-tabular text-lg font-bold text-text">{stat.value}</div>
                  <div className="mt-0.5 text-xs text-text-muted">{stat.label}</div>
                </div>
              ))}
            </div>
            )}
          </section>

          {/* Charts */}
          {data && (
            <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="surface-card p-5">
                <h3 className="mb-4 text-xs font-bold text-text-secondary">روند مبلغ پرداخت ثبت‌شده (۶ ماه، ناخالص)</h3>
                <MiniBarChart data={data.charts.revenueTrend} color="#22c55e" moneyFormat />
              </div>
              <div className="surface-card p-5">
                <h3 className="mb-4 text-xs font-bold text-text-secondary">روند ثبت درخواست‌های کاربران</h3>
                <MiniBarChart data={data.charts.requestTrend} color="#3b82f6" />
              </div>
            </section>
          )}

          {/* Urgent Actions */}
          {data && (
            <section>
              <h2 className="text-sm font-bold text-zinc-400 mb-3">اقدامات فوری و در انتظار تصمیم‌گیری</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                {[
                  { label: "متخصصین منتظر تایید", value: data.urgentActions.pendingVerifications, href: "/admin/specialists", color: "text-purple-400", icon: <ShieldCheck size={18} /> },
                  { label: "مدارک تأییدشده منقضی", value: data.urgentActions.expiredVerifications, href: "/admin/specialists", color: "text-red-400", icon: <Clock size={18} /> },
                  { label: "اختلافات و شکایات باز", value: data.urgentActions.openDisputes, href: "/admin/disputes", color: "text-red-400", icon: <AlertCircle size={18} /> },
                  { label: "تسویه‌های مالی معلق", value: data.urgentActions.pendingSettlements, href: "/admin/finance", color: "text-amber-400", icon: <DollarSign size={18} /> },
                  { label: "تیکت‌های بی‌پاسخ", value: data.urgentActions.unansweredTickets, href: "/admin/tickets", color: "text-cyan-400", icon: <MessageSquare size={18} /> },
                ].map((item) => (
                  <Link key={item.label} href={item.href as never} onClick={playClickTick} className="surface-card surface-card-hover card-lift block p-4">
                    <div className={`${item.color} mb-2`}>{item.icon}</div>
                    <div className="flex items-center justify-between">
                      <div className="text-2xl font-bold text-text">{item.value.toLocaleString("fa-IR")}</div>
                      <ChevronLeft size={16} className="text-text-faint" />
                    </div>
                    <div className="mt-1 text-xs text-text-muted">{item.label}</div>
                  </Link>
                ))}
              </div>
            </section>
          )}
        </main>
      </div>
    </div>
  );
}
