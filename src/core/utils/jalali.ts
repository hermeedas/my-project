// ─── KARIXO JALALI DATE UTILITIES ─────────────────────────────────────────
// Persian (Jalali) calendar formatting for all user-facing dates.

import { format as formatJalali } from "date-fns-jalali";
import { toPersianNumber } from "./validation";

function toDate(value: Date | string | number): Date | null {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** ۱۴۰۴/۰۲/۱۰ */
export function formatJalaliDate(value: Date | string | number): string {
  const date = toDate(value);
  if (!date) return "-";
  return toPersianNumber(formatJalali(date, "yyyy/MM/dd"));
}

/** ۱۴۰۴/۰۲/۱۰ - ۱۴:۳۲ */
export function formatJalaliDateTime(value: Date | string | number): string {
  const date = toDate(value);
  if (!date) return "-";
  return toPersianNumber(formatJalali(date, "yyyy/MM/dd - HH:mm"));
}

/** ۱۰ اردیبهشت ۱۴۰۴ */
export function formatJalaliLong(value: Date | string | number): string {
  const date = toDate(value);
  if (!date) return "-";
  return toPersianNumber(formatJalali(date, "d MMMM yyyy"));
}

/** ۱۴:۳۲ */
export function formatJalaliTime(value: Date | string | number): string {
  const date = toDate(value);
  if (!date) return "-";
  return toPersianNumber(formatJalali(date, "HH:mm"));
}

/** «۵ دقیقه پیش» با fallback به تاریخ شمسی */
export function formatRelativeTime(value: Date | string | number): string {
  const date = toDate(value);
  if (!date) return "-";

  const diff = Date.now() - date.getTime();
  if (diff < 0) return formatJalaliDateTime(date);

  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return "همین الان";
  if (minutes < 60) return `${toPersianNumber(minutes)} دقیقه پیش`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${toPersianNumber(hours)} ساعت پیش`;

  const days = Math.floor(hours / 24);
  if (days < 7) return `${toPersianNumber(days)} روز پیش`;

  return formatJalaliDate(date);
}

/** برای نمایش مبالغ در کل پلتفرم */
export function formatToman(amount: number | string | null | undefined): string {
  const value = Number(amount ?? 0);
  if (!Number.isFinite(value)) return "۰ تومان";
  return `${value.toLocaleString("fa-IR")} تومان`;
}
