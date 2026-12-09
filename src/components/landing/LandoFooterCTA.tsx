"use client";

import React from "react";
import Link from "next/link";
import { ArrowLeft, UserPlus, FilePlus } from "lucide-react";
import { Button } from "@/components/ui/Button";

export function LandoFooterCTA() {
  return (
    <section className="relative py-28 px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto overflow-hidden">
      {/* Huge Background Typography Backdrop (Lando Norris Signature Style) */}
      <div className="absolute inset-0 flex items-center justify-center pointer-events-none select-none overflow-hidden opacity-[0.04]">
        <span className="text-[22vw] font-black tracking-tighter text-white font-mono uppercase whitespace-nowrap">
          KARIXO
        </span>
      </div>

      <div className="relative z-10 bg-gradient-to-b from-zinc-900/90 to-zinc-950/90 border border-blue-500/30 rounded-3xl p-8 sm:p-16 text-center backdrop-blur-2xl shadow-2xl overflow-hidden">
        {/* Neon Glow accents */}
        <div className="absolute -top-24 -right-24 w-72 h-72 bg-blue-600/20 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute -bottom-24 -left-24 w-72 h-72 bg-cyan-500/15 rounded-full blur-3xl pointer-events-none" />

        <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-blue-500/10 border border-blue-500/25 text-xs font-bold text-blue-400 mb-6">
          <span>پیوستن به خانواده بزرگ کاریکسو</span>
        </div>

        <h2 className="text-3xl sm:text-5xl lg:text-6xl font-black text-white tracking-tight mb-6 max-w-3xl mx-auto leading-tight">
          آماده‌اید پروژه‌تان را به{" "}
          <span className="bg-gradient-to-r from-blue-400 via-cyan-300 to-white bg-clip-text text-transparent">
            حرفه‌ای‌ترین‌ها
          </span>{" "}
          بسپارید؟
        </h2>

        <p className="text-zinc-400 text-sm sm:text-base max-w-xl mx-auto mb-10 leading-relaxed">
          فرقی نمی‌کند کارفرما هستید و به دنبال بهترین متخصص می‌گردید، یا متخصصی که
          می‌خواهد درآمد پایدار داشته باشد؛ جای شما در کاریکسو است.
        </p>

        <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
          <Link href="/client/create-request" className="w-full sm:w-auto">
            <Button
              size="lg"
              className="w-full sm:w-auto cta-shine rounded-2xl bg-blue-600 hover:bg-blue-500 text-white font-bold px-8 py-4 shadow-xl shadow-blue-600/30 text-base"
            >
              <FilePlus size={18} className="ml-2" />
              ثبت رایگان سفارش پروژه
              <ArrowLeft size={18} className="mr-2" />
            </Button>
          </Link>

          <Link href="/register?role=specialist" className="w-full sm:w-auto">
            <Button
              size="lg"
              variant="outline"
              className="w-full sm:w-auto rounded-2xl border-zinc-700 hover:bg-zinc-800/80 text-zinc-200 font-bold px-8 py-4 text-base backdrop-blur-sm"
            >
              <UserPlus size={18} className="ml-2" />
              عضویت به‌عنوان متخصص
            </Button>
          </Link>
        </div>
      </div>
    </section>
  );
}
export default LandoFooterCTA;
