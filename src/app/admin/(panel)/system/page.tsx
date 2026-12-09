"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, Activity, Database, ShieldCheck, CreditCard, MessageSquare, HardDrive, RefreshCcw, Server, Bot } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { playClickTick } from "@/core/sound/soundEngine";

interface ServiceStatus {
  ok: boolean;
  state?: "healthy" | "configured" | "simulated" | "unconfigured";
  latencyMs?: number;
  message: string;
}

interface SystemStatus {
  status: string;
  checkedAt: string;
  uptimeSeconds: number;
  services: Record<string, ServiceStatus>;
}

const serviceMeta: Record<string, { label: string; icon: React.ReactNode }> = {
  api: { label: "وب‌سرویس و هسته Next.js", icon: <Activity size={20} /> },
  database: { label: "پایگاه داده PostgreSQL", icon: <Database size={20} /> },
  auth: { label: "احراز هویت و امنیت Session", icon: <ShieldCheck size={20} /> },
  payment: { label: "درگاه پرداخت شاپرک", icon: <CreditCard size={20} /> },
  chat: { label: "پیام‌رسان امن کاریکسو", icon: <MessageSquare size={20} /> },
  storage: { label: "ذخیره‌سازی ابری فایل‌ها", icon: <HardDrive size={20} /> },
};

function formatUptime(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return `${h.toLocaleString("fa-IR")} ساعت و ${m.toLocaleString("fa-IR")} دقیقه`;
}

export default function AdminSystemPage() {
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchStatus = async () => {
    const res = await fetch("/api/system/status", { cache: "no-store" });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error("SYSTEM_STATUS_UNAVAILABLE");
    return data;
  };

  const load = async () => {
    setLoading(true);
    playClickTick();
    try {
      const data = await fetchStatus();
      setStatus(data.data);
    } catch {
      setStatus(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    fetchStatus()
      .then((data) => {
        if (active && data.success) setStatus(data.data);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="min-h-screen bg-[#050507] text-white flex flex-col font-sans">
      <header className="sticky top-0 z-30 border-b border-zinc-800/80 bg-[#050507]/80 backdrop-blur-xl">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Link href="/admin/dashboard" className="flex items-center gap-2 text-xs font-medium text-zinc-400 hover:text-white transition-colors">
              <ArrowRight size={16} />
              <span>پنل مدیریت</span>
            </Link>
            <span className="text-zinc-700">|</span>
            <h1 className="font-bold text-sm text-white">پایش سلامت زیرساخت و سرورها</h1>
          </div>
          <Button variant="outline" size="sm" className="text-xs border-zinc-800" onClick={load} loading={loading}>
            <RefreshCcw size={13} className="ml-1" />
            بررسی مجدد سلامت
          </Button>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6 flex-1 w-full">
        {loading && !status ? (
          <div className="text-center text-xs text-zinc-400 py-10">در حال پایش و سنجش سلامت سرویس‌ها...</div>
        ) : status ? (
          <div className="space-y-6">
            <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 mb-1.5">
                  <h2 className="text-base sm:text-lg font-bold text-white">وضعیت عملیاتی کل پلتفرم</h2>
                  <Badge variant={status.status === "operational" ? "success" : "warning"} size="sm">
                    {status.status === "operational" ? "پایش‌های انجام‌شده سالم‌اند ✓" : "برخی سرویس‌ها شبیه‌سازی، تنظیم‌نشده یا آزمون‌نشده‌اند"}
                  </Badge>
                </div>
                <p className="text-xs text-zinc-400">
                  آخرین پایش خودکار: {new Date(status.checkedAt).toLocaleTimeString("fa-IR")}
                </p>
              </div>
              <div className="text-xs text-zinc-400">
                مدت زمان پایداری مداوم: <span className="font-bold text-emerald-400">{formatUptime(status.uptimeSeconds)}</span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {Object.entries(status.services).map(([key, service]) => {
                const meta = serviceMeta[key] || { label: key, icon: <Activity size={20} /> };
                const stateLabel = service.state === "healthy" ? "سالم" : service.state === "configured" ? "پیکربندی‌شده؛ آزمون‌نشده" : service.state === "simulated" ? "شبیه‌سازی" : "پیکربندی‌نشده";
                const badgeVariant = service.state === "healthy" ? "success" : service.state === "configured" ? "warning" : "danger";
                return (
                  <div key={key} className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-5 card-lift">
                    <div className="flex items-start justify-between mb-4">
                      <div className={`w-12 h-12 rounded-2xl flex items-center justify-center border ${service.state === "healthy" ? "bg-emerald-500/10 border-emerald-500/20 text-emerald-400" : service.state === "configured" ? "bg-amber-500/10 border-amber-500/20 text-amber-400" : "bg-red-500/10 border-red-500/20 text-red-400"}`}>
                        {meta.icon}
                      </div>
                      <Badge variant={badgeVariant} size="sm">{stateLabel}</Badge>
                    </div>
                    <h3 className="font-bold text-sm text-white mb-1">{meta.label}</h3>
                    <p className="text-xs text-zinc-400 leading-relaxed mb-3">{service.message}</p>
                    {typeof service.latencyMs === "number" && (
                      <div className="text-[11px] text-zinc-400">
                        تاخیر پاسخگویی شبکه: <span className="font-bold text-white">{service.latencyMs.toLocaleString("fa-IR")} میلی‌ثانیه</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="text-center text-xs text-red-400 py-8">امکان دریافت وضعیت سیستم وجود ندارد</div>
        )}
      </main>
    </div>
  );
}
