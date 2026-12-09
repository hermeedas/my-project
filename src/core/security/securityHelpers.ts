import { timingSafeEqual } from "crypto";

export { sanitizeRedirectUrl } from "./redirect-url";

/**
 * Timing-safe string comparison to protect against timing attacks on tokens / hashes.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Sanitizes generic user text input by removing dangerous control characters and trimming.
 */
export function sanitizeInput(input: string, maxLength: number = 2000): string {
  if (!input || typeof input !== "string") return "";
  // Strip null bytes and control chars (except standard whitespace / newlines)
  const cleaned = input.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "").trim();
  return cleaned.slice(0, maxLength);
}
