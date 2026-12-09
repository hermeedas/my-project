"use client";

// ─── KARIXO PWA INSTALL PROMPT ─────────────────────────────────────────────
// A slim, non-intrusive TOP STICKY banner inviting the user to install the
// site as a web app. It hooks the browser's native `beforeinstallprompt`
// event (Chrome / Edge / Android), which the platform used to surface but
// had gone missing.
//
// Non-blocking by design:
//   - `position: sticky; top: 0` (NOT `fixed`): the banner occupies its own
//     space in the document flow at the very top of the page, so it pushes
//     content down instead of covering it.
//   - Its rendered height is published as the `--karixo-pwa-banner-h` CSS
//     variable; globals.css offsets every `.sticky.top-0` header by that
//     value, so the banner never slides over the main navigation.
//
// Dismissal is persisted to localStorage: clicking «نصب کن» or «✕» hides the
// banner for good (until the browser storage is cleared), and a completed
// install (`appinstalled`) persists it as well.
//
// The prompt is only rendered when the browser actually offers installability
// (valid manifest + HTTPS + not already installed), so it never appears
// otherwise. iOS Safari does not fire `beforeinstallprompt`; those users use
// the native "Add to Home Screen" share-sheet flow instead.

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { X } from "lucide-react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

/** localStorage key: "1" means the banner must never show again.
 *  Exported for the regression test suite. */
export const PWA_BANNER_STORAGE_KEY = "karixo:pwa-install-banner-dismissed";

export function readPersistedDismissal(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(PWA_BANNER_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function persistDismissal(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PWA_BANNER_STORAGE_KEY, "1");
  } catch {
    // Storage may be blocked (private mode, quota) — in-session state still
    // hides the banner for the current visit.
  }
}

function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  if (window.matchMedia?.("(display-mode: standalone)").matches) return true;
  return Boolean(
    (navigator as Navigator & { standalone?: boolean }).standalone
  );
}

export function PWAInstallPrompt() {
  const bannerRef = useRef<HTMLDivElement>(null);
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [dismissed, setDismissed] = useState<boolean>(() =>
    readPersistedDismissal()
  );

  const visible = Boolean(deferredPrompt) && !dismissed;

  useEffect(() => {
    // Register the (network-only) service worker so Chrome/Edge consider the
    // app installable and will dispatch `beforeinstallprompt`. Skipped during
    // `next dev` to avoid interfering with hot reload.
    if (
      typeof window !== "undefined" &&
      "serviceWorker" in navigator &&
      process.env.NODE_ENV === "production"
    ) {
      navigator.serviceWorker
        .register("/sw.js", { scope: "/" })
        .catch(() => undefined);
    }

    if (isStandalone() || readPersistedDismissal()) return;

    const onBeforeInstall = (e: Event) => {
      // Prevent the mini-infobar so we can show our own styled banner.
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const onInstalled = () => {
      // Installed through ANY path (our banner or the browser UI): persist
      // so the prompt never comes back after a real install.
      persistDismissal();
      setDeferredPrompt(null);
      setDismissed(true);
    };

    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);

    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  // Publish the banner's rendered height as a CSS variable on <html>, so all
  // `.sticky.top-0` headers (globals.css rule) offset below it and are never
  // covered. Reset to 0px when the banner is hidden / unmounts.
  useEffect(() => {
    if (!visible) return;

    const banner = bannerRef.current;
    if (!banner) return;

    const updateOffset = () => {
      const height = banner.getBoundingClientRect().height;
      document.documentElement.style.setProperty(
        "--karixo-pwa-banner-h",
        `${Math.round(height)}px`
      );
    };

    updateOffset();

    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(updateOffset);
      observer.observe(banner);
      return () => {
        observer.disconnect();
        document.documentElement.style.setProperty(
          "--karixo-pwa-banner-h",
          "0px"
        );
      };
    }

    return () => {
      document.documentElement.style.setProperty("--karixo-pwa-banner-h", "0px");
    };
  }, [visible]);

  if (!visible) return null;

  const handleInstall = async () => {
    if (!deferredPrompt) return;

    // Persist BEFORE prompting: clicking «نصب کن» is an explicit decision, so
    // the banner must never nag again — regardless of how the native dialog
    // is answered.
    persistDismissal();
    setDeferredPrompt(null);
    setDismissed(true);

    try {
      await deferredPrompt.prompt();
      await deferredPrompt.userChoice;
    } catch {
      // prompt() may reject when the user gesture context is invalid; the
      // dismissal has already been persisted.
    }
  };

  const handleDismiss = () => {
    persistDismissal();
    setDeferredPrompt(null);
    setDismissed(true);
  };

  return (
    <div
      ref={bannerRef}
      role="region"
      aria-label="نصب وب‌اپلیکیشن کاریکسو"
      className="sticky top-0 z-50 bg-zinc-950/95 border-b border-blue-500/25 backdrop-blur-xl animate-fade-in"
    >
      <div className="max-w-7xl mx-auto flex items-center gap-2.5 px-3 sm:px-4 py-2">
        {/* App logo — padded, object-contain, centered in its frame, so it
            never appears cropped or zoomed on mobile. */}
        <div className="w-8 h-8 shrink-0 rounded-lg bg-blue-600/15 border border-blue-500/25 flex items-center justify-center p-1">
          <Image
            src="/brand/logo/karixo-logo.png"
            alt="لوگوی کاریکسو"
            width={24}
            height={24}
            priority
            className="w-full h-full object-contain"
          />
        </div>

        <div className="flex-1 min-w-0">
          <p className="text-xs font-bold text-white leading-tight">
            نصب وب‌اپ کاریکسو
          </p>
          <p className="text-[10px] text-zinc-400 leading-tight truncate">
            دسترسی سریع‌تر و تجربهٔ بهتر در موبایل، بدون نیاز به مرورگر
          </p>
        </div>

        <button
          type="button"
          onClick={handleInstall}
          className="shrink-0 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-bold px-3 py-1.5 transition-colors"
        >
          نصب کن
        </button>

        <button
          type="button"
          onClick={handleDismiss}
          aria-label="بستن پیام نصب"
          className="shrink-0 -mr-1 p-1.5 rounded-lg text-zinc-500 hover:text-white hover:bg-zinc-800 transition-colors"
        >
          <X size={15} />
        </button>
      </div>
    </div>
  );
}

export default PWAInstallPrompt;
