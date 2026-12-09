"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, Save, Settings, DollarSign, Shield, ToggleLeft, Package } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Tabs } from "@/components/ui/Tabs";
import { showToast, ToastContainer } from "@/components/ui/Toast";
import { playClickTick, playSuccessChime } from "@/core/sound/soundEngine";

interface ToggleRowProps {
  label: string;
  description: string;
  value: boolean;
  onChange: (v: boolean) => void;
}

function ToggleRow({ label, description, value, onChange }: ToggleRowProps) {
  return (
    <div className="flex items-center justify-between p-4 bg-zinc-950 rounded-2xl border border-zinc-800">
      <div className="flex-1">
        <div className="font-bold text-xs sm:text-sm text-white">{label}</div>
        <div className="text-[11px] text-zinc-400 mt-0.5">{description}</div>
      </div>
      <button
        type="button"
        onClick={() => {
          playClickTick();
          onChange(!value);
        }}
        aria-pressed={value}
        aria-label={label}
        className={`relative w-11 h-6 rounded-full transition-colors shrink-0 cursor-pointer ${value ? "bg-blue-600" : "bg-zinc-800"}`}
      >
        <span className={`absolute top-1 w-4 h-4 bg-white rounded-full transition-all ${value ? "right-1" : "right-6"}`} />
      </button>
    </div>
  );
}

export default function AdminSettingsPage() {
  const [activeTab, setActiveTab] = useState("general");
  const [saving, setSaving] = useState(false);

  const [general, setGeneral] = useState({
    platformName: "کاریکسو",
    supportPhone: "021-12345678",
    supportEmail: "support@karixo.ir",
    currency: "toman",
  });

  const [financial, setFinancial] = useState({
    defaultCommissionPercent: 10,
    prePaymentPercent: 100,
    minTransactionAmount: 50000,
    maxTransactionAmount: 100000000,
    settlementDelayHours: 24,
  });

  const [features, setFeatures] = useState({
    chatEnabled: true,
    cashPaymentEnabled: false,
    reviewsEnabled: true,
    referralEnabled: true,
    aiRecommendationEnabled: true,
    urgentRequestsEnabled: true,
  });

  const save = () => {
    setSaving(true);
    playClickTick();
    setTimeout(() => {
      playSuccessChime();
      showToast("success", "تنظیمات سیستمی با موفقیت ذخیره شد");
      setSaving(false);
    }, 700);
  };

  return (
    <div className="min-h-screen bg-[#050507] text-white flex flex-col font-sans">
      <ToastContainer />

      <header className="bg-[#050507]/80 backdrop-blur-xl border-b border-zinc-800/80 sticky top-0 z-30">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Link href="/admin/dashboard" className="flex items-center gap-2 text-xs font-medium text-zinc-400 hover:text-white transition-colors">
              <ArrowRight size={16} />
              <span>پنل مدیریت</span>
            </Link>
            <span className="text-zinc-700">|</span>
            <h1 className="font-bold text-sm text-white">پیکربندی و تنظیمات پلتفرم کاریکسو</h1>
          </div>
          <Button size="sm" onClick={save} loading={saving} className="bg-blue-600 hover:bg-blue-500 text-xs font-bold rounded-xl">
            <Save size={14} className="ml-1" />
            ذخیره تنظیمات
          </Button>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-8 flex-1 w-full space-y-6">
        <Tabs
          tabs={[
            { id: "general", label: "عمومی", icon: <Settings size={14} /> },
            { id: "financial", label: "مالی و تسویه", icon: <DollarSign size={14} /> },
            { id: "features", label: "قابلیت‌ها و هوش مصنوعی", icon: <ToggleLeft size={14} /> },
            { id: "security", label: "امنیت و نشست‌ها", icon: <Shield size={14} /> },
          ]}
          activeTab={activeTab}
          onChange={(tab) => {
            playClickTick();
            setActiveTab(tab);
          }}
        >
          {activeTab === "general" && (
            <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6 sm:p-8 space-y-4 pt-4">
              <h3 className="font-bold text-sm text-white mb-2">اطلاعات و هویت برند پلتفرم</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input
                  label="نام رسمی پلتفرم"
                  value={general.platformName}
                  onChange={(e) => setGeneral({ ...general, platformName: e.target.value })}
                  className="bg-zinc-950"
                />
                <div>
                  <span id="currency-group-label" className="block text-xs font-bold text-zinc-200 mb-1.5">واحد پول پایه</span>
                  <div className="flex gap-2" role="group" aria-labelledby="currency-group-label">
                    <button
                      type="button"
                      onClick={() => setGeneral({ ...general, currency: "toman" })}
                      className={`flex-1 py-2.5 rounded-xl border text-xs font-bold transition-all ${general.currency === "toman" ? "border-blue-500 bg-blue-500/15 text-white" : "border-zinc-800 bg-zinc-950 text-zinc-400"}`}
                    >
                      تومان (Toman)
                    </button>
                    <button
                      type="button"
                      onClick={() => setGeneral({ ...general, currency: "rial" })}
                      className={`flex-1 py-2.5 rounded-xl border text-xs font-bold transition-all ${general.currency === "rial" ? "border-blue-500 bg-blue-500/15 text-white" : "border-zinc-800 bg-zinc-950 text-zinc-400"}`}
                    >
                      ریال (Rial)
                    </button>
                  </div>
                </div>
                <Input
                  label="شماره تلفن تماس و پشتیبانی"
                  value={general.supportPhone}
                  onChange={(e) => setGeneral({ ...general, supportPhone: e.target.value })}
                  dir="ltr"
                  className="bg-zinc-950"
                />
                <Input
                  label="پست الکترونیک رسمی پشتیبانی"
                  value={general.supportEmail}
                  onChange={(e) => setGeneral({ ...general, supportEmail: e.target.value })}
                  type="email"
                  dir="ltr"
                  className="bg-zinc-950"
                />
              </div>
            </div>
          )}

          {activeTab === "financial" && (
            <div className="space-y-4 pt-4">
              <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6 sm:p-8 space-y-4">
                <h3 className="font-bold text-sm text-white mb-2">قوانین کمیسیون و پرداخت</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Input
                    label="درصد کمیسیون پیش‌فرض پلتفرم (%)"
                    type="number"
                    value={financial.defaultCommissionPercent}
                    onChange={(e) => setFinancial({ ...financial, defaultCommissionPercent: Number(e.target.value) })}
                    hint="کارمزد استاندارد کاریکسو از پروژه‌ها"
                    className="bg-zinc-950"
                  />
                  <Input
                    label="درصد پیش‌پرداخت پیش‌فرض سیاست خدمت (%)"
                    type="number"
                    value={financial.prePaymentPercent}
                    onChange={(e) => setFinancial({ ...financial, prePaymentPercent: Number(e.target.value) })}
                    hint="سیاست پرداخت هر خدمت می‌تواند کامل، مرحله‌ای یا پس از اتمام باشد"
                    className="bg-zinc-950"
                  />
                </div>
              </div>

              <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6 sm:p-8 space-y-4">
                <h3 className="font-bold text-sm text-white mb-2">سقف و کف مبالغ تراکنش</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Input
                    label="حداقل مبلغ سفارش (تومان)"
                    type="number"
                    value={financial.minTransactionAmount}
                    onChange={(e) => setFinancial({ ...financial, minTransactionAmount: Number(e.target.value) })}
                    dir="ltr"
                    className="bg-zinc-950"
                  />
                  <Input
                    label="حداکثر سقف سفارش (تومان)"
                    type="number"
                    value={financial.maxTransactionAmount}
                    onChange={(e) => setFinancial({ ...financial, maxTransactionAmount: Number(e.target.value) })}
                    dir="ltr"
                    className="bg-zinc-950"
                  />
                </div>
                <Input
                  label="مدت زمان تاخیر در تسویه خودکار (ساعت)"
                  type="number"
                  value={financial.settlementDelayHours}
                  onChange={(e) => setFinancial({ ...financial, settlementDelayHours: Number(e.target.value) })}
                  hint="بازه زمانی فرصت بررسی کیفیت پیش از تسویه نهایی پایا"
                  className="bg-zinc-950"
                />
              </div>
            </div>
          )}

          {activeTab === "features" && (
            <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6 sm:p-8 space-y-3 pt-4">
              <h3 className="font-bold text-sm text-white mb-2">مدیریت ماژول‌ها و هوش مصنوعی</h3>
              <ToggleRow
                label="پیام‌رسان امن و چت درون‌برنامه"
                description="امکان تبادل پیام بین کارفرما و متخصص"
                value={features.chatEnabled}
                onChange={(v) => setFeatures({ ...features, chatEnabled: v })}
              />
              <ToggleRow
                label="سیستم نظرات و امتیازدهی چندبعدی"
                description="امکان ثبت نظر پس از اتمام پروژه"
                value={features.reviewsEnabled}
                onChange={(v) => setFeatures({ ...features, reviewsEnabled: v })}
              />
              <ToggleRow
                label="ایجنت هوش مصنوعی زنده و تطبیق هوشمند"
                description="پشتیبانی ۲۴ ساعته و تطبیق اتوماتیک متخصصان با سفارشات"
                value={features.aiRecommendationEnabled}
                onChange={(v) => setFeatures({ ...features, aiRecommendationEnabled: v })}
              />
              <ToggleRow
                label="درخواست‌های فوری (زیر ۲۴ ساعت)"
                description="امکان ثبت سفارشات با اولویت بالا در بازار"
                value={features.urgentRequestsEnabled}
                onChange={(v) => setFeatures({ ...features, urgentRequestsEnabled: v })}
              />
            </div>
          )}

          {activeTab === "security" && (
            <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6 sm:p-8 space-y-4 pt-4">
              <h3 className="font-bold text-sm text-white mb-2">تنظیمات امنیت، احراز هویت و نشست‌ها</h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <Input
                  label="حداکثر تلاش ورود ناموفق"
                  type="number"
                  defaultValue={5}
                  className="bg-zinc-950"
                />
                <Input
                  label="مدت انقضای نشست امن (دقیقه)"
                  type="number"
                  defaultValue={60}
                  className="bg-zinc-950"
                />
                <Input
                  label="مدت اعتبار کد پیامک OTP (ثانیه)"
                  type="number"
                  defaultValue={120}
                  className="bg-zinc-950"
                />
              </div>
            </div>
          )}
        </Tabs>
      </main>
    </div>
  );
}
