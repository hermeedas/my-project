"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { ArrowRight, Flag, ShieldAlert, CheckCircle2, XCircle, Eye } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { CardSkeleton } from "@/components/ui/Skeleton";
import { authHeaders } from "@/components/auth/session";
import { formatJalaliDate } from "@/core/utils/jalali";

interface Report {
  id: string;
  reporterName: string | null;
  entityType: string;
  reportedUserName: string | null;
  category: string;
  description: string | null;
  status: string;
  createdAt: string;
}

const statusMeta: Record<string, { label: string; variant: "default" | "success" | "warning" | "danger" | "info" }> = {
  pending: { label: "در انتظار بررسی", variant: "danger" },
  under_review: { label: "در حال بررسی", variant: "warning" },
  resolved: { label: "حل شده", variant: "success" },
  dismissed: { label: "رد شده", variant: "default" },
};

const categoryLabels: Record<string, string> = {
  fraud: "کلاهبرداری",
  inappropriate_content: "محتوای نامناسب",
  impersonation: "جعل هویت",
  spam: "هرزنامه",
  violation: "نقض قوانین",
  other: "سایر",
};

const entityTypeLabels: Record<string, string> = {
  user: "کاربر",
  message: "پیام",
  review: "نظر",
  offer: "پیشنهاد",
};

export default function AdminReportsPage() {
  const [reports, setReports] = useState<Report[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<string>("all");

  useEffect(() => {
    let active = true;
    const url = filter === "all" ? "/api/admin/reports" : `/api/admin/reports?status=${filter}`;
    fetch(url, { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => {
        if (active && d.success) setReports(d.data || []);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [filter]);

  const pendingCount = reports.filter((r) => r.status === "pending").length;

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
            <h1 className="font-bold text-sm text-white flex items-center gap-2">
              <Flag size={16} className="text-red-400" />
              مدیریت گزارش‌ها
            </h1>
          </div>
          {pendingCount > 0 && (
            <Badge variant="danger" size="sm">{pendingCount} در انتظار</Badge>
          )}
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6 flex-1 w-full">
        {/* Filters */}
        <div className="flex gap-2 overflow-x-auto pb-2">
          {[
            { id: "all", label: "همه" },
            { id: "pending", label: "در انتظار" },
            { id: "under_review", label: "در حال بررسی" },
            { id: "resolved", label: "حل شده" },
            { id: "dismissed", label: "رد شده" },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setFilter(tab.id)}
              className={`px-4 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                filter === tab.id
                  ? "bg-blue-600 text-white shadow-md shadow-blue-600/20"
                  : "bg-zinc-900/80 border border-zinc-800 text-zinc-400 hover:text-white"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* List */}
        {loading ? (
          <div className="space-y-4">
            {Array.from({ length: 3 }).map((_, i) => (
              <CardSkeleton key={i} />
            ))}
          </div>
        ) : reports.length === 0 ? (
          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-10 text-center">
            <EmptyState
              icon={<Flag size={40} className="text-zinc-600" />}
              title="گزارشی وجود ندارد"
              description="هیچ گزارشی با فیلتر انتخاب‌شده یافت نشد."
            />
          </div>
        ) : (
          <div className="space-y-3">
            {reports.map((r) => {
              const meta = statusMeta[r.status] || { label: r.status, variant: "default" as const };
              return (
                <Link
                  key={r.id}
                  href={`/admin/reports/${r.id}`}
                  className="block bg-zinc-900/60 border border-zinc-800/80 rounded-2xl p-5 hover:border-red-500/30 transition-all card-lift"
                >
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap mb-1.5">
                        <Badge variant={meta.variant} size="sm">{meta.label}</Badge>
                        <Badge variant="default" size="sm">
                          {entityTypeLabels[r.entityType] || r.entityType}
                        </Badge>
                        <span className="text-[10px] text-zinc-500" dir="ltr">
                          {r.id.slice(0, 8)}
                        </span>
                      </div>

                      <div className="flex items-center gap-2 text-xs text-zinc-300 mb-1">
                        <span className="text-red-400 font-bold">
                          {categoryLabels[r.category] || r.category}
                        </span>
                        {r.reportedUserName && (
                          <>
                            <span className="text-zinc-600">←</span>
                            <span>گزارش‌شده: {r.reportedUserName}</span>
                          </>
                        )}
                      </div>

                      {r.description && (
                        <p className="text-xs text-zinc-400 mt-1 line-clamp-2 leading-relaxed">
                          {r.description}
                        </p>
                      )}

                      <div className="flex items-center gap-3 mt-2 text-[10px] text-zinc-500">
                        <span>گزارش‌دهنده: {r.reporterName || "—"}</span>
                        <span>•</span>
                        <span>{formatJalaliDate(r.createdAt)}</span>
                      </div>
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
