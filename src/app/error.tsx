"use client";

import { useEffect } from "react";
import Link from "next/link";
import * as Sentry from "@sentry/nextjs";
import { RotateCcw, Home, AlertTriangle, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/Button";

export default function ErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[Karixo Error Boundary caught an exception]:", error);
    // P5: client error capture (errors only). beforeSend scrubs PII; the
    // SDK no-ops if the DSN is not configured.
    Sentry.captureException(error);
  }, [error]);

  return (
    <div className="min-h-screen bg-[#050507] text-white flex items-center justify-center p-6 relative overflow-hidden font-sans">
      <div className="absolute top-1/3 left-1/3 w-96 h-96 bg-red-600/10 rounded-full blur-3xl pointer-events-none" />

      <div className="relative z-10 text-center max-w-lg w-full bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-8 sm:p-12 shadow-2xl backdrop-blur-xl">
        <div className="w-14 h-14 mx-auto rounded-2xl bg-red-500/10 border border-red-500/20 flex items-center justify-center text-red-400 mb-6">
          <AlertTriangle size={28} />
        </div>

        <h1 className="text-xl sm:text-2xl font-black text-white mb-3">
          خطایی در پردازش اطلاعات رخ داد
        </h1>

        <p className="text-xs sm:text-sm text-zinc-400 mb-8 leading-relaxed">
          ارتباط شما با پلتفرم ایمن است. این خطا به صورت خودکار به تیم فنی گزارش شد. می‌توانید مجدداً تلاش کنید یا به صفحه اصلی بازگردید.
        </p>

        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          <Button
            size="lg"
            className="w-full sm:w-auto cta-shine bg-blue-600 hover:bg-blue-500 text-white font-bold rounded-2xl px-6 text-xs"
            onClick={() => reset()}
          >
            <RotateCcw size={15} className="ml-1.5" />
            تلاش مجدد
          </Button>

          <Link href="/">
            <Button variant="outline" size="lg" className="w-full sm:w-auto rounded-2xl border-zinc-800 text-zinc-300 text-xs">
              <Home size={15} className="ml-1.5" />
              بازگشت به خانه
            </Button>
          </Link>
        </div>
      </div>
    </div>
  );
}
