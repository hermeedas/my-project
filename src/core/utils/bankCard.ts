// ─── KARIXO BANK CARD / IBAN VALIDATION (shared client+server) ─────────────
// Pure, dependency-free utilities used by:
//   - the specialist bank-card form (client-side validation)
//   - the bank verification service (server-side re-validation)
//
// No Node-only imports so this module is safe for both React components
// and route handlers.

const FA_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
const AR_DIGITS = "٠١٢٣٤٥٦٧٨٩";

/** Converts Persian/Arabic digits to Latin and strips separators. */
export function normalizeDigits(input: string): string {
  let out = "";
  for (const ch of input) {
    const fa = FA_DIGITS.indexOf(ch);
    if (fa >= 0) {
      out += String(fa);
      continue;
    }
    const ar = AR_DIGITS.indexOf(ch);
    if (ar >= 0) {
      out += String(ar);
      continue;
    }
    out += ch;
  }
  return out;
}

/** Luhn checksum over a 16-digit card number (accepts formatted input). */
export function luhnValid(cardNumber: string): boolean {
  const digits = normalizeDigits(cardNumber).replace(/\D/g, "");
  if (!/^\d{16}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < 16; i++) {
    let d = parseInt(digits[15 - i], 10);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

/**
 * Iranian IBAN (IR + 2 check digits + 22 digits). Validates length, the
 * national checksum algorithm (ISO 13616: mod 97 of the rearranged,
 * letter-expanded number must equal 1).
 */
export function irIbanValid(iban: string): boolean {
  const cleaned = normalizeDigits(iban).replace(/\s+/g, "").toUpperCase();
  if (!/^IR\d{24}$/.test(cleaned)) return false;

  const rearranged = cleaned.slice(4) + cleaned.slice(0, 4);
  let numeric = "";
  for (const ch of rearranged) {
    const code = ch.charCodeAt(0);
    if (code >= 48 && code <= 57) {
      numeric += ch;
    } else if (code >= 65 && code <= 90) {
      numeric += String(code - 55);
    } else {
      return false;
    }
  }

  let remainder = 0;
  for (let i = 0; i < numeric.length; i++) {
    remainder = (remainder * 10 + (numeric.charCodeAt(i) - 48)) % 97;
  }
  return remainder === 1;
}

/** Masked display form: `**** **** **** 1234`. */
export function maskPan(raw: string): string {
  const digits = normalizeDigits(raw).replace(/\D/g, "");
  return `**** **** **** ${digits.slice(-4)}`;
}

/** SHA-256 hex digest — used to fingerprint a PAN without storing it. */
export async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
