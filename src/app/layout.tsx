import { vazirmatnArabic, vazirmatnLatin } from "@/core/fonts/vazirmatn";
import { siteOrigin as baseUrl, serializeJsonLd } from "@/services/seo/site";
import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import type { ReactNode } from "react";
import { PremiumCursor } from "@/components/ui/PremiumCursor";
import { ToastContainer } from "@/components/ui/Toast";
import { CommandPalette } from "@/components/command/CommandPalette";
import { BottomNav } from "@/components/layout/BottomNav";
import { KarixoAssistantWidget } from "@/components/agent/KarixoAssistantWidget";
import { PWAInstallPrompt } from "@/components/pwa/PWAInstallPrompt";
import { CookieConsent } from "@/components/ui/CookieConsent";
import { Providers } from "./providers";
import "./globals.css";

// A per-response CSP nonce is read from the incoming request and applied to
// framework and JSON-LD scripts. Next.js nonce CSP requires dynamic rendering;
// do not cache HTML containing a nonce across requests or ISR revalidations.
export const dynamic = "force-dynamic";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#09090b",
  colorScheme: "dark",
};

export const metadata: Metadata = {
  metadataBase: new URL(baseUrl),
  title: {
    default: "کاریکسو | بازار آنلاین خدمات در ایران",
    template: "%s | کاریکسو",
  },
  description:
    "کاریکسو بازار آنلاین خدمات است؛ دسته‌های خدمات را مرور کنید و برای کار مورد نیاز خود درخواست ثبت کنید.",
  applicationName: "کاریکسو",
  referrer: "origin-when-cross-origin",
  authors: [{ name: "Karixo", url: baseUrl }],
  creator: "Karixo",
  publisher: "Karixo",
  formatDetection: {
    email: false,
    address: false,
    telephone: false,
  },
  icons: {
    icon: [
      { url: "/brand/logo/favicon-32x32.png", type: "image/png", sizes: "32x32" },
      { url: "/brand/logo/favicon-16x16.png", type: "image/png", sizes: "16x16" },
    ],
    apple: [
      { url: "/brand/logo/apple-touch-icon-180x180.png", type: "image/png", sizes: "180x180" },
    ],
    shortcut: ["/brand/logo/favicon-32x32.png"],
  },
  openGraph: {
    title: "کاریکسو | بازار آنلاین خدمات در ایران",
    description:
      "پلتفرم حرفه‌ای ارتباط مشتریان و متخصصین. خدمات مورد نیاز خود را با قرارداد شفاف و پرداخت قابل پیگیری دریافت کنید.",
    type: "website",
    locale: "fa_IR",
    siteName: "کاریکسو",
    images: [
      {
        url: "/brand/logo/icon-512x512.png",
        width: 512,
        height: 512,
        alt: "لوگوی کاریکسو - بازار آنلاین خدمات",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "کاریکسو | بازار آنلاین خدمات",
    description: "خدمات مورد نیاز خود را با اطمینان به متخصصین احراز شده کاریکسو بسپارید.",
    images: ["/brand/logo/icon-512x512.png"],
    site: "@karixo_ir",
    creator: "@karixo_ir",
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
  manifest: "/manifest.webmanifest",
  category: "business",
  // Google Search Console ownership verification. Set
  // NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION to the token from
  // Search Console → Settings → Ownership verification → HTML tag.
  ...(process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION
    ? { verification: { google: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION } }
    : {}),
};

// Brand knowledge topics — the top-level service domains KARIXO covers.
// Intentionally a STATIC brand list (not imported from the runnable catalog):
// the root layout is prerendered at build time and must never touch the DB,
// and an Organization's "knowsAbout" describes the entity, not today's live
// category table. Override via NEXT_PUBLIC_BRAND_KNOWS_ABOUT (comma-separated).
const BRAND_KNOWS_ABOUT_DEFAULT = [
  "تاسیسات",
  "تعمیرات و بازسازی ساختمان",
  "برق و لوازم خانگی",
  "نظافت و خدمات منزل",
  "حمل و نقل و باربری",
  "خودرو و موتورسیکلت",
  "دیجیتال و فناوری اطلاعات",
  "زیبایی و آرایش",
  "آموزش و تدریس",
  "سلامت و مراقبت",
  "خدمات تخصصی و مشاوره",
  "مجالس و تشریفات",
  "عکاسی و فیلمبرداری",
  "نجاری و دکوراسیون",
  "باغبانی و فضای سبز",
  "امنیت و حفاظت",
  "طراحی و هنرهای تجسمی",
  "ورزش و تناسب اندام",
  "حیوانات خانگی",
  "خیاطی و پوشاک",
  "صنعتی و کشاورزی",
  "املاک",
  "گردشگری و سفر",
  "غذا و نوشیدنی",
  "سرگرمی و هنر",
];
const brandKnowsAbout = (process.env.NEXT_PUBLIC_BRAND_KNOWS_ABOUT ?? "")
  .split(",")
  .map((v) => v.trim())
  .filter(Boolean);
const knowsAbout = brandKnowsAbout.length > 0 ? brandKnowsAbout : BRAND_KNOWS_ABOUT_DEFAULT;

// Optional real social/profile links. Populated ONLY from env so we never
// fabricate sameAs URLs (comma-separated list in NEXT_PUBLIC_BRAND_SAMEAS).
const brandSameAs = (process.env.NEXT_PUBLIC_BRAND_SAMEAS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter((s) => { try { const u = new URL(s); return u.protocol === "https:" && !u.username && !u.password; } catch { return false; } });

// Organization + WebSite JSON-LD — real, verifiable, no fake data. Enriched for
// entity/brand SEO so «کاریکسو / KARIXO» is understood as a named entity.
const organizationJsonLd = {
  "@context": "https://schema.org",
  "@type": "Organization",
  "@id": `${baseUrl}/#organization`,
  name: "کاریکسو",
  alternateName: ["Karixo", "کاریکسو", "karixo.ir"],
  slogan: "بازار آنلاین خدمات در ایران",
  url: baseUrl,
  logo: `${baseUrl}/brand/logo/icon-512x512.png`,
  image: `${baseUrl}/brand/logo/icon-512x512.png`,
  description: "بازار آنلاین فارسی برای ارتباط متقاضیان خدمات و متخصصان در ایران",
  areaServed: { "@type": "Country", name: "Iran" },
  knowsAbout,
  knowsLanguage: ["fa", "fa-IR"],
  ...(brandSameAs.length > 0 ? { sameAs: brandSameAs } : {}),
  contactPoint: {
    "@type": "ContactPoint",
    contactType: "customer support",
    email: "support@karixo.ir",
    availableLanguage: ["fa"],
    areaServed: "IR",
  },
};

const websiteJsonLd = {
  "@context": "https://schema.org",
  "@type": "WebSite",
  "@id": `${baseUrl}/#website`,
  name: "کاریکسو",
  alternateName: ["Karixo", "karixo.ir"],
  url: baseUrl,
  description: "بازار آنلاین خدمات در ایران — تاسیسات، نظافت، ساختمان، دیجیتال، خودرو",
  inLanguage: "fa-IR",
  publisher: { "@id": `${baseUrl}/#organization` },
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="fa" dir="rtl" className={`dark ${vazirmatnArabic.variable} ${vazirmatnLatin.variable}`}>
      <head>
        <script
          nonce={nonce}
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(organizationJsonLd) }}
        />
        <script
          nonce={nonce}
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(websiteJsonLd) }}
        />
      </head>
      <body className="min-h-screen bg-bg text-text antialiased font-sans">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:right-3 focus:z-[200] focus:rounded-xl focus:bg-accent focus:px-4 focus:py-2 focus:text-sm focus:font-bold focus:text-white"
        >
          پرش به محتوای اصلی
        </a>
        {/* In-flow at the very top so `position: sticky` works and the banner
            pushes content down instead of covering it. */}
        <PWAInstallPrompt />
        <Providers>
          {children}
          <BottomNav />
        </Providers>
        <KarixoAssistantWidget />
        <ToastContainer />
        <CommandPalette />
        <PremiumCursor />
        <CookieConsent />
      </body>
    </html>
  );
}
