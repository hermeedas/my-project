"use client";

import { useState, useEffect, use } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Flag,
  User,
  MessageCircle,
  Star,
  FileText,
  CheckCircle2,
  XCircle,
  Eye,
  ShieldAlert,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Textarea } from "@/components/ui/Textarea";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { showToast, ToastContainer } from "@/components/ui/Toast";
import { CardSkeleton } from "@/components/ui/Skeleton";
import { authHeaders } from "@/components/auth/session";
import { formatJalaliDate } from "@/core/utils/jalali";
import { playClickTick, playSuccessChime } from "@/core/sound/soundEngine";

interface ReportDetail {
  id: string;
  reporterId: string;
  reporterName: string | null;
  reporterPhone: string;
  entityType: string;
  entityId: string;
  reportedUserId: string | null;
  reportedUserName: string | null;
  reportedUserPhone: string | null;
  category: string;
  description: string | null;
  evidence: string[];
  status: string;
  reviewedBy: string | null;
  reviewerName: string | null;
  reviewNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

const statusMeta: Record<string, { label: string; variant: "default" | "success" | "warning" | "danger" | "info" }> = {
  pending: { label: "در انتظار بررسی", variant: "danger" },
  under_review: { label: "در حال بررسی", variant: "warning" },
  resolved: { label: "حل شده", variant: "success" },
  dismissed: { label: "رد شده", variant: "default" },
};

const categoryLabels: Record<string, string> = {
  fraud: "کلاهبرداری یا رفتار مشکوک",
  inappropriate_content: "محتوای نامناسب",
  impersonation: "جعل هویت",
  spam: "هرزنامه یا تبلیغات",
  violation: "نقض قوانین پلتفرم",
  other: "سایر موارد",
};

const entityTypeLabels: Record<string, string> = {
  user: "کاربر",
  message: "پیام",
  review: "نظر",
  offer: "پیشنهاد",
};

const entityTypeIcons: Record<string, typeof User> = {
  user: User,
  message: MessageCircle,
  review: Star,
  offer: FileText,
};

export default function AdminReportDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [report, setReport] = useState<ReportDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [action, setAction] = useState<"review" | "resolve" | "dismiss" | null>(null);
  const [reviewNote, setReviewNote] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const load = () => {
    fetch(`/api/admin/reports/${id}`, { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => {
        if (d.success) setReport(d.data);
        else showToast("error", d.message || "گزارش یافت نشد");
      })
      .catch(() => showToast("error", "خطا در دریافت اطلاعات"))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const handleAction = async () => {
    if (!action) return;
    setSubmitting(true);
    playClickTick();
    try {
      const res = await fetch(`/api/admin/reports/${id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ action, reviewNote: reviewNote.trim() || undefined }),
      });
      const data = await res.json();
      if (res.ok) {
        playSuccessChime();
        showToast("success", data.message || "عملیات انجام شد");
        setAction(null);
        setReviewNote("");
        load();
      } else {
        showToast("error", data.message || "خطا در پردازش");
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#050507] p-8 flex items-center justify-center text-xs text-zinc-400">
        در حال بارگذاری گزارش...
      </div>
    );
  }

  if (!report) {
    return (
      <div className="min-h-screen bg-[#050507] text-white flex items-center justify-center flex-col gap-4">
        <p className="text-zinc-400">گزارش یافت نشد</p>
        <Link href="/admin/reports">
          <Button variant="outline" className="border-zinc-800 text-xs">
            بازگشت به لیست گزارش‌ها
          </Button>
        </Link>
      </div>
    );
  }

  const meta = statusMeta[report.status] || { label: report.status, variant: "default" as const };
  const isProcessed = report.status === "resolved" || report.status === "dismissed";
  const EntityIcon = entityTypeIcons[report.entityType] || FileText;

  return (
    <div className="min-h-screen w-full min-w-0 max-w-full bg-[#050507] text-white flex flex-col font-sans">
      <ToastContainer />

      <header className="sticky top-0 z-30 border-b border-zinc-800/80 bg-[#050507]/80 backdrop-blur-xl">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <Link
            href="/admin/reports"
            className="flex items-center gap-2 text-xs font-medium text-zinc-400 hover:text-white transition-colors"
          >
            <ArrowRight size={16} />
            <span>بازگشت به لیست گزارش‌ها</span>
          </Link>
          <div className="flex items-center gap-2 font-bold text-sm text-white">
            <span>جزئیات گزارش</span>
            <Badge variant={meta.variant} size="sm">{meta.label}</Badge>
          </div>
          <div className="w-16" />
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6 flex-1 w-full">
        {/* Overview */}
        <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6 sm:p-8">
          <div className="flex items-center gap-2 flex-wrap mb-3 text-xs">
            <Badge variant="danger">
              <Flag size={12} className="ml-1" />
              گزارش کاربر
            </Badge>
            <Badge variant="default" size="sm">
              {entityTypeLabels[report.entityType] || report.entityType}
            </Badge>
            <span className="text-zinc-500" dir="ltr">{report.id.slice(0, 12)}</span>
          </div>

          <h2 className="text-xl font-bold text-white mb-2">
            {categoryLabels[report.category] || report.category}
          </h2>

          {report.description && (
            <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed mb-4">
              {report.description}
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-6 pt-6 border-t border-zinc-800/80 text-xs">
            {/* Reporter */}
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-blue-500/10 border border-blue-500/20 flex items-center justify-center text-blue-400">
                <User size={18} />
              </div>
              <div>
                <div className="text-[10px] text-zinc-500">گزارش‌دهنده</div>
                <div className="font-bold text-white">{report.reporterName || "—"}</div>
                <div className="text-[10px] text-zinc-500" dir="ltr">{report.reporterPhone}</div>
              </div>
            </div>

            {/* Reported User */}
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-red-500/10 border border-red-500/20 flex items-center justify-center text-red-400">
                <ShieldAlert size={18} />
              </div>
              <div>
                <div className="text-[10px] text-zinc-500">کاربر گزارش‌شده</div>
                <div className="font-bold text-white">{report.reportedUserName || "—"}</div>
                {report.reportedUserPhone && (
                  <div className="text-[10px] text-zinc-500" dir="ltr">{report.reportedUserPhone}</div>
                )}
              </div>
            </div>

            {/* Entity */}
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400">
                <EntityIcon size={18} />
              </div>
              <div>
                <div className="text-[10px] text-zinc-500">نوع و شناسه موجودیت</div>
                <div className="font-bold text-white">
                  {entityTypeLabels[report.entityType] || report.entityType}
                </div>
                <div className="text-[10px] text-zinc-500" dir="ltr">{report.entityId.slice(0, 16)}...</div>
              </div>
            </div>
          </div>

          <p className="text-[10px] text-zinc-500 mt-4">
            ثبت شده در: {formatJalaliDate(report.createdAt)}
            {report.reviewedAt && ` • بررسی شده: ${formatJalaliDate(report.reviewedAt)}`}
          </p>
        </div>

        {/* Evidence */}
        {report.evidence.length > 0 && (
          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6">
            <h3 className="font-bold text-sm text-zinc-200 mb-4">مدارک و شواهد</h3>
            <div className="space-y-2">
              {report.evidence.map((item, idx) => (
                <div
                  key={idx}
                  className="flex items-center gap-2 bg-zinc-950 border border-zinc-800 rounded-xl px-4 py-3 text-xs text-zinc-300"
                >
                  <FileText size={15} className="text-blue-400" />
                  {item}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Review History */}
        {isProcessed && (
          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6">
            <h3 className="font-bold text-sm text-zinc-200 mb-4">نتیجه بررسی</h3>
            <div className="bg-zinc-950 border border-zinc-800 rounded-2xl p-4 text-xs text-zinc-300">
              <div className="flex items-center gap-2 mb-2">
                {report.status === "resolved" ? (
                  <CheckCircle2 size={16} className="text-emerald-400" />
                ) : (
                  <XCircle size={16} className="text-zinc-400" />
                )}
                <span className="font-bold text-white">
                  {report.status === "resolved" ? "گزارش تأیید و حل شد" : "گزارش رد شد"}
                </span>
              </div>
              {report.reviewerName && (
                <p className="text-zinc-400">بررسی‌کننده: {report.reviewerName}</p>
              )}
              {report.reviewNote && <p className="text-zinc-400 mt-1">{report.reviewNote}</p>}
            </div>
          </div>
        )}

        {/* Actions */}
        {!isProcessed && (
          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6 sm:p-8">
            <h3 className="font-bold text-sm text-zinc-200 mb-4">اقدام بر روی گزارش</h3>

            <Textarea
              value={reviewNote}
              onChange={(e) => setReviewNote(e.target.value)}
              rows={3}
              placeholder="یادداشت بررسی (اختیاری)..."
              className="bg-zinc-950"
            />

            <div className="flex flex-col sm:flex-row gap-2 mt-4">
              {report.status === "pending" && (
                <Button
                  variant="outline"
                  className="text-xs font-bold rounded-xl border-blue-500/30 text-blue-400"
                  onClick={() => setAction("review")}
                >
                  <Eye size={14} className="ml-1" />
                  شروع بررسی
                </Button>
              )}
              <Button
                variant="success"
                className="text-xs font-bold rounded-xl"
                onClick={() => setAction("resolve")}
              >
                <CheckCircle2 size={14} className="ml-1" />
                تأیید و حل گزارش
              </Button>
              <Button
                variant="outline"
                className="text-xs border-zinc-800 rounded-xl"
                onClick={() => setAction("dismiss")}
              >
                <XCircle size={14} className="ml-1" />
                رد گزارش
              </Button>
            </div>
          </div>
        )}
      </main>

      <ConfirmDialog
        open={action !== null}
        onClose={() => setAction(null)}
        onConfirm={handleAction}
        loading={submitting}
        title={
          action === "review"
            ? "شروع بررسی گزارش"
            : action === "resolve"
            ? "تأیید و حل گزارش"
            : "رد گزارش"
        }
        description={
          action === "review"
            ? "وضعیت گزارش به «در حال بررسی» تغییر می‌کند."
            : action === "resolve"
            ? "گزارش به عنوان «حل شده» ثبت می‌شود."
            : "گزارش به عنوان «رد شده» ثبت می‌شود."
        }
        confirmText="تأیید"
        variant={action === "dismiss" ? "danger" : "warning"}
      />
    </div>
  );
}
