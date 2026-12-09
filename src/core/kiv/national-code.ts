const DIGIT_TRANSLATION: Record<string, string> = {
  "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4",
  "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9",
  "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4",
  "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
};

export type NationalCodeConsistency =
  | "match"
  | "mismatch"
  | "ambiguous"
  | "not_found"
  | "claimed_code_invalid";

/** Normalize Persian/Arabic numerals while preserving leading zeroes. */
export function normalizeIranianNationalCode(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const translated = String(value).replace(/[۰-۹٠-٩]/g, (digit) => DIGIT_TRANSLATION[digit] ?? digit);
  const digits = translated.replace(/[^0-9]/g, "");
  return digits.length === 10 ? digits : null;
}

/** Check-digit validation only; this is not proof of identity or document authenticity. */
export function hasValidIranianNationalCodeChecksum(value: unknown): boolean {
  const code = normalizeIranianNationalCode(value);
  if (!code || /^([0-9])\1{9}$/.test(code)) return false;

  const digits = [...code].map(Number);
  const weightedSum = digits.slice(0, 9).reduce((sum, digit, index) => sum + digit * (10 - index), 0);
  const remainder = weightedSum % 11;
  const expectedCheckDigit = remainder < 2 ? remainder : 11 - remainder;
  return expectedCheckDigit === digits[9];
}

/**
 * Compare OCR-extracted candidates inside the trusted processing boundary.
 * Callers should persist only this categorical result, never the candidate
 * digits or complete OCR transcript. A mismatch is a review signal, not a
 * rejection, and a missing/invalid candidate is not treated as a mismatch.
 */
export function compareNationalCodeCandidates(input: {
  claimedCode: unknown;
  extractedCandidates: readonly unknown[];
}): NationalCodeConsistency {
  const claimed = normalizeIranianNationalCode(input.claimedCode);
  if (!claimed || !hasValidIranianNationalCodeChecksum(claimed)) return "claimed_code_invalid";

  const validCandidates = new Set(
    input.extractedCandidates
      .map(normalizeIranianNationalCode)
      .filter((candidate): candidate is string => candidate !== null)
      .filter(hasValidIranianNationalCodeChecksum)
  );

  if (validCandidates.size === 0) return "not_found";
  if (validCandidates.size > 1) return "ambiguous";
  return validCandidates.has(claimed) ? "match" : "mismatch";
}
