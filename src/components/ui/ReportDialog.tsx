"use client";

import { useState } from "react";
import { Flag, X, Send, CheckCircle2, AlertCircle } from "lucide-react";
import { Button } from "./Button";
import { showToast } from "./Toast";

interface ReportDialogProps {
  entityType: "user" | "message" | "review" | "offer";
  entityId: string;
  entityName?: string;
  trigger?: React.ReactNode;
}

const REPORT_CATEGORIES = [
  { value: "fraud", label: "کلاهبرداری یا رفتار مشکوک" },
  { value: "inappropriate_content", label: "محتوای نامناسب" },
  { value: "impersonation", label: "جعل هویت" },
  { value: "spam", label: "هرزنامه یا تبلیغات" },
  { value: "violation", label: "نقض قوانین پلتفرم" },
  { value: "other", label: "سایر موارد" },
];

export function ReportDialog({ entityType, entityId, entityName, trigger }: ReportDialogProps) {
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState("");
  const [description, setDescription] = useState("");
  const [loading, setLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = async () => {
    if (!category) {
      showToast("error", "لطفاً دسته‌بندی گزارش را انتخاب کنید");
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entityType,
          entityId,
          category,
          description: description || undefined,
        }),
      });

      const data = await res.json();

      if (res.ok) {
        setSubmitted(true);
        showToast("success", data.message || "گزارش شما ثبت شد");
      } else {
        showToast("error", data.message || "خطا در ثبت گزارش");
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    } finally {
      setLoading(false);
    }
  };

  const handleClose = () => {
    setOpen(false);
    setCategory("");
    setDescription("");
    setSubmitted(false);
  };

  const entityLabel =
    entityType === "user"
      ? "کاربر"
      : entityType === "message"
      ? "پیام"
      : entityType === "review"
      ? "نظر"
      : "پیشنهاد";

  return (
    <>
      {/* Trigger */}
      {trigger ? (
        <button type="button" onClick={() => setOpen(true)} className="contents">
          {trigger}
        </button>
      ) : (
        <button
          onClick={() => setOpen(true)}
          className="flex items-center gap-1.5 text-xs text-zinc-500 hover:text-red-400 transition-colors"
          aria-label={`گزارش ${entityLabel}`}
        >
          <Flag size={14} />
          <span>گزارش</span>
        </button>
      )}

      {/* Dialog */}
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          {/* Backdrop */}
          <button
            type="button"
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
            aria-label="بستن پنجره گزارش"
            onClick={handleClose}
          />

          {/* Dialog */}
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="report-dialog-title"
            className="relative w-full max-w-md bg-zinc-900 border border-zinc-800 rounded-3xl p-6 shadow-2xl"
          >
            {/* Close */}
            <button
              onClick={handleClose}
              className="absolute top-4 left-4 text-zinc-500 hover:text-white transition-colors"
              aria-label="بستن"
            >
              <X size={20} />
            </button>

            {submitted ? (
              /* Success State */
              <div className="text-center py-8">
                <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center">
                  <CheckCircle2 size={32} className="text-emerald-400" />
                </div>
                <h3 id="report-dialog-title" className="text-lg font-bold text-white mb-2">
                  گزارش شما ثبت شد
                </h3>
                <p className="text-sm text-zinc-400 leading-relaxed mb-6">
                  از اینکه به حفظ امنیت جامعه کاریکسو کمک می‌کنید سپاسگزاریم.
                  تیم بررسی در اسرع وقت گزارش شما را بررسی خواهد کرد.
                </p>
                <Button
                  onClick={handleClose}
                  className="w-full bg-zinc-800 hover:bg-zinc-700 text-white rounded-xl"
                >
                  بستن
                </Button>
              </div>
            ) : (
              /* Form */
              <>
                <div className="flex items-center gap-3 mb-6">
                  <div className="w-10 h-10 rounded-xl bg-red-500/10 border border-red-500/20 flex items-center justify-center">
                    <Flag size={18} className="text-red-400" />
                  </div>
                  <div>
                    <h3 id="report-dialog-title" className="font-bold text-white">
                      گزارش {entityLabel}
                    </h3>
                    {entityName && (
                      <p className="text-xs text-zinc-500">{entityName}</p>
                    )}
                  </div>
                </div>

                {/* Category */}
                <div className="mb-4">
                  <p id="report-category-label" className="block text-xs font-medium text-zinc-400 mb-2">
                    دلیل گزارش
                  </p>
                  <div className="grid grid-cols-2 gap-2" role="group" aria-labelledby="report-category-label">
                    {REPORT_CATEGORIES.map((cat) => (
                      <button
                        key={cat.value}
                        type="button"
                        aria-pressed={category === cat.value}
                        onClick={() => setCategory(cat.value)}
                        className={`p-2.5 rounded-xl border text-xs text-right transition-all ${
                          category === cat.value
                            ? "border-red-500/50 bg-red-500/10 text-red-300"
                            : "border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:border-zinc-700"
                        }`}
                      >
                        {cat.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Description */}
                <div className="mb-6">
                  <label className="block text-xs font-medium text-zinc-400">
                    <span className="mb-2 block">توضیحات (اختیاری)</span>
                    <textarea
                      aria-label="توضیحات گزارش"
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="جزئیات بیشتر درباره مشکل..."
                      rows={3}
                      maxLength={1000}
                      className="w-full bg-zinc-950/60 border border-zinc-800 rounded-xl p-3 text-xs text-white placeholder:text-zinc-600 outline-none focus:border-red-500/50 transition-colors resize-none"
                    />
                  </label>
                </div>

                {/* Notice */}
                <div className="flex items-start gap-2 mb-4 p-3 rounded-xl bg-zinc-950/60 border border-zinc-800">
                  <AlertCircle size={14} className="text-zinc-500 shrink-0 mt-0.5" />
                  <p className="text-[11px] text-zinc-500 leading-relaxed">
                    گزارش شما محرمانه نگهداری می‌شود و هویت شما به کاربر مورد نظر اعلام نخواهد شد.
                  </p>
                </div>

                {/* Actions */}
                <div className="flex gap-2">
                  <Button
                    onClick={handleClose}
                    className="flex-1 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 rounded-xl"
                  >
                    انصراف
                  </Button>
                  <Button
                    onClick={handleSubmit}
                    loading={loading}
                    disabled={!category}
                    className="flex-1 bg-red-600 hover:bg-red-500 text-white rounded-xl"
                  >
                    <Send size={14} className="ml-1.5" />
                    ارسال گزارش
                  </Button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
