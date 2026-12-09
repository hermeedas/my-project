import { ImageResponse } from "next/og";
import { OG_FONT_FAMILY, loadOgFonts } from "@/core/og/fonts";
import { OG_SIZE } from "@/core/og/brandShareImage";

export const runtime = "nodejs";
export const alt = "بازار خدمات کاریکسو — درخواست‌ها و متخصصین";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function ExploreOpenGraphImage() {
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
          backgroundColor: "rgba(16, 185, 129, 0.15)",
          border: "1px solid rgba(16, 185, 129, 0.4)",
          color: "#6ee7b7",
          fontSize: 24,
          fontWeight: 700,
          marginBottom: 24,
          display: "flex",
        }}
      >
        بازار زنده
      </div>
      <div
        style={{
          fontSize: 80,
          fontWeight: 900,
          letterSpacing: -1,
          marginBottom: 24,
          color: "#ffffff",
        }}
      >
        بازار خدمات کاریکسو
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
        درخواست‌های فعال و پروفایل‌های احراز هویت‌شده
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
        <span>درخواست‌های فعال</span>
        <span style={{ width: 8, height: 8, borderRadius: 999, backgroundColor: "#38bdf8" }} />
        <span>متخصص احراز هویت شده</span>
        <span style={{ width: 8, height: 8, borderRadius: 999, backgroundColor: "#38bdf8" }} />
        <span>فهرست قابل جستجو</span>
      </div>
    </div>,
    { ...OG_SIZE, fonts }
  );
}
