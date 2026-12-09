"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle, Download, Globe, History, Monitor, ScrollText, Search, XCircle, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Badge } from "@/components/ui/Badge";
import { SearchPicker } from "@/components/ui/SearchPicker";
import { authHeaders } from "@/components/auth/session";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { formatJalaliDateTime, formatRelativeTime } from "@/core/utils/jalali";
import { playClickTick } from "@/core/sound/soundEngine";

interface ActivityLog {
  id: string;
  userName: string;
  roleName: string;
  action: string;
  module: string;
  ipAddress: string | null;
  browser?: string | null;
  os?: string | null;
  result: "success" | "failure";
  createdAt: string;
}

const moduleLabels: Record<string, string> = {
  users: "کاربران",
  specialists: "متخصصین",
  finance: "مالی و تسویه",
  requests: "درخواست‌ها",
  support: "پشتیبانی",
  system: "سیستم",
  staff: "کاربران داخلی",
  roles: "نقش‌ها و دسترسی",
};

export default function ActivityLogPage() {
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [moduleFilter, setModuleFilter] = useState("");

  useEffect(() => {
    let active = true;
    fetch("/api/admin/activity-log", { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => {
        if (active && d.success) setLogs(d.data.logs || []);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const modules = Array.from(new Set(logs.map((l) => l.module)));

  const filtered = logs.filter((log) => {
    if (moduleFilter && log.module !== moduleFilter) return false;
    if (search && !log.userName.includes(search) && !log.action.includes(search) && !log.roleName.includes(search)) return false;
    return true;
  });

  return (
    <div className="min-h-screen bg-[#050507] text-white flex flex-col font-sans">
      <header className="sticky top-0 z-30 border-b border-zinc-800/80 bg-[#050507]/80 backdrop-blur-xl">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Link href="/admin/dashboard" className="flex items-center gap-2 text-xs font-medium text-zinc-400 hover:text-white transition-colors">
              <ArrowRight size={16} />
              <span>پنل مدیریت</span>
            </Link>
            <span className="text-zinc-700">|</span>
            <h1 className="font-bold text-sm text-white">گزارش و لاگ فعالیت مدیران</h1>
          </div>
          <a href="/api/admin/activity-log/export">
            <Button variant="outline" size="sm" className="text-xs border-zinc-800">
              <Download size={13} className="ml-1" />
              خروجی اکسل / CSV
            </Button>
          </a>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6 flex-1 w-full">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-zinc-900/60 border border-zinc-800/80 rounded-2xl p-4">
          <Input placeholder="جستجو در فعالیت‌ها..." value={search} onChange={(e) => setSearch(e.target.value)} icon={<Search size={15} />} className="bg-zinc-950" />
          <SearchPicker
            options={modules.map((m) => ({ id: m, label: moduleLabels[m] || m }))}
            value={moduleFilter}
            onChange={(opt) => setModuleFilter(opt?.id || "")}
            placeholder="فیلتر بر اساس بخش سیستمی..."
          />
        </div>

        {loading ? (
          <div className="space-y-3">{Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-20 w-full rounded-2xl bg-zinc-900/60" />)}</div>
        ) : filtered.length === 0 ? (
          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-8 text-center">
            <EmptyState icon={<ScrollText size={40} className="text-zinc-600" />} title="فعالیتی یافت نشد" description="فیلترها را تغییر دهید" />
          </div>
        ) : (
          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6 sm:p-8 space-y-0">
            {filtered.map((log, i) => (
              <div key={log.id} className="flex gap-4">
                <div className="flex flex-col items-center">
                  <div className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 border ${
                    log.result === "success" ? "bg-emerald-500/10 border-emerald-500/20 text-emerald-400" : "bg-red-500/10 border-red-500/20 text-red-400"
                  }`}>
                    {log.result === "success" ? <CheckCircle size={18} /> : <XCircle size={18} />}
                  </div>
                  {i < filtered.length - 1 && <div className="w-px flex-1 bg-zinc-800 my-1" />}
                </div>

                <div className="flex-1 pb-6">
                  <div className="flex items-center gap-2 flex-wrap mb-1">
                    <span className="font-bold text-xs sm:text-sm text-white">{log.userName}</span>
                    <Badge variant="info" size="sm">{log.roleName}</Badge>
                    <Badge variant="default" size="sm">{moduleLabels[log.module] || log.module}</Badge>
                  </div>
                  <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed mb-2">{log.action}</p>
                  <div className="flex items-center gap-4 text-[10px] text-zinc-400 flex-wrap">
                    <span>{log.ipAddress || "IP شبکه داخلی"}</span>
                    <span className="flex items-center gap-1"><Globe size={11} />{log.browser || "مرورگر وب"}</span>
                    <span className="flex items-center gap-1"><Monitor size={11} />{log.os || "سیستم‌عامل"}</span>
                    <span>{formatJalaliDateTime(log.createdAt)}</span>
                    <span className="text-zinc-500">({formatRelativeTime(log.createdAt)})</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
