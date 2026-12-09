"use client";

import { useState, useEffect, use } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Star, Send } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Alert } from "@/components/ui/Alert";
import { PageHeader } from "@/components/ui/PageHeader";
import { AppPage } from "@/components/layout/AppPage";
import { showToast } from "@/components/ui/Toast";
import { authHeaders } from "@/components/auth/session";
import { playClickTick, playSuccessChime } from "@/core/sound/soundEngine";

export default function ReviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const [rating, setRating] = useState(5);
  const [hoverRating, setHoverRating] = useState(0);
  const [comment, setComment] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [specialistId, setSpecialistId] = useState<string | null>(null);
  const [specialistName, setSpecialistName] = useState<string>("");
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    fetch(`/api/requests/${id}`, { headers: authHeaders() })
      .then((r) => r.json())
      .then((data) => {
        if (data.success) {
          setSpecialistId(data.data.selectedSpecialistId || null);
          setSpecialistName(data.data.selectedOffer?.specialistName || "متخصص کاریکسو");
        } else {
          setLoadError(true);
        }
      })
      .catch(() => setLoadError(true));
  }, [id]);

  const handleSubmit = async () => {
    if (rating === 0) {
      showToast("error", "لطفا امتیاز کلی خود را انتخاب کنید");
      return;
    }
    if (!comment.trim()) {
      showToast("error", "لطفا نظر خود را بنویسید");
      return;
    }
    if (!specialistId) {
      showToast("error", "متخصص انتخاب شده‌ای برای این درخواست یافت نشد");
      return;
    }
    setSubmitting(true);
    playClickTick();
    try {
      const res = await fetch("/api/reviews", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ requestId: id, rating, comment, specialistId }),
      });
      const data = await res.json();
      if (res.ok) {
        playSuccessChime();
        showToast("success", data.message || "نظر و امتیاز شما با موفقیت ثبت شد");
        setTimeout(() => router.push(`/client/requests/${id}`), 800);
      } else {
        showToast("error", data.message || "خطا در ثبت نظر");
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    } finally {
      setSubmitting(false);
    }
  };

  const ratingLabels = ["", "خیلی ضعیف", "ضعیف", "متوسط", "خوب و رضایت‌بخش", "فوق‌العاده و عالی"];

  return (
    <AppPage maxWidth="3xl">
      <div className="space-y-6">
        <PageHeader
          backHref={`/client/requests/${id}`}
          backLabel="بازگشت به درخواست"
          title="ثبت نظر و امتیاز پایان کار"
        />

        {loadError && (
          <Alert tone="danger">
            امکان دریافت اطلاعات درخواست وجود نداشت — مطمئن شوید متخصص برای این پروژه انتخاب شده است
          </Alert>
        )}

        <div className="surface-card p-6 sm:p-8">
          <div className="mb-6 text-center">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-warning/20 bg-warning/10 text-warning">
              <Star size={24} className="fill-warning" />
            </div>
            <h2 className="mb-1 text-xl font-bold text-text">
              ثبت بازخورد برای {specialistName}
            </h2>
            <p className="text-xs text-text-muted">
              امتیاز و بازخورد شفاف شما، شاخص اعتماد متخصصین را تعیین کرده و به تصمیم‌گیری سایر کارفرمایان کمک می‌کند.
            </p>
          </div>

          <div className="mb-8 flex flex-col items-center gap-3 rounded-2xl border border-border bg-surface-muted p-6">
            <div className="mb-1 text-xs text-text-muted">میزان رضایت کلی از خدمات انجام شده</div>
            <div className="flex items-center gap-2" dir="ltr">
              {[1, 2, 3, 4, 5].map((star) => (
                <button
                  key={star}
                  type="button"
                  onClick={() => {
                    playClickTick();
                    setRating(star);
                  }}
                  onMouseEnter={() => setHoverRating(star)}
                  onMouseLeave={() => setHoverRating(0)}
                  className="transition-transform hover:scale-115 cursor-pointer p-1"
                >
                  <Star
                    size={38}
                    className={`transition-colors ${
                      (hoverRating || rating) >= star
                        ? "fill-amber-400 text-amber-400"
                        : "text-border-light"
                    }`}
                  />
                </button>
              ))}
            </div>
            {(hoverRating || rating) > 0 && (
              <p className="mt-1 text-sm font-bold text-warning">
                {ratingLabels[hoverRating || rating]}
              </p>
            )}
          </div>

          <div className="mb-6 space-y-2">
            <label className="block text-xs font-medium text-text-secondary" htmlFor="client-requests-id-review-page-f1">
              متن نظر و جزئیات تجربه همکاری <span className="text-danger">*</span>
            </label>
            <textarea id="client-requests-id-review-page-f1"
              placeholder="در مورد کیفیت کار، دقت در زمان‌بندی، اخلاق حرفه‌ای، تمیزی محیط و منصفانه بودن قیمت بنویسید..."
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              rows={5}
              required
              className="w-full resize-none rounded-2xl border border-border bg-surface-muted px-4 py-3 text-sm text-text outline-none placeholder:text-text-faint focus:border-accent"
            aria-label="در مورد کیفیت کار، دقت در زمان‌بندی، اخلاق حرفه‌ای، تمیزی محیط و منصفانه بودن قیمت بنویسید" />
          </div>

          <div className="flex gap-2">
            <Button className="cta-shine flex-1" size="lg" onClick={handleSubmit} loading={submitting}>
              <Send size={15} />
              ثبت نهایی نظر و امتیاز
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
