"use client";

import { useEffect } from "react";
import Link from "next/link";
import * as Sentry from "@sentry/nextjs";
import { RotateCcw, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/Button";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[Karixo Global Error]:", error);
    // P5: client error capture (errors only). beforeSend scrubs PII; the
    // SDK no-ops if the DSN is not configured.
    Sentry.captureException(error);
  }, [error]);

  return (
    <html lang="fa" dir="rtl">
      <body className="min-h-screen bg-[#050507] text-white flex items-center justify-center p-6 font-sans">
        <div className="text-center max-w-md w-full bg-zinc-900 border border-zinc-800 rounded-3xl p-8 shadow-2xl">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-red-500/10 border border-red-500/20 flex items-center justify-center text-red-400 mb-5">
            <AlertTriangle size={28} />
          </div>

          <h1 className="text-xl font-black text-white mb-2">
            خطای سیستمی رخ داد
          </h1>

          <p className="text-xs text-zinc-400 mb-6 leading-relaxed">
            سیستم با یک خطای غیرمنتظره مواجه شد. لطفاً صفحه را تازه‌سازی کنید.
          </p>

          <button
            onClick={() => reset()}
            className="w-full bg-blue-600 hover:bg-blue-500 text-white font-bold rounded-2xl py-3 text-xs transition-colors cursor-pointer"
          >
            تلاش مجدد
          </button>
        </div>
      </body>
    </html>
  );
}
