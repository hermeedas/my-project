"use client";

import React, { useState } from "react";
import Link from "next/link";
import { motion, AnimatePresence } from "framer-motion";
import {
  ShieldCheck,
  Lock,
  CheckCircle2,
  Wallet,
  ArrowLeft,
  MessageSquareText,
} from "lucide-react";
import { Button } from "@/components/ui/Button";

const ESCROW_STAGES = [
  {
    id: "lock",
    step: "۱",
    title: "ثبت پرداخت معامله",
    shortDesc: "روش پرداخت بر اساس نوع خدمت و شرایط قرارداد تعیین می‌شود و از درگاه معتبر ثبت می‌گردد.",
    fullDetails:
      "پس از توافق، پرداخت طبق سیاست همان خدمت — کامل، مرحله‌ای یا پس از اتمام — از درگاه معتبر انجام و به معامله متصل می‌شود. کاریکسو بانک یا نگهدارنده وجوه کاربران نیست؛ وضعیت پرداخت، کارمزد و تسویه در دفترکل ثبت و قابل پیگیری است. دسترسی تماس نیز تابع قرارداد و سیاست خدمت است، نه پرداخت به‌تنهایی.",
    guarantee: "مبالغ و کارمزد از قرارداد محاسبه می‌شود، نه از مرورگر",
    icon: Lock,
    color: "text-blue-400 bg-blue-500/10 border-blue-500/30",
  },
  {
    id: "execution",
    step: "۲",
    title: "اجرای خدمت در بستر قرارداد",
    shortDesc: "متخصص طبق زمان‌بندی و شرح توافق‌شده کار را در بستر کاریکسو پیش می‌برد.",
    fullDetails:
      "در طول اجرای خدمت، گفتگوها و توافقات در پیام‌رسان کاریکسو مستند می‌شود. تغییر زمان‌بندی یا جزئیات باید در همین محیط ثبت شود تا قابل پیگیری بماند. کیفیت اجرا بر عهده متخصص است و کاریکسو بستر قرارداد، پیگیری و داوری را فراهم می‌کند.",
    guarantee: "مستندسازی گفتگو و توافقات در پلتفرم",
    icon: MessageSquareText,
    color: "text-cyan-400 bg-cyan-500/10 border-cyan-500/30",
  },
  {
    id: "verification",
    step: "۳",
    title: "بررسی کیفیت و تایید پایان کار",
    shortDesc: "کارفرما نتیجه را بررسی می‌کند و در صورت انطباق با توافق، پایان کار را تایید می‌نماید.",
    fullDetails:
      "پس از اعلام پایان کار توسط متخصص، کارفرما نتیجه را با قرارداد می‌سنجد. اگر مطابق توافق بود، تایید پایان کار ثبت می‌شود. در صورت نقص یا اختلاف، امکان درخواست اصلاح، ثبت اختلاف یا درخواست بازگشت وجه طبق سیاست قرارداد وجود دارد. کاریکسو نتیجه اختلاف را به نفع هیچ طرفی تضمین نمی‌کند.",
    guarantee: "فرآیند اختلاف و بازگشت وجه طبق سیاست قرارداد",
    icon: CheckCircle2,
    color: "text-emerald-400 bg-emerald-500/10 border-emerald-500/30",
  },
  {
    id: "settlement",
    step: "۴",
    title: "تسویه جدا از پرداخت",
    shortDesc: "موفقیت پرداخت به‌معنای تکمیل تسویه نیست؛ سهم خالص متخصص پس از واجد شرایط شدن ثبت می‌شود.",
    fullDetails:
      "پس از تایید پایان کار، مبلغ خالص متخصص — پس از کسر کارمزد کاریکسو — به‌عنوان تسویه‌شده ثبت می‌شود. واریز به شبا طبق بررسی مالی و کارت تاییدشده انجام می‌گیرد. طرفین می‌توانند امتیاز و نظر ثبت کنند. این اعداد حسابداری معامله است، نه موجودی بانکی داخل کاریکسو.",
    guarantee: "پرداخت موفق جدا از تکمیل تسویه ثبت می‌شود",
    icon: Wallet,
    color: "text-amber-400 bg-amber-500/10 border-amber-500/30",
  },
];

export function EscrowInteractivePipeline() {
  const [activeStageId, setActiveStageId] = useState<string>("lock");

  const activeStage = ESCROW_STAGES.find((s) => s.id === activeStageId) || ESCROW_STAGES[0];

  return (
    <section className="py-24 px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto font-sans relative">
      <div className="relative bg-gradient-to-b from-zinc-900/80 via-zinc-950/90 to-zinc-950 border border-blue-500/30 rounded-3xl p-6 sm:p-12 backdrop-blur-2xl shadow-2xl overflow-hidden">
        {/* Glow ambient background */}
        <div className="absolute top-0 right-1/4 w-96 h-96 bg-blue-600/10 rounded-full blur-3xl pointer-events-none" />

        {/* Section Header */}
        <div className="text-center sm:text-right mb-12">
          <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-xs font-bold text-emerald-400 mb-3">
            <ShieldCheck size={15} />
            <span>شفافیت مالی معامله</span>
          </div>
          <h2 className="text-2xl sm:text-4xl font-black text-white tracking-tight leading-tight">
            پرداخت، قرارداد و تسویه در کاریکسو چگونه کار می‌کند؟
          </h2>
          <p className="text-xs sm:text-sm text-zinc-400 mt-2 max-w-2xl leading-relaxed">
            روی هر یک از ۴ مرحله زیر کلیک کنید تا چرخه ثبت پرداخت، پیگیری معامله و تسویه را به‌صورت شفاف ببینید:
          </p>
        </div>

        {/* 4 Interactive Stage Steps */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 mb-8">
          {ESCROW_STAGES.map((stg) => {
            const isSelected = activeStageId === stg.id;
            const Icon = stg.icon;
            return (
              <button
                key={stg.id}
                type="button"
                onClick={() => setActiveStageId(stg.id)}
                className={`p-5 rounded-2xl border text-right transition-all duration-300 flex flex-col justify-between cursor-pointer card-lift ${
                  isSelected
                    ? "bg-zinc-900/90 border-blue-500 shadow-xl shadow-blue-500/20 ring-2 ring-blue-500/30"
                    : "bg-zinc-950/60 border-zinc-800/80 hover:border-zinc-700 hover:bg-zinc-900/40"
                }`}
              >
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <div className={`w-10 h-10 rounded-xl flex items-center justify-center border ${stg.color}`}>
                      <Icon size={18} />
                    </div>
                    <span className={`text-base font-black ${isSelected ? "text-blue-400" : "text-zinc-500"}`}>
                      مرحله {stg.step}
                    </span>
                  </div>

                  <h3 className="font-bold text-sm text-white mb-2 leading-snug">{stg.title}</h3>
                  <p className="text-xs text-zinc-400 leading-relaxed line-clamp-2">{stg.shortDesc}</p>
                </div>

                <div className="mt-4 pt-3 border-t border-zinc-800/60 flex items-center justify-between text-[11px]">
                  <span className={isSelected ? "text-blue-400 font-bold" : "text-zinc-500"}>
                    {isSelected ? "در حال مشاهده" : "کلیک برای جزئیات"}
                  </span>
                  <ArrowLeft size={12} className={isSelected ? "text-blue-400" : "text-zinc-500"} />
                </div>
              </button>
            );
          })}
        </div>

        {/* Detailed Stage Exploration View */}
        <AnimatePresence mode="wait">
          <motion.div
            key={activeStage.id}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.25 }}
            className="bg-zinc-950/90 border border-blue-500/25 rounded-2xl p-6 sm:p-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6"
          >
            <div className="flex-1 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-bold text-blue-400">
                <activeStage.icon size={16} />
                <span>شرح تفصیلی مرحله {activeStage.step}: {activeStage.title}</span>
              </div>
              <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">{activeStage.fullDetails}</p>
              <div className="flex items-center gap-2 pt-2 text-xs font-bold text-emerald-400">
                <ShieldCheck size={16} className="shrink-0" />
                <span>نکته این مرحله: {activeStage.guarantee}</span>
              </div>
            </div>

            <div className="shrink-0 w-full sm:w-auto">
              <Link href="/client/create-request">
                <Button className="w-full sm:w-auto cta-shine bg-blue-600 hover:bg-blue-500 text-white font-bold rounded-xl px-6 py-3.5 text-xs shadow-lg shadow-blue-600/30">
                  ثبت رایگان سفارش در کاریکسو
                  <ArrowLeft size={15} className="mr-2" />
                </Button>
              </Link>
            </div>
          </motion.div>
        </AnimatePresence>
      </div>
    </section>
  );
}
export default EscrowInteractivePipeline;
