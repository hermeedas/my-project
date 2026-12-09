// ─── IRANIAN MOBILE NORMALIZATION ─────────────────────────────────────────
// Every auth path must agree on a single canonical form: 09XXXXXXXXX.

export function normalizeIranianMobile(phone: string | null | undefined): string | null {
  if (!phone || typeof phone !== "string") return null;
  const cleaned = phone
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - "۰".charCodeAt(0)))
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - "٠".charCodeAt(0)))
    .replace(/[\s\-()]+/g, "");
  let normalized = cleaned;
  if (normalized.startsWith("+98")) normalized = `0${normalized.slice(3)}`;
  else if (normalized.startsWith("0098")) normalized = `0${normalized.slice(4)}`;
  else if (normalized.startsWith("98") && normalized.length === 12) {
    normalized = `0${normalized.slice(2)}`;
  } else if (normalized.startsWith("9") && normalized.length === 10) {
    normalized = `0${normalized}`;
  }
  if (!/^09\d{9}$/.test(normalized)) return null;
  return normalized;
}

export function maskMobile(phone: string): string {
  const n = normalizeIranianMobile(phone) ?? phone.replace(/\D/g, "");
  if (n.length < 7) return "***";
  return `${n.slice(0, 4)}***${n.slice(-2)}`;
}
