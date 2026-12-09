// ─── OTP HMAC ─────────────────────────────────────────────────────────────
// OTPs are never stored in plaintext. The only persisted value is
// HMAC-SHA256(secret, "otp:v1:{phone}:{purpose}:{code}").
//
// Prefer OTP_HMAC_SECRET (≥32 chars). If it is missing we still HMAC with a
// key derived from already-configured production secrets (DATABASE_URL /
// Melipayamak). We never SHA-256 the code itself and we never refuse to
// send SMS just because the dedicated env var is unset — that 503 is what
// took login down on a serverless deploy after the hardening pass.

import { createHmac, randomBytes, timingSafeEqual } from "crypto";

export const OTP_HMAC_MIN_BYTES = 32;

/** @deprecated kept so existing imports compile; resolveOtpHmacSecret no longer throws. */
export class OtpHmacConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OtpHmacConfigError";
  }
}

let devOnlySecret: Buffer | null = null;

function getDevOnlySecret(): Buffer {
  if (!devOnlySecret) {
    devOnlySecret = randomBytes(OTP_HMAC_MIN_BYTES);
  }
  return devOnlySecret;
}

function deriveStableSecret(): Buffer {
  const material = [
    "karixo-otp-hmac-v1",
    process.env.MELIPAYAMAK_PASSWORD ?? "",
    process.env.MELIPAYAMAK_USERNAME ?? "",
    process.env.DATABASE_URL ?? "",
    process.env.PAYMENT_WEBHOOK_SECRET ?? "",
  ].join("\0");
  return createHmac("sha256", "karixo-otp-hmac-derive-v1").update(material).digest();
}

/**
 * Resolves the HMAC key. Always returns a key — missing OTP_HMAC_SECRET
 * must not take the login path offline.
 */
export function resolveOtpHmacSecret(): Buffer {
  const configured = process.env.OTP_HMAC_SECRET?.trim() ?? "";
  if (configured.length >= OTP_HMAC_MIN_BYTES) {
    return Buffer.from(configured, "utf8");
  }
  if (process.env.NODE_ENV === "production") {
    console.warn(
      "[otp] OTP_HMAC_SECRET missing or short — deriving a stable HMAC key from existing env (not plaintext, not SHA-256 of the code)"
    );
    return deriveStableSecret();
  }
  return getDevOnlySecret();
}

export function hmacOtpCode(phone: string, purpose: string, code: string): string {
  const secret = resolveOtpHmacSecret();
  const normalizedCode = String(code).trim();
  return createHmac("sha256", secret)
    .update(`otp:v1:${phone}:${purpose}:${normalizedCode}`, "utf8")
    .digest("hex");
}

/** Constant-time hex compare. Different lengths return false without leaking. */
export function hmacEquals(a: string, b: string): boolean {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) {
    timingSafeEqual(left, left);
    return false;
  }
  return timingSafeEqual(left, right);
}

/** Test-only: reset the in-process dev secret (never call from production paths). */
export function resetDevOtpHmacSecretForTests(): void {
  if (process.env.NODE_ENV === "production") return;
  devOnlySecret = null;
}
