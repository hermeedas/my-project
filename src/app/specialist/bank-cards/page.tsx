"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import {
  ArrowRight,
  CreditCard,
  Landmark,
  Plus,
  Trash2,
  Star,
  CheckCircle,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { KarixoBrandLink } from "@/components/ui/KarixoLogo";
import { Input } from "@/components/ui/Input";
import { Badge } from "@/components/ui/Badge";
import { Modal } from "@/components/ui/Modal";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { showToast, ToastContainer } from "@/components/ui/Toast";
import { authHeaders } from "@/components/auth/session";
import { formatJalaliDate } from "@/core/utils/jalali";
import { irIbanValid, luhnValid } from "@/core/utils/bankCard";
import { playClickTick, playSuccessChime } from "@/core/sound/soundEngine";

interface BankCard {
  id: string;
  bankName: string;
  cardHolderName: string;
  maskedPan: string;
  iban: string;
  verificationStatus: string;
  isDefault: boolean;
  verifiedAt: string | null;
  createdAt: string;
}

const BANK_PRESETS = [
  "بانک ملت",
  "بانک ملی",
  "بانک تجارت",
  "بانک صادرات",
  "بانک سپه",
  "بانک پاسارگاد",
  "بانک پارسیان",
  "بانک سامان",
  "بانک ملل",
  "بانک آینده",
  "بانک رفاه",
  "بانک کشاورزی",
  "بانک مسکن",
  "بانک دی",
  "بانک شهر",
];

export default function SpecialistBankCardsPage() {
  const [cards, setCards] = useState<BankCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
    cardNumber: "",
    bankName: "",
    cardHolderName: "",
    iban: "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<BankCard | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadCards = () => {
    fetch("/api/specialists/me/cards", { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => {
        if (d.success) setCards(d.data || []);
      })
      .catch(() => undefined)
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadCards();
  }, []);

  const validate = () => {
    const next: Record<string, string> = {};
    if (!luhnValid(form.cardNumber)) next.cardNumber = "شماره کارت معتبر نیست (۱۶ رقم بر اساس الگوریتم لوهن)";
    if (!irIbanValid(form.iban)) next.iban = "شماره شبا معتبر نیست (IR + ۲۴ رقم)";
    if (!form.bankName.trim()) next.bankName = "نام بانک الزامی است";
    if (form.cardHolderName.trim().length < 3) next.cardHolderName = "نام دارنده کارت الزامی است";
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const addCard = async () => {
    if (!validate()) return;
    setSubmitting(true);
    playClickTick();
    try {
      const res = await fetch("/api/specialists/me/cards", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (res.ok) {
        playSuccessChime();
        showToast("success", data.message || "کارت بانکی افزوده و تایید شد");
        setShowForm(false);
        setForm({ cardNumber: "", bankName: "", cardHolderName: "", iban: "" });
        loadCards();
      } else {
        showToast("error", data.message || "خطا در ثبت کارت");
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    } finally {
      setSubmitting(false);
    }
  };

  const setDefault = async (card: BankCard) => {
    playClickTick();
    try {
      const res = await fetch(`/api/specialists/me/cards/${card.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ isDefault: true }),
      });
      const data = await res.json();
      if (res.ok) {
        showToast("success", "کارت پیش‌فرض تسویه تغییر کرد");
        loadCards();
      } else {
        showToast("error", data.message || "خطا در تغییر کارت پیش‌فرض");
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    }
  };

  const deleteCard = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    playClickTick();
    try {
      const res = await fetch(`/api/specialists/me/cards/${deleteTarget.id}`, {
        method: "DELETE",
        headers: authHeaders(),
      });
      const data = await res.json();
      if (res.ok) {
        showToast("success", "کارت حذف شد");
        setDeleteTarget(null);
        loadCards();
      } else {
        showToast("error", data.message || "خطا در حذف کارت");
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#050507] text-white flex flex-col font-sans">
      <ToastContainer />

      <header className="bg-[#050507]/80 backdrop-blur-xl border-b border-zinc-800/80 sticky top-0 z-30">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <KarixoBrandLink size={28} />
            <Link href="/specialist/earnings" className="flex items-center gap-2 text-xs font-medium text-zinc-400 hover:text-white transition-colors">
              <ArrowRight size={16} />
              <span>بازگشت به تراکنش‌ها و تسویه</span>
            </Link>
          </div>
          <div className="flex items-center gap-2 font-bold text-sm text-white">
            <Landmark size={16} className="text-emerald-400" />
            <span>مدیریت حساب‌ها و کارت‌های بانکی تسویه</span>
          </div>
          <div className="w-16" />
        </div>
      </header>

      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-8 space-y-6 flex-1 w-full min-w-0">
        {/* Info */}
        <div className="bg-gradient-to-r from-blue-950/40 via-zinc-900/60 to-blue-950/40 border border-blue-500/20 rounded-3xl p-5">
          <div className="flex items-start gap-3.5">
            <ShieldCheck size={20} className="text-blue-400 shrink-0 mt-0.5" />
            <div className="text-xs text-zinc-300 leading-relaxed">
              <p className="font-bold text-white mb-1">واریز به شبا طبق بررسی مالی:</p>
              <p>
                کارت‌های شما پس از ثبت، توسط الگوریتم‌های بانکی شاپرک (Luhn و شماره شبا) اعتبارسنجی می‌شوند. برای امنیت اطلاعات، شماره کامل کارت ذخیره نمی‌شود و تسویه‌ها به صورت مستقیم به شماره شبای شما واریز می‌گردد.
              </p>
            </div>
          </div>
        </div>

        {/* Cards */}
        {loading ? (
          <div className="text-zinc-400 text-xs text-center py-8">در حال بارگذاری اطلاعات کارت‌ها...</div>
        ) : cards.length === 0 ? (
          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-8 text-center">
            <EmptyState
              icon={<CreditCard size={40} className="text-zinc-600" />}
              title="کارت بانکی ثبت نشده است"
              description="برای دریافت مبالغ پروژه‌ها، حداقل یک کارت بانکی و شماره شبا اضافه کنید."
              action={
                <Button onClick={() => setShowForm(true)} className="bg-blue-600 hover:bg-blue-500 text-xs font-bold rounded-xl mt-3">
                  <Plus size={14} className="ml-1" />
                  افزودن کارت بانکی جدید
                </Button>
              }
            />
          </div>
        ) : (
          <div className="space-y-4">
            {cards.map((card) => (
              <div key={card.id} className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-5 hover:border-blue-500/40 transition-all card-lift">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-start gap-3.5">
                    <div className="w-12 h-12 rounded-2xl bg-zinc-950 border border-zinc-800 flex items-center justify-center text-blue-400 shrink-0">
                      <Landmark size={22} />
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap mb-1">
                        <h3 className="font-bold text-sm text-white">{card.bankName}</h3>
                        {card.isDefault && (
                          <Badge variant="info" size="sm">
                            <Star size={10} className="ml-1 fill-blue-400" />
                            حساب پیش‌فرض تسویه
                          </Badge>
                        )}
                        {card.verificationStatus === "approved" ? (
                          <Badge variant="success" size="sm">
                            <CheckCircle size={10} className="ml-1" />
                            تایید شده
                          </Badge>
                        ) : (
                          <Badge variant="danger" size="sm">
                            <XCircle size={10} className="ml-1" />
                            تایید نشده
                          </Badge>
                        )}
                      </div>
                      <div className="text-sm font-bold text-white mt-1 tracking-widest" dir="ltr">{card.maskedPan}</div>
                      <div className="text-xs text-zinc-300 mt-1">{card.cardHolderName}</div>
                      <div className="text-xs text-zinc-400 mt-0.5" dir="ltr">{card.iban}</div>
                      <div className="text-[10px] text-zinc-500 mt-2">
                        ثبت شده در {formatJalaliDate(card.createdAt)}
                        {card.verifiedAt && ` • تایید در ${formatJalaliDate(card.verifiedAt)}`}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-col gap-2 shrink-0">
                    {!card.isDefault && (
                      <Button variant="outline" size="sm" className="text-xs border-zinc-800" onClick={() => setDefault(card)}>
                        <Star size={13} className="ml-1" />
                        پیش‌فرض کن
                      </Button>
                    )}
                    <Button variant="ghost" size="sm" className="text-red-400 hover:bg-red-500/10 text-xs" onClick={() => setDeleteTarget(card)}>
                      <Trash2 size={13} className="ml-1" />
                      حذف
                    </Button>
                  </div>
                </div>
              </div>
            ))}

            <Button variant="outline" className="w-full rounded-2xl border-zinc-800 text-xs text-zinc-300 font-bold py-3.5" onClick={() => setShowForm(true)}>
              <Plus size={16} className="ml-1 text-blue-400" />
              افزودن کارت بانکی و شبای جدید
            </Button>
          </div>
        )}
      </div>

      {/* Add card modal */}
      <Modal open={showForm} onClose={() => setShowForm(false)} title="افزودن کارت بانکی و حساب تسویه" size="md">
        <div className="space-y-4 py-2">
          <Input
            label="شماره ۱۶ رقمی کارت بانکی"
            placeholder="6219 8619 1234 5678"
            value={form.cardNumber}
            onChange={(e) => setForm({ ...form, cardNumber: e.target.value })}
            dir="ltr"
            error={errors.cardNumber}
            className="bg-zinc-950"
          />

          <div>
            <label className="block text-xs font-bold text-zinc-200 mb-1.5" htmlFor="specialist-bank-cards-page-f1">نام بانک صادرکننده</label>
            <select id="specialist-bank-cards-page-f1"
              value={form.bankName}
              onChange={(e) => setForm({ ...form, bankName: e.target.value })}
              className="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-4 py-2.5 text-xs text-white outline-none focus:border-blue-500"
            >
              <option value="">انتخاب بانک...</option>
              {BANK_PRESETS.map((b) => (
                <option key={b} value={b}>{b}</option>
              ))}
            </select>
            {errors.bankName && <p className="text-xs text-red-400 mt-1">{errors.bankName}</p>}
          </div>

          <Input
            label="نام و نام خانوادگی دارنده حساب"
            placeholder="مثلا: حسین رضایی"
            value={form.cardHolderName}
            onChange={(e) => setForm({ ...form, cardHolderName: e.target.value })}
            error={errors.cardHolderName}
            className="bg-zinc-950"
          />

          <Input
            label="شماره شبا (IBAN)"
            placeholder="IR062960000000100324200001"
            value={form.iban}
            onChange={(e) => setForm({ ...form, iban: e.target.value })}
            dir="ltr"
            error={errors.iban}
            className="bg-zinc-950"
          />

          <div className="flex gap-2 pt-2">
            <Button className="flex-1 bg-blue-600 hover:bg-blue-500 text-xs font-bold rounded-xl py-3" loading={submitting} onClick={addCard}>
              <ShieldCheck size={14} className="ml-1" />
              ثبت و استعلام حساب بانکی
            </Button>
            <Button variant="outline" className="border-zinc-800 text-xs rounded-xl" onClick={() => setShowForm(false)}>انصراف</Button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        onConfirm={deleteCard}
        loading={deleting}
        title="حذف کارت بانکی"
        description={
          deleteTarget
            ? `کارت ${deleteTarget.bankName} (${deleteTarget.maskedPan}) حذف شود؟`
            : ""
        }
        confirmText="حذف کارت"
        variant="danger"
      />
    </div>
  );
}
