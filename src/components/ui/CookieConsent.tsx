"use client";

import { useState, useEffect } from "react";
import { Cookie, X, ShieldCheck } from "lucide-react";
import Link from "next/link";

// ─── KARIXO COOKIE CONSENT ─────────────────────────────────────────────────
// Lightweight cookie consent for essential + analytics cookies.
//
// Karixo uses:
//   1. Essential cookies (session) — required for login, cannot be disabled
//   2. Cloudflare Web Analytics — anonymous, no personal data tracked
//
// This banner informs users and stores consent in localStorage.
// No third-party tracking or marketing cookies are used.

const CONSENT_KEY = "karixo_cookie_consent";

type ConsentState = "accepted" | "essential_only" | null;

export function CookieConsent() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const stored = localStorage.getItem(CONSENT_KEY) as ConsentState;
    if (!stored) {
      // Show after a short delay to avoid layout shift
      const timer = setTimeout(() => setVisible(true), 1500);
      return () => clearTimeout(timer);
    }
  }, []);

  const handleAccept = () => {
    localStorage.setItem(CONSENT_KEY, "accepted");
    setVisible(false);
  };

  const handleEssentialOnly = () => {
    localStorage.setItem(CONSENT_KEY, "essential_only");
    setVisible(false);
  };

  if (!visible) return null;

  return (
    <div className="fixed bottom-4 left-4 right-4 sm:left-auto sm:right-4 sm:max-w-md z-40">
      <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-5 shadow-2xl">
        <div className="flex items-start gap-3 mb-3">
          <div className="w-9 h-9 rounded-xl bg-blue-500/10 border border-blue-500/20 flex items-center justify-center shrink-0">
            <Cookie size={18} className="text-blue-400" />
          </div>
          <div className="flex-1 min-w-0">
            <h4 className="font-bold text-sm text-white mb-1">تنظیمات کوکی</h4>
            <p className="text-[11px] text-zinc-400 leading-relaxed">
              کاریکسو از کوکی ضروری (نشست) و تحلیل ناشناس (Cloudflare) استفاده می‌کند.
              اطلاعات شخصی شما ردیابی نمی‌شود.
            </p>
          </div>
          <button
            onClick={handleEssentialOnly}
            className="text-zinc-600 hover:text-zinc-400 transition-colors shrink-0"
            aria-label="بستن"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex items-center gap-2 mb-3">
          <ShieldCheck size={14} className="text-emerald-400" />
          <Link
            href="/privacy"
            className="text-[11px] text-blue-400 hover:underline"
          >
            مشاهده سیاست حریم خصوصی
          </Link>
        </div>

        <div className="flex gap-2">
          <button
            onClick={handleEssentialOnly}
            className="flex-1 py-2 px-3 rounded-xl border border-zinc-800 bg-zinc-950/60 text-xs text-zinc-400 hover:text-white hover:border-zinc-700 transition-all"
          >
            فقط ضروری
          </button>
          <button
            onClick={handleAccept}
            className="flex-1 py-2 px-3 rounded-xl bg-blue-700 hover:bg-blue-600 text-xs text-white font-bold transition-colors"
          >
            پذیرش همه
          </button>
        </div>
      </div>
    </div>
  );
}
