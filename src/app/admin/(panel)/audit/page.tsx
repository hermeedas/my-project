"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { ArrowRight, Search, ScrollText, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { CardSkeleton } from "@/components/ui/Skeleton";
import { authHeaders } from "@/components/auth/session";
import { formatJalaliDate, formatJalaliTime } from "@/core/utils/jalali";
import { playClickTick } from "@/core/sound/soundEngine";

interface ActivityRow {
  id: string;
  userName: string | null;
  userRole: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

const ACTION_LABELS: Record<string, string> = {
  offer_created: "ثبت پیشنهاد جدید",
  offer_updated: "ویرایش پیشنهاد",
  offer_withdrawn: "لغو پیشنهاد",
  offer_accepted: "پذیرش پیشنهاد توسط کارفرما",
  offer_rejected: "رد پیشنهاد",
  payment_confirmed: "تایید پرداخت معامله",
  refund_requested: "درخواست بازگشت وجه",
  refund_approved: "تایید بازگشت وجه توسط مالی",
  refund_completed: "انجام واریز استرداد وجه",
  refund_rejected: "رد درخواست استرداد وجه",
  escrow_settled: "تسویه نهایی معامله با متخصص",
  escrow_release_requested: "درخواست تسویه معامله",
  withdrawal_requested: "درخواست برداشت وجه به شبا",
  withdrawal_approved: "تایید حواله پایا برداشت",
  withdrawal_rejected: "رد درخواست برداشت",
  message_sent: "ارسال پیام در گفتگوی امن",
  ticket_created: "ثبت تیکت پشتیبانی",
  ticket_replied: "ارسال پاسخ به تیکت",
  login_success: "ورود موفق به حساب",
  login_failed: "تلاش ناموفق برای ورود",
  profile_updated: "به‌روزرسانی اطلاعات حساب",
  specialist_profile_updated: "به‌روزرسانی پروفایل تخصصی",
  portfolio_item_created: "افزودن نمونه‌کار جدید",
  portfolio_item_deleted: "حذف نمونه‌کار",
  bank_card_added: "ثبت کارت بانکی جدید",
  bank_card_deleted: "حذف کارت بانکی",
  verification_document_uploaded: "بارگذاری مدرک احراز هویت",
  verification_document_approved: "تایید مدرک احراز هویت",
  verification_document_rejected: "رد مدرک احراز هویت",
  user_blocked: "مسدودسازی کاربر متخلف",
  user_unblocked: "رفع مسدودیت کاربر",
  conversation_cleared: "پاک‌سازی تاریخچه گفتگو",
};

export default function AdminAuditPage() {
  const [logs, setLogs] = useState<ActivityRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams();
    if (search) params.set("search", search);
    fetch(`/api/admin/activity-log?${params.toString()}`, { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => {
        if (active && d.success) setLogs(d.data || []);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [search]);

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
            <h1 className="font-bold text-sm text-white">لاگ ممیزی و رویدادهای سیستمی (Audit Trail)</h1>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6 flex-1 w-full">
        <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-2xl p-4">
          <div className="relative max-w-sm">
            <Search size={15} className="absolute right-3.5 top-1/2 -translate-y-1/2 text-zinc-500" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="جستجوی عملیات یا نام کاربر..."
              className="w-full bg-zinc-950 border border-zinc-800 rounded-xl pr-9 pl-3 py-2 text-xs text-white placeholder:text-zinc-500 outline-none focus:border-blue-500"
            aria-label="جستجوی عملیات یا نام کاربر" />
          </div>
        </div>

        {loading ? (
          <div className="space-y-3">
            {Array.from({ length: 5 }).map((_, i) => <CardSkeleton key={i} />)}
          </div>
        ) : logs.length === 0 ? (
          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-8 text-center">
            <EmptyState
              icon={<ScrollText size={40} className="text-zinc-600" />}
              title="رویدادی یافت نشد"
              description="فعالیت‌های مهم کاربران به صورت خودکار در این گزارش ثبت می‌شوند"
            />
          </div>
        ) : (
          <div className="space-y-2.5">
            {logs.map((log) => (
              <div key={log.id} className="bg-zinc-900/60 border border-zinc-800/80 rounded-2xl p-4 flex items-start justify-between gap-4 card-lift">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap mb-1">
                    <span className="font-bold text-xs sm:text-sm text-white">{log.userName || "کاربر سیستمی"}</span>
                    <Badge variant="default" size="sm">{log.userRole || "کاربر"}</Badge>
                  </div>
                  <p className="text-xs text-zinc-300">
                    {ACTION_LABELS[log.action] || log.action}
                  </p>
                </div>
                <div className="text-[10px] text-zinc-400 shrink-0 text-left">
                  <div>{formatJalaliDate(log.createdAt)}</div>
                  <div className="text-zinc-500">{formatJalaliTime(new Date(log.createdAt))}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
