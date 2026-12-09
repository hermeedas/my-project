"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { AlertTriangle, RefreshCcw } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { KarixoBrandLink } from "@/components/ui/KarixoLogo";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { KpiCard, type KpiTone } from "@/components/staff/KpiCard";
import { StaffNotificationBell } from "@/components/staff/StaffNotificationBell";
import { formatJalaliLong } from "@/core/utils/jalali";
import { useCurrentUser } from "@/core/hooks/useCurrentUser";
import { loginPathForRole } from "@/core/auth/entries";

export interface PanelNavItem {
  href: string;
  label: string;
  icon: ReactNode;
  /** Optional external module the item points at. */
  external?: boolean;
}

interface Kpi {
  label: string;
  value: string;
  tone: KpiTone;
  hint?: string;
}

interface RolePanelShellProps {
  roleKey: string;
  roleLabel: string;
  title: string;
  subtitle: string;
  navItems: PanelNavItem[];
  /** Extra sections rendered under the KPI grid. */
  children?: ReactNode;
  accent?: "blue" | "green" | "amber" | "purple" | "red";
}

const accentBadge: Record<string, "info" | "success" | "warning" | "accent" | "danger"> = {
  blue: "info",
  green: "success",
  amber: "warning",
  purple: "accent",
  red: "danger",
};

/**
 * Shared chrome for every role-specific staff panel.
 * Handles auth-scoped KPIs, notifications, loading / error / empty states.
 */
export function RolePanelShell({
  roleKey,
  roleLabel,
  title,
  subtitle,
  navItems,
  children,
  accent = "blue",
}: RolePanelShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { logout } = useCurrentUser();
  const [kpis, setKpis] = useState<Kpi[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const fetchDashboard = useCallback(async () => {
    const res = await fetch(`/api/staff/dashboard?role=${roleKey}`, { cache: "no-store" });
    return res.json();
  }, [roleKey]);

  // Refresh entry point for the retry / refresh buttons.
  const loadKpis = async () => {
    setLoading(true);
    setError(false);
    try {
      const data = await fetchDashboard();
      if (data.success) setKpis(data.data.kpis);
      else setError(true);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    fetchDashboard()
      .then((data: { success: boolean; data?: { kpis?: Kpi[] } }) => {
        if (!active) return;
        if (data.success) setKpis(data.data?.kpis ?? []);
        else setError(true);
      })
      .catch(() => {
        if (active) setError(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchDashboard]);

  return (
    <div className="min-h-screen bg-bg">
      <header className="sticky top-0 z-30 border-b border-border bg-bg/80 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-[1400px] items-center justify-between px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <KarixoBrandLink size={32} priority />
            <span className="text-text-faint">|</span>
            <span className="truncate text-sm text-text-secondary">{title}</span>
            <Badge variant={accentBadge[accent]} size="sm">{roleLabel}</Badge>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <StaffNotificationBell roleKey={roleKey} />
            <Link href="/">
              <Button variant="ghost" size="sm">سایت</Button>
            </Link>
            <Button
              variant="ghost"
              size="sm"
              onClick={async () => {
                // Revoke the HttpOnly session, clear the UI mirror, and return
                // to THIS role's organizational entry — never the public login.
                if (await logout()) router.replace(loginPathForRole(roleKey) as never);
              }}
            >
              خروج
            </Button>
          </div>
        </div>
      </header>

      <div className="flex">
        <aside className="hidden min-h-[calc(100vh-64px)] w-60 shrink-0 border-l border-border bg-surface-muted p-3 lg:block">
          <nav className="space-y-0.5">
            {navItems.map((item) => {
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href as never}
                  className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-all ${
                    active
                      ? "bg-surface text-text shadow-card"
                      : "text-text-secondary hover:bg-surface hover:text-text"
                  }`}
                >
                  {item.icon}
                  <span className="truncate">{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </aside>

        <main className="min-w-0 max-w-[1200px] flex-1 space-y-8 px-4 py-8 sm:px-6">
          <div className="surface-card flex flex-col justify-between gap-4 p-6 sm:flex-row sm:items-center">
            <div>
              <h1 className="mb-1 text-2xl font-bold">{title}</h1>
              <p className="text-sm text-text-secondary">{subtitle}</p>
            </div>
            <span className="text-xs text-text-muted">{formatJalaliLong(new Date())}</span>
          </div>

          {/* KPI grid: loading / error / empty / data */}
          <section>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-bold">شاخص‌های نقش شما</h2>
              <Button variant="ghost" size="sm" onClick={loadKpis} loading={loading}>
                <RefreshCcw size={14} />
                به‌روزرسانی
              </Button>
            </div>

            {loading ? (
              <div className="grid grid-cols-2 lg:grid-cols-3 gap-4">
                {Array.from({ length: 6 }).map((_, i) => (
                  <Skeleton key={i} className="h-28 w-full rounded-3xl" />
                ))}
              </div>
            ) : error ? (
              <div className="flex items-center gap-3 rounded-2xl border border-danger/20 bg-danger/10 p-6">
                <AlertTriangle size={20} className="shrink-0 text-danger" />
                <div className="flex-1">
                  <p className="text-sm font-bold">خطا در دریافت شاخص‌ها</p>
                  <p className="mt-0.5 text-xs text-text-secondary">لطفا دوباره تلاش کنید.</p>
                </div>
                <Button variant="outline" size="sm" onClick={loadKpis}>تلاش مجدد</Button>
              </div>
            ) : kpis.length === 0 ? (
              <EmptyState title="شاخصی برای نمایش نیست" description="هنوز داده‌ای برای این نقش ثبت نشده است" />
            ) : (
              <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
                {kpis.map((kpi) => (
                  <KpiCard key={kpi.label} label={kpi.label} value={kpi.value} tone={kpi.tone} hint={kpi.hint} />
                ))}
              </div>
            )}
          </section>

          {children}
        </main>
      </div>
    </div>
  );
}
