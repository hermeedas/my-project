"use client";

import { useState, useEffect, use } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Alert } from "@/components/ui/Alert";
import { PageHeader } from "@/components/ui/PageHeader";
import { AppPage } from "@/components/layout/AppPage";
import { showToast } from "@/components/ui/Toast";
import { formatToman } from "@/core/utils/jalali";
import { authHeaders } from "@/components/auth/session";
import { playClickTick, playEscrowTick } from "@/core/sound/soundEngine";

const REFUND_REASONS = [
  { id: "service_not_delivered", label: "خدمات اصلاً ارائه نشد و متخصص حاضر نشد" },
  { id: "quality_unacceptable", label: "کیفیت کار کاملاً نامطلوب و مغایر با توافق اولیه بود" },
  { id: "specialist_cancelled", label: "متخصص اعلام انصراف یا لغو همکاری کرد" },
  { id: "overcharged", label: "مغایرت در هزینه یا پرداخت اشتباهی" },
  { id: "other", label: "سایر دلایل نیازمند استرداد وجه طبق سیاست قرارداد" },
];

export default function RefundRequestPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [escrowAmount, setEscrowAmount] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    fetch(`/api/payments/escrow/${id}`, { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => {
        if (active && d.success && d.data) setEscrowAmount(Number(d.data.amount));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [id]);

  const handleSubmit = async () => {
    if (!reason) {
      showToast("error", "لطفا دلیل بازگشت وجه را انتخاب کنید");
      return;
    }
    if (!description.trim() || description.length < 20) {
      showToast("error", "توضیحات باید حداقل ۲۰ کاراکتر باشد");
      return;
    }
    setSubmitting(true);
    playClickTick();
    try {
      const res = await fetch("/api/payments/refund", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ requestId: id, reason, description }),
      });
      const data = await res.json();
      if (res.ok) {
        playEscrowTick();
        showToast("success", "درخواست استرداد وجه با موفقیت ثبت شد و در اولویت بررسی واحد مالی قرار گرفت");
        setTimeout(() => router.push(`/client/requests/${id}`), 1000);
      } else {
        showToast("error", data.message || "خطا در ثبت درخواست بازگشت وجه");
        setSubmitting(false);
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
      setSubmitting(false);
    }
  };

  return (
    <AppPage maxWidth="3xl">
      <div className="space-y-6">
        <PageHeader
          backHref={`/client/requests/${id}`}
          backLabel="بازگشت به سفارش"
          title="درخواست بازپرداخت"
        />

        <Alert tone="info">
          <div className="text-xs leading-relaxed">
            مبلغ ثبت‌شده این قرارداد:{" "}
            <strong className="text-emerald-400 font-bold">
              {escrowAmount != null ? formatToman(escrowAmount) : "در حال استعلام..."}
            </strong>{" "}
            به‌عنوان پرداخت این قرارداد ثبت شده است. پس از تایید واحد مالی، بازپرداخت طبق سیاست قرارداد از طریق درگاه انجام می‌شود. کاریکسو کیف پول بانکی شما نیست.
          </div>
        </Alert>

        <div className="surface-card space-y-5 p-6 sm:p-8">
          <div>
            <label className="mb-3 block text-xs font-bold text-text" htmlFor="client-requests-id-refund-page-f1">دلیل استرداد وجه <span className="text-danger">*</span></label>
            <div className="space-y-2">
              {REFUND_REASONS.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => {
                    playClickTick();
                    setReason(r.label);
                  }}
                  className={`flex w-full cursor-pointer items-center gap-3 rounded-2xl border p-3 text-right text-xs transition-all ${
                    reason === r.label
                      ? "border-accent/60 bg-accent/10 text-text"
                      : "border-border bg-surface-muted text-text-muted hover:border-border-light hover:text-text"
                  }`}
                >
                  <span
                    className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 ${
                      reason === r.label ? "border-accent bg-accent" : "border-border-light"
                    }`}
                  >
                    {reason === r.label && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
                  </span>
                  <span>{r.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-bold text-text" htmlFor="refund-description">
              توضیحات تکمیلی برای تیم مالی <span className="text-danger">*</span>
            </label>
            <textarea id="refund-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={4}
              placeholder="شرح کامل علت درخواست بازگشت وجه (حداقل ۲۰ کاراکتر)..."
              className="w-full resize-none rounded-2xl border border-border bg-surface-muted px-4 py-3 text-sm text-text outline-none placeholder:text-text-faint focus:border-accent"
            aria-label="شرح کامل علت درخواست بازگشت وجه (حداقل ۲۰ کاراکتر)" />
          </div>

          <div className="flex gap-2 pt-2">
            <Button className="cta-shine flex-1" variant="success" size="lg" loading={submitting} onClick={handleSubmit}>
              <RotateCcw size={15} />
              ثبت نهایی درخواست استرداد وجه
            </Button>
            <Link href={`/client/requests/${id}`}>
              <Button variant="outline" size="lg">انصراف</Button>
            </Link>
          </div>
        </div>
      </div>
    </AppPage>
  );
}
