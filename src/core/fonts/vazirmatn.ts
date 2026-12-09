import localFont from "next/font/local";

// KARIXO brand typeface — Vazirmatn, served as local woff2 subsets.
// The two subsets are intentionally declared as separate families (Arabic/Persian
// + Latin) so the browser picks the right glyphs per character via the
// font-family stack: the Arabic family has no Latin glyphs and vice versa.
// Font files are build-time assets (copied into .next/static/media by the
// next/font loader). The OG/image pipeline keeps its own local woff files —
// this path is for the client only.
export const vazirmatnArabic = localFont({
  src: [
    {
      path: "../../../public/fonts/vazirmatn-arabic-400-normal.woff2",
      weight: "400",
      style: "normal",
    },
    {
      path: "../../../public/fonts/vazirmatn-arabic-500-normal.woff2",
      weight: "500",
      style: "normal",
    },
    {
      path: "../../../public/fonts/vazirmatn-arabic-700-normal.woff2",
      weight: "700",
      style: "normal",
    },
    {
      path: "../../../public/fonts/vazirmatn-arabic-900-normal.woff2",
      weight: "900",
      style: "normal",
    },
  ],
  display: "swap",
  variable: "--font-arabic",
  preload: true,
  // Two-family stack (Arabic + Latin) — no per-family fallback: the siblings
  // in the stack carry the glyphs a family doesn't cover, and a metric
  // fallback here would hijack Latin text via Arial.
  adjustFontFallback: false,
  fallback: [],
});

export const vazirmatnLatin = localFont({
  src: [
    {
      path: "../../../public/fonts/vazirmatn-latin-400-normal.woff2",
      weight: "400",
      style: "normal",
    },
    {
      path: "../../../public/fonts/vazirmatn-latin-500-normal.woff2",
      weight: "500",
      style: "normal",
    },
    {
      path: "../../../public/fonts/vazirmatn-latin-700-normal.woff2",
      weight: "700",
      style: "normal",
    },
    {
      path: "../../../public/fonts/vazirmatn-latin-900-normal.woff2",
      weight: "900",
      style: "normal",
    },
  ],
  display: "swap",
  variable: "--font-latin",
  preload: true,
  adjustFontFallback: false,
  fallback: [],
});
