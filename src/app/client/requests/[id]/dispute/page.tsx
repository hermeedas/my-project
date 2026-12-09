"use client";

import { useState, use } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Send, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Alert } from "@/components/ui/Alert";
import { PageHeader } from "@/components/ui/PageHeader";
import { AppPage } from "@/components/layout/AppPage";
import { showToast } from "@/components/ui/Toast";
import { authHeaders } from "@/components/auth/session";
import { playClickTick } from "@/core/sound/soundEngine";

const DISPUTE_REASONS = [
  { id: "service_incomplete", label: "خدمات ناقص یا ناتمام رها شده است" },
  { id: "quality_issue", label: "کیفیت کار بسیار پایین‌تر از توافق است" },
  { id: "specialist_absent", label: "متخصص در محل حاضر نشد یا پاسخگو نیست" },
  { id: "payment_problem", label: "مغایرت در مبالغ یا درخواست وجه اضافه خارج از پلتفرم" },
  { id: "damage", label: "بروز آسیب یا خسارت به اموال و تجهیزات" },
  { id: "other", label: "سایر موارد نیازمند داوری رسمی" },
];

export default function DisputePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async () => {
    if (!reason) {
      showToast("error", "لطفا دلیل شکایت را انتخاب کنید");
      return;
    }
    if (!description.trim() || description.length < 20) {
      showToast("error", "توضیحات شکایت باید حداقل ۲۰ کاراکتر باشد");
      return;
    }
    setSubmitting(true);
    playClickTick();
    try {
      const res = await fetch("/api/tickets", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({
          subject: `ثبت اختلاف و شکایت رسمی در سفارش: ${id}`,
          description: `دلیل: ${reason}\n\nشرح مشکل:\n${description.trim()}`,
          category: "dispute",
          relatedRequestId: id,
          priority: "urgent",
        }),
      });
      const data = await res.json();
      if (res.ok) {
        showToast("success", "شکایت شما ثبت و پرونده به شورای داوری کاریکسو ارجاع شد");
        setTimeout(() => router.push(`/client/requests/${id}`), 1000);
      } else {
        showToast("error", data.message || "خطا در ثبت اختلاف");
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AppPage maxWidth="3xl">
      <div className="space-y-6">
        <PageHeader
          backHref={`/client/requests/${id}`}
          backLabel="بازگشت به سفارش"
          title="مرکز داوری و حل اختلاف"
        />

        <Alert tone="danger" title="هشدار داوری و توقف موقت تسویه">
          با ثبت این فرم، تسویه معامله تا تصمیم طبق سیاست قرارداد متوقف می‌شود. کارشناسان کاریکسو مستندات طرفین را بررسی می‌کنند. نتیجه اختلاف به نفع هیچ طرفی از پیش تضمین نمی‌شود.
        </Alert>

        <div className="surface-card space-y-6 p-6 sm:p-8">
          <div>
            <label className="mb-3 block text-xs font-bold text-text" htmlFor="client-requests-id-dispute-page-f1">
              علت اصلی درخواست داوری و اختلاف <span className="text-danger">*</span>
            </label>
            <div className="space-y-2">
              {DISPUTE_REASONS.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => {
                    playClickTick();
                    setReason(r.id);
                  }}
                  className={`flex w-full cursor-pointer items-center gap-3 rounded-2xl border p-3 text-right transition-all ${
                    reason === r.id
                      ? "border-danger/60 bg-danger/10 text-text"
                      : "border-border bg-surface-muted text-text-muted hover:border-border-light hover:text-text"
                  }`}
                >
                  <div
                    className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                      reason === r.id ? "border-danger bg-danger" : "border-border-light"
                    }`}
                  >
                    {reason === r.id && <div className="w-1.5 h-1.5 rounded-full bg-white" />}
                  </div>
                  <span className="text-xs font-medium">{r.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-bold text-text" htmlFor="dispute-description">
              توضیحات کامل و شرح ماجرا <span className="text-danger">*</span>
            </label>
            <textarea id="dispute-description"
              placeholder="شرح کامل رویداد، اقدامات انجام شده یا نشده توسط متخصص، و خواسته نهایی خود را بنویسید..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={5}
              required
              className="w-full resize-none rounded-2xl border border-border bg-surface-muted px-4 py-3 text-sm text-text outline-none placeholder:text-text-faint focus:border-danger"
            aria-label="شرح کامل رویداد، اقدامات انجام شده یا نشده توسط متخصص، و خواسته نهایی خود را بنویسید" />
          </div>

          <div className="flex gap-2 pt-2">
            <Button variant="danger" className="flex-1" size="lg" onClick={handleSubmit} loading={submitting}>
              <Send size={15} />
              ثبت و ارجاع به شورای داوری کاریکسو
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
