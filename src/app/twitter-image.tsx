import { OG_SIZE, renderBrandShareImage } from "@/core/og/brandShareImage";

export const runtime = "nodejs";
export const alt = "کاریکسو | بازار آنلاین و امن خدمات در ایران";
export const size = OG_SIZE;
export const contentType = "image/png";

export default function TwitterImage() {
  return renderBrandShareImage("twitter");
}
