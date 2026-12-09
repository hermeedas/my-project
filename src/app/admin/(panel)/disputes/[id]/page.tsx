"use client";

import { useState, useEffect, use } from "react";
import Link from "next/link";
import { ArrowRight, AlertTriangle, FileText, DollarSign, XCircle, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Textarea } from "@/components/ui/Textarea";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { showToast, ToastContainer } from "@/components/ui/Toast";
import { CardSkeleton } from "@/components/ui/Skeleton";
import { authHeaders } from "@/components/auth/session";
import { formatJalaliDate, formatToman } from "@/core/utils/jalali";
import { playClickTick, playSuccessChime } from "@/core/sound/soundEngine";

interface DisputeDetail {
  id: string;
  requestId: string;
  requestTitle: string | null;
  requestStatus: string | null;
  filedById: string;
  filedByName: string | null;
  filedByRole: string;
  clientName: string | null;
  specialistName: string | null;
  reason: string;
  description: string | null;
  evidence: string[];
  status: string;
  decision: string | null;
  resolution: string | null;
  decidedAt: string | null;
  createdAt: string;
  updatedAt: string;
  escrowStatus: string | null;
  escrowAmount: number | null;
  escrowSettlement: number | null;
}

const statusMeta: Record<string, { label: string; variant: "default" | "success" | "warning" | "danger" | "info" }> = {
  opened: { label: "ثبت شده", variant: "danger" },
  under_review: { label: "در حال بررسی داوری", variant: "warning" },
  waiting_evidence: { label: "در انتظار مدرک تکمیلی", variant: "warning" },
  decision_made: { label: "رای داوری صادر شد", variant: "info" },
  closed: { label: "مختومه", variant: "success" },
};

export default function AdminDisputeDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [dispute, setDispute] = useState<DisputeDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [decision, setDecision] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const load = () => {
    fetch(`/api/admin/disputes/${id}`, { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => {
        if (d.success) setDispute(d.data);
        else showToast("error", d.message || "اختلاف یافت نشد");
      })
      .catch(() => showToast("error", "خطا در دریافت اطلاعات"))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const handleDecision = async () => {
    if (!confirm) return;
    setSubmitting(true);
    playClickTick();
    try {
      const res = await fetch(`/api/admin/disputes/${id}/decision`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ action: "close", note: decision.trim() }),
      });
      const data = await res.json();
      if (res.ok) {
        playSuccessChime();
        showToast("success", data.message || "رای داوری با موفقیت ثبت شد");
        setConfirm(false);
        setDecision("");
        load();
      } else {
        showToast("error", data.message || "خطا در ثبت تصمیم");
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
        در حال بارگذاری پرونده اختلاف...
      </div>
    );
  }

  if (!dispute) {
    return (
      <div className="min-h-screen bg-[#050507] text-white flex items-center justify-center flex-col gap-4">
        <p className="text-zinc-400">پرونده اختلاف یافت نشد</p>
        <Link href="/admin/disputes"><Button variant="outline" className="border-zinc-800 text-xs">بازگشت به لیست اختلافات</Button></Link>
      </div>
    );
  }

  const meta = statusMeta[dispute.status] || { label: dispute.status, variant: "default" as const };
  const isClosed = dispute.status === "closed";

  return (
    <div className="min-h-screen bg-[#050507] text-white flex flex-col font-sans">
      <ToastContainer />
      <header className="sticky top-0 z-30 border-b border-zinc-800/80 bg-[#050507]/80 backdrop-blur-xl">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <Link href="/admin/disputes" className="flex items-center gap-2 text-xs font-medium text-zinc-400 hover:text-white transition-colors">
            <ArrowRight size={16} />
            <span>بازگشت به لیست اختلافات</span>
          </Link>
          <div className="flex items-center gap-2 font-bold text-sm text-white">
            <span>جزئیات و داوری پرونده</span>
            <Badge variant={meta.variant} size="sm">{meta.label}</Badge>
          </div>
          <div className="w-16" />
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6 flex-1 w-full">
        {/* Overview */}
        <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6 sm:p-8">
          <div className="flex items-center gap-2 flex-wrap mb-3 text-xs">
            <Badge variant="danger"><AlertTriangle size={12} className="ml-1" />پرونده اختلاف</Badge>
            {dispute.requestTitle && (
              <Link href={`/requests/${dispute.requestId}`} className="font-bold text-blue-400 hover:underline">
                {dispute.requestTitle}
              </Link>
            )}
            <span className="text-zinc-500" dir="ltr">{dispute.requestId}</span>
          </div>
          <h2 className="text-xl font-bold text-white mb-2">{dispute.reason}</h2>
          <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">{dispute.description}</p>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-6 pt-6 border-t border-zinc-800/80 text-xs">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-red-500/10 border border-red-500/20 flex items-center justify-center text-red-400">
                <AlertTriangle size={18} />
              </div>
              <div>
                <div className="text-[10px] text-zinc-500">ثبت‌کننده شکایت</div>
                <div className="font-bold text-white">
                  {dispute.filedByName || "—"}
                  <span className="text-zinc-400 text-xs mr-1 font-normal">
                    ({dispute.filedByRole === "client" ? "کارفرما" : "متخصص"})
                  </span>
                </div>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-blue-500/10 border border-blue-500/20 flex items-center justify-center text-blue-400">
                <ShieldCheck size={18} />
              </div>
              <div>
                <div className="text-[10px] text-zinc-500">طرفین قرارداد</div>
                <div className="font-bold text-white">
                  {dispute.clientName || "—"} / {dispute.specialistName || "—"}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400">
                <DollarSign size={18} />
              </div>
              <div>
                <div className="text-[10px] text-zinc-500">تسویه متوقف‌شده</div>
                <div className="font-bold text-emerald-400">
                  {dispute.escrowAmount != null ? formatToman(dispute.escrowAmount) : "—"}
                  <span className="text-zinc-500 text-xs mr-1 font-normal">({dispute.escrowStatus || "—"})</span>
                </div>
              </div>
            </div>
          </div>

          <p className="text-[10px] text-zinc-500 mt-4">
            ثبت شده در: {formatJalaliDate(dispute.createdAt)}
            {dispute.decidedAt && ` • تاریخ صدور رای: ${formatJalaliDate(dispute.decidedAt)}`}
          </p>
        </div>

        {/* Evidence */}
        {dispute.evidence.length > 0 && (
          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6">
            <h3 className="font-bold text-sm text-zinc-200 mb-4">مدارک و شواهد ارائه شده</h3>
            <div className="space-y-2">
              {dispute.evidence.map((item) => (
                <div key={item} className="flex items-center gap-2 bg-zinc-950 border border-zinc-800 rounded-xl px-4 py-3 text-xs text-zinc-300">
                  <FileText size={15} className="text-blue-400" />
                  {item}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Decision */}
        <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6 sm:p-8">
          <h3 className="font-bold text-sm text-zinc-200 mb-4">صدور رای و تصمیم شورای داوری</h3>
          {isClosed ? (
            <div className="bg-zinc-950 border border-zinc-800 rounded-2xl p-4 text-xs text-zinc-300">
              <span className="font-bold text-white">نتیجه نهایی داوری: </span>
              {dispute.resolution === "release_payment"
                ? "رأی قبلی: آزادسازی به نفع متخصص. برای احراز انجام تسویه، سوابق مالی را جداگانه بررسی کنید."
                : dispute.resolution === "refund_client"
                ? "رأی قبلی: استرداد به کارفرما. ثبت رأی به‌تنهایی انجام استرداد را ثابت نمی‌کند."
                : dispute.resolution === "close"
                ? "نتیجهٔ پرونده: بستن اداری؛ این نتیجه اقدامی مالی را تأیید نمی‌کند."
                : "مدرکی برای نتیجهٔ مالی از این وضعیت قابل استنباط نیست."}
              {dispute.decision && <p className="text-xs text-zinc-400 mt-2">{dispute.decision}</p>}
            </div>
          ) : (
            <>
              <p className="mb-3 text-xs text-zinc-400">فقط پرونده‌های بدون سابقهٔ مالی از این صفحه بسته می‌شوند. پروندهٔ مالی نیازمند بررسی جداگانه است.</p>
              <Textarea
                value={decision}
                onChange={(e) => setDecision(e.target.value)}
                rows={3}
                placeholder="متن مستدل رای داوری و علت تصمیم..."
                className="bg-zinc-950"
              />
              <div className="flex flex-col sm:flex-row gap-2 mt-4">
                <Button variant="outline" className="text-xs border-zinc-800 rounded-xl" onClick={() => setConfirm(true)}>
                  <XCircle size={14} className="ml-1" />
                  بستن پرونده بدون جابجایی وجه
                </Button>
              </div>
            </>
          )}
        </div>
      </main>

      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={handleDecision}
        loading={submitting}
        title="بستن اداری پرونده اختلاف"
        description="این اقدام فقط برای پروندهٔ بدون سابقهٔ مالی است و هیچ بازپرداخت یا تسویه‌ای ثبت نمی‌کند."
        confirmText="بستن پرونده"
        variant="warning"
      />
    </div>
  );
}
