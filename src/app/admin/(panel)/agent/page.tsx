"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Bot,
  BrainCircuit,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  UsersRound,
  Shield,
  Search,
  Check,
  X,
  MessageSquare,
  Activity,
  Layers,
  Filter,
  Eye,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { CardSkeleton } from "@/components/ui/Skeleton";
import { Modal } from "@/components/ui/Modal";
import { showToast, ToastContainer } from "@/components/ui/Toast";
import { authHeaders } from "@/components/auth/session";
import { formatJalaliDate, formatRelativeTime } from "@/core/utils/jalali";
import { playClickTick } from "@/core/sound/soundEngine";

interface AgentLog {
  id: string;
  actionType: string;
  userId: string | null;
  userName: string;
  entityType: string | null;
  entityId: string | null;
  inputSummary: string;
  outputSummary: string;
  reasoning: string | null;
  confidenceScore: number | null;
  status: string;
  reviewedBy: string | null;
  reviewNote: string | null;
  createdAt: string;
}

interface AgentStats {
  totalActions: number;
  avgConfidence: number | null;
  flaggedCount: number;
  autoExecuted: number;
}

const ACTION_TYPE_META: Record<string, { label: string; color: string; icon: React.ReactNode }> = {
  smart_search: { label: "جستجوی معنایی", color: "text-blue-400 bg-blue-500/10", icon: <Search size={14} /> },
  matchmaking: { label: "تطبیق متخصصان", color: "text-emerald-400 bg-emerald-500/10", icon: <UsersRound size={14} /> },
  support_chat: { label: "گفت‌وگوی پشتیبانی", color: "text-cyan-400 bg-cyan-500/10", icon: <MessageSquare size={14} /> },
  fraud_guard: { label: "نگهبان امنیت و تقلب", color: "text-red-400 bg-red-500/10", icon: <Shield size={14} /> },
  auto_operation: { label: "گزارش عملیات", color: "text-purple-400 bg-purple-500/10", icon: <Activity size={14} /> },
};

const STATUS_META: Record<string, { label: string; variant: "success" | "warning" | "danger" | "default" | "info" }> = {
  auto_executed: { label: "اجرای خودکار", variant: "info" },
  flagged_for_review: { label: "نیازمند بازنگری مدیر", variant: "warning" },
  approved: { label: "تایید شده توسط مدیر", variant: "success" },
  overridden: { label: "اصلاح شده توسط مدیر", variant: "danger" },
  rejected: { label: "رد شده", variant: "danger" },
};

export default function AdminAgentOversightPage() {
  const [logs, setLogs] = useState<AgentLog[]>([]);
  const [stats, setStats] = useState<AgentStats>({ totalActions: 0, avgConfidence: null, flaggedCount: 0, autoExecuted: 0 });
  const [loading, setLoading] = useState(true);
  const [actionFilter, setActionFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [selectedLog, setSelectedLog] = useState<AgentLog | null>(null);
  const [reviewNote, setReviewNote] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams();
    if (actionFilter) params.set("actionType", actionFilter);
    if (statusFilter) params.set("status", statusFilter);

    fetch(`/api/agent/logs?${params.toString()}`, { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => {
        if (!active) return;
        if (d.success) {
          setLogs(d.data.logs || []);
          setStats(d.data.stats || { totalActions: 0, avgConfidence: null, flaggedCount: 0, autoExecuted: 0 });
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [actionFilter, statusFilter]);

  const loadData = () => {
    setLoading(true);
    const params = new URLSearchParams();
    if (actionFilter) params.set("actionType", actionFilter);
    if (statusFilter) params.set("status", statusFilter);

    fetch(`/api/agent/logs?${params.toString()}`, { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => {
        if (d.success) {
          setLogs(d.data.logs || []);
          setStats(d.data.stats || { totalActions: 0, avgConfidence: null, flaggedCount: 0, autoExecuted: 0 });
        }
      })
      .catch(() => undefined)
      .finally(() => setLoading(false));
  };

  const submitReview = async (newStatus: "approved" | "overridden" | "rejected") => {
    if (!selectedLog) return;
    setSubmitting(true);
    playClickTick();
    try {
      const res = await fetch(`/api/agent/logs/${selectedLog.id}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ status: newStatus, reviewNote }),
      });
      const data = await res.json();
      if (res.ok) {
        showToast("success", data.message || "بازنگری با موفقیت ثبت شد");
        setSelectedLog(null);
        setReviewNote("");
        loadData();
      } else {
        showToast("error", data.message || "خطا در ثبت بازنگری");
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#050507] text-white flex flex-col">
      <ToastContainer />

      <header className="bg-[#050507]/80 backdrop-blur-xl border-b border-zinc-800/80 sticky top-0 z-30">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Link href="/admin/dashboard" className="text-zinc-400 hover:text-white flex items-center gap-2 text-xs font-medium">
              <ArrowRight size={16} />
              <span>پنل مدیریت</span>
            </Link>
            <span className="text-zinc-700">|</span>
            <div className="flex items-center gap-2 font-bold text-sm text-white">
              <Bot size={18} className="text-cyan-400" />
              <span>مرکز پایش و کنترل ایجنت هوشمند (Karixo AI Core)</span>
            </div>
            <Badge variant="info" size="sm">ثبت و بازبینی فعالیت‌ها</Badge>
          </div>

          <Button size="sm" variant="outline" onClick={loadData} className="text-xs border-zinc-800">
            <RotateCcw size={13} className="ml-1" />
            به‌روزرسانی لاگ‌ها
          </Button>
        </div>
      </header>

      <main className="max-w-[1600px] mx-auto px-4 sm:px-8 py-8 space-y-6 flex-1 w-full">
        {/* KPI Metrics */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-5 card-lift">
            <div className="w-10 h-10 rounded-2xl bg-blue-500/10 flex items-center justify-center text-blue-400 mb-3">
              <BrainCircuit size={20} />
            </div>
            <div className="text-2xl font-black text-white">{stats.totalActions.toLocaleString("fa-IR")}</div>
            <div className="text-xs text-zinc-400 mt-1">فعالیت‌های ثبت‌شده</div>
          </div>

          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-5 card-lift">
            <div className="w-10 h-10 rounded-2xl bg-emerald-500/10 flex items-center justify-center text-emerald-400 mb-3">
              <CheckCircle2 size={20} />
            </div>
            <div className="text-sm font-bold text-zinc-300">{stats.avgConfidence == null ? "اندازه‌گیری نشده" : `${stats.avgConfidence}٪`}</div>
            <div className="text-xs text-zinc-400 mt-1">دقت مدل (نیازمند ارزیابی مستقل)</div>
          </div>

          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-5 card-lift">
            <div className="w-10 h-10 rounded-2xl bg-amber-500/10 flex items-center justify-center text-amber-400 mb-3">
              <AlertTriangle size={20} />
            </div>
            <div className="text-2xl font-black text-amber-400">{stats.flaggedCount.toLocaleString("fa-IR")}</div>
            <div className="text-xs text-zinc-400 mt-1">موارد مشکوک نیازمند تایید مدیر</div>
          </div>

          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-5 card-lift">
            <div className="w-10 h-10 rounded-2xl bg-cyan-500/10 flex items-center justify-center text-cyan-400 mb-3">
              <Activity size={20} />
            </div>
            <div className="text-2xl font-black text-cyan-400">{stats.autoExecuted.toLocaleString("fa-IR")}</div>
            <div className="text-xs text-zinc-400 mt-1">فعالیت‌های ثبت‌شده خودکار</div>
          </div>
        </div>

        {/* Filters */}
        <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-wrap text-xs">
            <span className="text-zinc-400 flex items-center gap-1 font-medium">
              <Filter size={14} />
              فیلتر نوع عملیات:
            </span>
            <select
              value={actionFilter}
              onChange={(e) => setActionFilter(e.target.value)}
              className="bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-1.5 text-xs text-white outline-none focus:border-blue-500"
            >
              <option value="">همه عملیات‌ها</option>
              <option value="smart_search">جستجوی معنایی</option>
              <option value="matchmaking">تطبیق و آفردهی خودکار</option>
              <option value="support_chat">پاسخ‌های پشتیبانی</option>
              <option value="fraud_guard">نگهبان ضد تقلب</option>
              <option value="auto_operation">پایش عملیات سیستم</option>
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-1.5 text-xs text-white outline-none focus:border-blue-500"
            >
              <option value="">همه وضعیت‌ها</option>
              <option value="auto_executed">اجرا شده خودکار</option>
              <option value="flagged_for_review">نیازمند بازنگری</option>
              <option value="approved">تایید شده توسط مدیر</option>
              <option value="overridden">اصلاح شده</option>
            </select>
          </div>

          <span className="text-xs text-zinc-400">
            نمایش آخرین {logs.length.toLocaleString("fa-IR")} لاگ تصمیم‌گیری
          </span>
        </div>

        {/* Real-time Decision Stream Table */}
        <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl overflow-hidden shadow-2xl">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-zinc-800 bg-zinc-950/80 text-zinc-400">
                  <th className="text-right px-4 py-3.5 font-medium">شناسه و نوع عملیات</th>
                  <th className="text-right px-4 py-3.5 font-medium">کاربر / منبع</th>
                  <th className="text-right px-4 py-3.5 font-medium">ورودی به ایجنت</th>
                  <th className="text-right px-4 py-3.5 font-medium">تصمیم / خروجی ایجنت</th>
                  <th className="text-right px-4 py-3.5 font-medium">ضریب اطمینان</th>
                  <th className="text-right px-4 py-3.5 font-medium">وضعیت</th>
                  <th className="text-right px-4 py-3.5 font-medium">زمان</th>
                  <th className="text-left px-4 py-3.5 font-medium">عملیات مدیر</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={8} className="p-8 text-center text-zinc-500">در حال بارگذاری لاگ‌های زنده...</td>
                  </tr>
                ) : logs.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="p-8 text-center text-zinc-500">لاگی در این وضعیت ثبت نشده است.</td>
                  </tr>
                ) : (
                  logs.map((log) => {
                    const typeMeta = ACTION_TYPE_META[log.actionType] || {
                      label: log.actionType,
                      color: "text-zinc-400 bg-zinc-800",
                      icon: <Bot size={14} />,
                    };
                    const statusMeta = STATUS_META[log.status] || { label: log.status, variant: "default" as const };

                    return (
                      <tr key={log.id} className="border-b border-zinc-800/60 hover:bg-zinc-900/80 transition-colors">
                        <td className="px-4 py-3.5">
                          <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-bold text-[11px] ${typeMeta.color}`}>
                            {typeMeta.icon}
                            {typeMeta.label}
                          </span>
                          <div className="text-[9px] text-zinc-500 mt-1" dir="ltr">{log.id}</div>
                        </td>

                        <td className="px-4 py-3.5 text-zinc-300">
                          {log.userName}
                        </td>

                        <td className="px-4 py-3.5 text-zinc-300 max-w-[200px] truncate" title={log.inputSummary}>
                          {log.inputSummary}
                        </td>

                        <td className="px-4 py-3.5 text-zinc-200 max-w-[280px] truncate" title={log.outputSummary}>
                          {log.outputSummary}
                        </td>

                        <td className="px-4 py-3.5">
                          <span className="font-bold text-zinc-500">
                            {log.confidenceScore == null ? "اندازه‌گیری نشده" : `${log.confidenceScore}٪`}
                          </span>
                        </td>

                        <td className="px-4 py-3.5">
                          <Badge variant={statusMeta.variant} size="sm">{statusMeta.label}</Badge>
                        </td>

                        <td className="px-4 py-3.5 text-zinc-500">
                          {formatRelativeTime(log.createdAt)}
                        </td>

                        <td className="px-4 py-3.5 text-left">
                          <Button
                            size="sm"
                            variant="outline"
                            className="text-xs border-zinc-800"
                            onClick={() => {
                              setSelectedLog(log);
                              setReviewNote(log.reviewNote || "");
                            }}
                          >
                            <Eye size={12} className="ml-1" />
                            بررسی و داوری
                          </Button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </main>

      {/* Admin Decision Review Modal */}
      <Modal open={selectedLog !== null} onClose={() => setSelectedLog(null)} title="بازنگری تصمیم هوشمند ایجنت" size="md">
        {selectedLog && (
          <div className="space-y-4 py-2 text-xs">
            <div className="bg-zinc-950 border border-zinc-800 rounded-2xl p-4 space-y-2">
              <div>
                <span className="text-zinc-500">نوع عملیات: </span>
                <span className="text-cyan-400 font-bold">{selectedLog.actionType}</span>
              </div>
              <div>
                <span className="text-zinc-500">ورودی کاربر: </span>
                <span className="text-white">{selectedLog.inputSummary}</span>
              </div>
              <div>
                <span className="text-zinc-500">پاسخ / اقدام ایجنت: </span>
                <span className="text-emerald-400">{selectedLog.outputSummary}</span>
              </div>
              <div>
                <span className="text-zinc-500">دقت کالیبره‌شده مدل: </span>
                <span className="text-white font-bold">{selectedLog.confidenceScore == null ? "اندازه‌گیری نشده" : `${selectedLog.confidenceScore}٪`}</span>
              </div>
            </div>

            <div>
              <label className="block text-zinc-400 mb-1" htmlFor="admin-agent-page-f1">یادداشت و نظر مدیر سیستم:</label>
              <textarea id="admin-agent-page-f1"
                value={reviewNote}
                onChange={(e) => setReviewNote(e.target.value)}
                rows={3}
                placeholder="توضیحات بازنگری یا علت اصلاح تصمیم..."
                className="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-blue-500 resize-none"
              aria-label="توضیحات بازنگری یا علت اصلاح تصمیم" />
            </div>

            <div className="flex gap-2 pt-2">
              <Button
                className="flex-1 bg-emerald-600 hover:bg-emerald-500 text-xs font-bold"
                loading={submitting}
                onClick={() => submitReview("approved")}
              >
                <Check size={14} className="ml-1" />
                تایید تصمیم ایجنت
              </Button>
              <Button
                variant="danger"
                className="flex-1 text-xs font-bold"
                loading={submitting}
                onClick={() => submitReview("overridden")}
              >
                <X size={14} className="ml-1" />
                اصلاح / رد تصمیم
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
