"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { ArrowRight, CreditCard, Plus, Trash2, Star, CheckCircle, ShieldCheck, Landmark } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { KarixoBrandLink } from "@/components/ui/KarixoLogo";
import { Input } from "@/components/ui/Input";
import { showToast, ToastContainer } from "@/components/ui/Toast";
import { EmptyState } from "@/components/ui/EmptyState";
import { authHeaders } from "@/components/auth/session";
import { luhnValid } from "@/core/utils/bankCard";
import { playClickTick, playSuccessChime } from "@/core/sound/soundEngine";

interface SavedCard {
  id: string;
  maskedNumber: string;
  holderName: string;
  bankName: string;
  isDefault: boolean;
  addedAt: string;
}

export default function ClientPaymentMethodsPage() {
  const [cards, setCards] = useState<SavedCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ number: "", holderName: "", bankName: "" });

  const loadCards = () => {
    fetch("/api/users/payment-methods", { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => {
        if (d.success) {
          setCards(
            (d.data || []).map((c: { id: string; maskedPan: string; cardHolderName: string; bankName: string; isDefault: boolean; createdAt: string }) => ({
              id: c.id,
              maskedNumber: c.maskedPan,
              holderName: c.cardHolderName,
              bankName: c.bankName,
              isDefault: c.isDefault,
              addedAt: c.createdAt,
            }))
          );
        }
      })
      .catch(() => undefined)
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadCards();
  }, []);

  const addCard = async () => {
    if (!luhnValid(form.number)) {
      showToast("error", "شماره کارت معتبر نیست");
      return;
    }
    if (!form.holderName.trim()) {
      showToast("error", "نام دارنده کارت الزامی است");
      return;
    }
    playClickTick();
    try {
      const res = await fetch("/api/users/payment-methods", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({
          cardNumber: form.number,
          holderName: form.holderName.trim(),
          bankName: form.bankName.trim() || "بانک",
        }),
      });
      const data = await res.json();
      if (res.ok) {
        playSuccessChime();
        showToast("success", "کارت با موفقیت افزوده شد");
        setShowForm(false);
        setForm({ number: "", holderName: "", bankName: "" });
        loadCards();
      } else {
        showToast("error", data.message || "خطا در افزودن کارت");
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    }
  };

  const removeCard = async (id: string) => {
    playClickTick();
    try {
      const res = await fetch(`/api/users/payment-methods/${id}`, {
        method: "DELETE",
        headers: authHeaders(),
      });
      const data = await res.json();
      if (res.ok) {
        showToast("info", "کارت حذف شد");
        loadCards();
      } else {
        showToast("error", data.message || "خطا در حذف کارت");
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    }
  };

  const setDefault = async (id: string) => {
    playClickTick();
    try {
      const res = await fetch(`/api/users/payment-methods/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ isDefault: true }),
      });
      const data = await res.json();
      if (res.ok) {
        showToast("success", "کارت پیش‌فرض تغییر کرد");
        loadCards();
      } else {
        showToast("error", data.message || "خطا در تغییر کارت پیش‌فرض");
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    }
  };

  return (
    <div className="min-h-screen bg-[#050507] text-white flex flex-col font-sans">
      <ToastContainer />
      <header className="bg-[#050507]/80 backdrop-blur-xl border-b border-zinc-800/80 sticky top-0 z-30">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <Link href="/client/dashboard" className="flex items-center gap-2 text-xs font-medium text-zinc-400 hover:text-white transition-colors">
            <ArrowRight size={16} />
            <span>بازگشت به میز کار</span>
          </Link>
          <div className="flex items-center gap-2 font-bold text-sm text-white">
            <CreditCard size={16} className="text-blue-400" />
            <span>کارت‌های بانکی ذخیره‌شده</span>
          </div>
          <div className="w-16" />
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 sm:px-6 py-8 space-y-6 flex-1 w-full">
        <div className="bg-gradient-to-r from-blue-950/40 via-zinc-900/60 to-blue-950/40 border border-blue-500/20 rounded-3xl p-5 flex items-center gap-3">
          <ShieldCheck size={20} className="text-blue-400 shrink-0" />
          <p className="text-xs text-zinc-300 leading-relaxed">
            شماره کامل کارت ذخیره نمی‌شود؛ فقط ۴ رقم پایانی به‌صورت ماسک‌شده نمایش داده می‌شود.
          </p>
        </div>

        {loading ? (
          <div className="text-xs text-zinc-400 py-8 text-center">در حال بارگذاری کارت‌ها...</div>
        ) : cards.length === 0 && !showForm ? (
          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-8 text-center">
            <EmptyState
              icon={<CreditCard size={40} className="text-zinc-600" />}
              title="کارتی ذخیره نشده است"
              description="برای پرداخت سریع‌تر در درگاه، کارت بانکی خود را اضافه کنید."
              action={
                <Button onClick={() => setShowForm(true)} className="bg-blue-600 hover:bg-blue-500 text-xs font-bold rounded-xl mt-3">
                  <Plus size={14} className="ml-1" />
                  افزودن کارت
                </Button>
              }
            />
          </div>
        ) : (
          <div className="space-y-3">
            {cards.map((card) => (
              <div key={card.id} className="bg-zinc-900/60 border border-zinc-800/80 rounded-2xl p-5 flex items-center justify-between gap-4 hover:border-blue-500/40 transition-all card-lift">
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="w-11 h-11 rounded-2xl bg-zinc-950 border border-zinc-800 flex items-center justify-center text-blue-400 shrink-0">
                    <CreditCard size={20} />
                  </div>
                  <div className="min-w-0">
                    <div className="font-bold text-xs sm:text-sm text-white flex items-center gap-2">
                      <span dir="ltr">{card.maskedNumber}</span>
                      {card.isDefault && (
                        <span className="inline-flex items-center gap-1 text-[10px] text-emerald-400 font-bold bg-emerald-500/10 px-2 py-0.5 rounded-md">
                          <CheckCircle size={11} /> پیش‌فرض
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-zinc-400 mt-0.5 truncate">{card.holderName} • {card.bankName}</div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {!card.isDefault && (
                    <Button variant="ghost" size="sm" onClick={() => setDefault(card.id)} className="text-xs text-zinc-400 hover:text-white">
                      <Star size={13} className="ml-1" />
                      پیش‌فرض
                    </Button>
                  )}
                  <Button variant="ghost" size="sm" onClick={() => removeCard(card.id)} className="text-xs text-red-400 hover:bg-red-500/10">
                    <Trash2 size={13} className="ml-1" />
                    حذف
                  </Button>
                </div>
              </div>
            ))}
            {!showForm && (
              <Button variant="outline" className="w-full rounded-2xl border-zinc-800 text-xs text-zinc-300 font-bold py-3.5" onClick={() => setShowForm(true)}>
                <Plus size={15} className="ml-1 text-blue-400" />
                افزودن کارت بانکی جدید
              </Button>
            )}
          </div>
        )}

        {showForm && (
          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6 sm:p-8 space-y-4 shadow-xl">
            <h2 className="font-bold text-sm text-white">افزودن کارت بانکی جدید</h2>
            <Input
              label="شماره ۱۶ رقمی کارت بانکی"
              value={form.number}
              onChange={(e) => setForm({ ...form, number: e.target.value })}
              placeholder="1234 5678 9012 3456"
              dir="ltr"
              maxLength={19}
              className="bg-zinc-950"
            />
            <Input
              label="نام و نام خانوادگی دارنده کارت"
              value={form.holderName}
              onChange={(e) => setForm({ ...form, holderName: e.target.value })}
              placeholder="علی محمدی"
              className="bg-zinc-950"
            />
            <Input
              label="نام بانک صادرکننده"
              value={form.bankName}
              onChange={(e) => setForm({ ...form, bankName: e.target.value })}
              placeholder="بانک ملت"
              className="bg-zinc-950"
            />
            <div className="flex gap-2 pt-2">
              <Button onClick={addCard} className="flex-1 bg-blue-600 hover:bg-blue-500 text-xs font-bold rounded-xl py-3">افزودن کارت</Button>
              <Button variant="outline" className="border-zinc-800 text-xs rounded-xl" onClick={() => setShowForm(false)}>انصراف</Button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
