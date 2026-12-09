import { ImageResponse } from "next/og";
import { OG_FONT_FAMILY, loadOgFonts } from "@/core/og/fonts";
import { OG_SIZE } from "@/core/og/brandShareImage";
import { db } from "@/db";
import { fetchCatalogTree } from "@/db/catalog";

export const runtime = "nodejs";
export const alt = "دایرکتوری خدمات کاریکسو";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function ServicesOpenGraphImage() {
  // Live catalog stats when the DB is reachable; generic tagline otherwise
  // (this image is prerendered at build time, which may run without a DB).
  let tagline = "بازار آنلاین خدمات در ایران";
  try {
    const tree = await fetchCatalogTree(db, { activeOnly: true });
    const categories = tree.categories.length;
    const specialties = tree.categories.reduce(
      (sum, cat) => sum + cat.subcategories.reduce((s, sub) => s + sub.specialties.length, 0),
      0
    );
    tagline = `${categories.toLocaleString("fa-IR")} دسته‌بندی • ${specialties.toLocaleString("fa-IR")} خدمت در فهرست کاریکسو`;
  } catch {
    // no DB at build — generic tagline
  }
  const fonts = await loadOgFonts();
  return new ImageResponse(
    <div
      style={{
        height: "100%",
        width: "100%",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: "#050507",
        backgroundImage:
          "radial-gradient(circle at 50% 30%, rgba(37, 99, 235, 0.4), transparent 70%), radial-gradient(circle at 80% 80%, rgba(14, 165, 233, 0.25), transparent 50%)",
        color: "#ffffff",
        fontFamily: OG_FONT_FAMILY,
        direction: "rtl",
        padding: 60,
        textAlign: "center",
      }}
    >
      <div
        style={{
          padding: "10px 24px",
          borderRadius: 9999,
          backgroundColor: "rgba(37, 99, 235, 0.2)",
          border: "1px solid rgba(37, 99, 235, 0.4)",
          color: "#60a5fa",
          fontSize: 24,
          fontWeight: 700,
          marginBottom: 24,
          display: "flex",
        }}
      >
        دایرکتوری خدمات
      </div>
      <div
        style={{
          fontSize: 76,
          fontWeight: 900,
          letterSpacing: -1,
          marginBottom: 24,
          color: "#ffffff",
        }}
      >
        همه خدمات کاریکسو
      </div>
      <div
        style={{
          fontSize: 30,
          color: "#a1a1aa",
          maxWidth: 950,
          lineHeight: 1.5,
          marginBottom: 36,
        }}
      >
        {tagline}
      </div>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 24,
          fontSize: 22,
          color: "#38bdf8",
          fontWeight: 700,
        }}
      >
        <span>وضعیت مالی قابل پیگیری</span>
        <span style={{ width: 8, height: 8, borderRadius: 999, backgroundColor: "#38bdf8" }} />
        <span>متخصص احراز هویت شده</span>
        <span style={{ width: 8, height: 8, borderRadius: 999, backgroundColor: "#38bdf8" }} />
        <span>کاریکسو</span>
      </div>
    </div>,
    { ...OG_SIZE, fonts }
  );
}
