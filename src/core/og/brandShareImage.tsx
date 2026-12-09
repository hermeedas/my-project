import { ImageResponse } from "next/og";
import { OG_FONT_FAMILY, loadOgFonts } from "@/core/og/fonts";

export const OG_SIZE = { width: 1200, height: 630 };

function Dot() {
  return (
    <div
      style={{
        width: 8,
        height: 8,
        borderRadius: 999,
        backgroundColor: "#38bdf8",
      }}
    />
  );
}

function BrandShareMarkup({ compact }: { compact: boolean }) {
  return (
    <div
      style={{
        height: "100%",
        width: "100%",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: "#050507",
        backgroundImage: compact
          ? "radial-gradient(circle at 50% 30%, rgba(37, 99, 235, 0.35), transparent 70%)"
          : "radial-gradient(circle at 50% 30%, rgba(37, 99, 235, 0.35), transparent 70%), radial-gradient(circle at 80% 80%, rgba(14, 165, 233, 0.2), transparent 50%)",
        color: "#ffffff",
        fontFamily: OG_FONT_FAMILY,
        direction: "rtl",
        padding: 60,
        textAlign: "center",
      }}
    >
      {compact ? null : (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            marginBottom: 24,
            padding: "10px 24px",
            borderRadius: 9999,
            backgroundColor: "rgba(37, 99, 235, 0.2)",
            border: "1px solid rgba(37, 99, 235, 0.4)",
            color: "#60a5fa",
            fontSize: 24,
            fontWeight: 700,
          }}
        >
          پلتفرم هوشمند خدمات تخصصی ایران
        </div>
      )}

      <div
        style={{
          fontSize: compact ? 68 : 72,
          fontWeight: 900,
          ...(compact ? {} : { letterSpacing: -2 }),
          marginBottom: 20,
          color: "#ffffff",
        }}
      >
        کاریکسو - KARIXO
      </div>

      <div
        style={{
          fontSize: compact ? 28 : 30,
          color: "#a1a1aa",
          maxWidth: compact ? 850 : 900,
          lineHeight: 1.5,
          marginBottom: compact ? 0 : 40,
        }}
      >
        {compact
          ? "بازار آنلاین خدمات تخصصی در سراسر ایران با پرداخت محافظت‌شده و قرارداد شفاف"
          : "ارتباط امن کارفرمایان با متخصصین احراز هویت شده؛ پرداخت و تسویه شفاف و قابل پیگیری"}
      </div>

      {compact ? null : (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 20,
            fontSize: 20,
            color: "#38bdf8",
            fontWeight: 700,
          }}
        >
          <span>پوشش ۲۵ دسته‌بندی تخصصی</span>
          <Dot />
          <span>پرداخت محافظت‌شده</span>
          <Dot />
          <span>۳۱ استان کشور</span>
        </div>
      )}
    </div>
  );
}

export async function renderBrandShareImage(variant: "og" | "twitter") {
  const fonts = await loadOgFonts();
  return new ImageResponse(<BrandShareMarkup compact={variant === "twitter"} />, {
    ...OG_SIZE,
    fonts,
  });
}
