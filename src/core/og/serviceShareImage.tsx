import { ImageResponse } from "next/og";
import { OG_FONT_FAMILY, loadOgFonts } from "@/core/og/fonts";
import { OG_SIZE } from "@/core/og/brandShareImage";

type ServiceShareProps = {
  serviceName: string;
  categoryName?: string;
  cityName?: string;
  provinceName?: string;
  supplyCount?: number;
  compact?: boolean;
};

function ServiceShareMarkup({
  serviceName,
  categoryName,
  cityName,
  provinceName,
  supplyCount,
  compact,
}: ServiceShareProps) {
  const locationPart =
    cityName && provinceName
      ? `${cityName}، ${provinceName}`
      : provinceName ?? cityName ?? "سراسر ایران";
  const supplyPart = supplyCount && supplyCount > 0 ? `${supplyCount.toLocaleString("fa-IR")} متخصص تأیید‌شده` : "متخصصان تأیید‌شده";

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
        backgroundImage:
          "radial-gradient(circle at 50% 30%, rgba(37, 99, 235, 0.4), transparent 70%), radial-gradient(circle at 80% 80%, rgba(14, 165, 233, 0.25), transparent 50%)",
        color: "#ffffff",
        fontFamily: OG_FONT_FAMILY,
        direction: "rtl",
        padding: 60,
        textAlign: "center",
      }}
    >
      {categoryName ? (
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
          {categoryName}
        </div>
      ) : null}

      <div
        style={{
          fontSize: compact ? 64 : 80,
          fontWeight: 900,
          letterSpacing: -1,
          marginBottom: 24,
          color: "#ffffff",
        }}
      >
        {serviceName}
      </div>

      <div
        style={{
          fontSize: 30,
          color: "#a1a1aa",
          maxWidth: 950,
          lineHeight: 1.5,
          marginBottom: 40,
        }}
      >
        {`سفارش آنلاین در ${locationPart} — ${supplyPart}`}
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
        <span>پرداخت محافظت‌شده</span>
        <span style={{ width: 8, height: 8, borderRadius: 999, backgroundColor: "#38bdf8" }} />
        <span>متخصص احراز هویت شده</span>
        <span style={{ width: 8, height: 8, borderRadius: 999, backgroundColor: "#38bdf8" }} />
        <span>کاریکسو</span>
      </div>
    </div>
  );
}

export async function renderServiceShareImage(props: ServiceShareProps) {
  const fonts = await loadOgFonts();
  return new ImageResponse(
    <ServiceShareMarkup {...props} compact={props.compact ?? false} />,
    { ...OG_SIZE, fonts }
  );
}
