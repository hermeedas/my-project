// ─── OTP CHALLENGE SERVICE ─────────────────────────────────────────────────
// Database-backed OTP challenges. The digest is HMAC-SHA256; plaintext is
// never persisted. Consume is atomic (UPDATE … WHERE consumed_at IS NULL)
// so two concurrent verifications cannot both succeed.

import { sql } from "drizzle-orm";
import { db } from "@/db";
import type { MaintenanceConnection } from "@/db/maintenance-connection";
import { hmacOtpCode } from "./otp-crypto";
import { signedAuthCall } from "@/services/auth/signed-auth-db";

const OTP_TTL_MS = 2 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const BASE_LOCKOUT_MS = 30_000;

export async function createOtpChallenge(input: {
  phone: string;
  code: string;
  purpose?: string;
}): Promise<{ id: string; expiresAt: Date }> {
  const purpose = input.purpose ?? "login";
  if (!/^09\d{9}$/.test(input.phone) || ! /^[a-z][a-z0-9_-]{0,29}$/.test(purpose)) throw new Error("Invalid OTP challenge request");
  const codeHash = hmacOtpCode(input.phone, purpose, input.code);
  const result = await signedAuthCall<{ rows: Array<{ id: string; expires_at: Date }> }>(
    (xid, nonce) => `karixo.auth.otp.issue.v1|${xid}|${nonce}|${input.phone}|${purpose}|${codeHash}`,
    (xid, nonce, signature) => sql`SELECT * FROM public.karixo_auth_otp_issue(${input.phone},${codeHash},${purpose},${xid}::bigint,${nonce}::uuid,${signature})`,
  );
  const row = result.rows[0];
  if (!row) throw new Error("OTP challenge creation failed");
  return { id: row.id, expiresAt: new Date(row.expires_at) };
}

export async function invalidateActiveOtpChallenges(input: { phone: string; purpose?: string }): Promise<void> {
  const purpose = input.purpose ?? "login";
  await signedAuthCall(
    (xid, nonce) => `karixo.auth.otp.invalidate.v1|${xid}|${nonce}|${input.phone}|${purpose}`,
    (xid, nonce, signature) => sql`SELECT public.karixo_auth_otp_invalidate(${input.phone},${purpose},${xid}::bigint,${nonce}::uuid,${signature})`,
  );
}

export interface OtpVerifyResult {
  valid: boolean;
  challengeId?: string;
  reason?: "expired" | "consumed" | "invalid" | "locked" | "max_attempts";
  retryAfterMs?: number;
}

/**
 * Verifies an OTP against the latest active challenge.
 *
 * Concurrency: the selected row is locked FOR UPDATE. The consume UPDATE is
 * constrained to `consumed_at IS NULL`, so a lost race returns `consumed`
 * and only one caller ever observes `valid: true`.
 */
export async function verifyOtpChallenge(input: {
  phone: string;
  code: string;
  purpose?: string;
}): Promise<OtpVerifyResult> {
  const purpose = input.purpose ?? "login";
  if (!/^09\d{9}$/.test(input.phone) || ! /^[a-z][a-z0-9_-]{0,29}$/.test(purpose)) return { valid: false, reason: "invalid" };
  const providedHash = hmacOtpCode(input.phone, purpose, String(input.code).trim());
  const result = await signedAuthCall<{ rows: Array<{ valid: boolean; challenge_id: string | null; reason: OtpVerifyResult["reason"] | "valid"; retry_after_ms: number }> }>(
    (xid, nonce) => `karixo.auth.otp.verify.v1|${xid}|${nonce}|${input.phone}|${purpose}|${providedHash}`,
    (xid, nonce, signature) => sql`SELECT * FROM public.karixo_auth_otp_verify(${input.phone},${providedHash},${purpose},${xid}::bigint,${nonce}::uuid,${signature})`,
  );
  const row = result.rows[0];
  if (!row) return { valid: false, reason: "expired" };
  return row.valid
    ? { valid: true, challengeId: row.challenge_id ?? undefined }
    : { valid: false, reason: row.reason === "valid" ? "invalid" : row.reason, retryAfterMs: Number(row.retry_after_ms) || undefined };
}

function calculateBackoff(attemptNumber: number): number {
  if (attemptNumber <= 2) return 0;
  const exponent = Math.min(attemptNumber - 2, 4);
  return BASE_LOCKOUT_MS * Math.pow(2, exponent - 1);
}

export async function cleanupExpiredOtpChallenges(limit?: number, conn: MaintenanceConnection = db): Promise<number> {
  const boundedLimit = Math.max(1, Math.min(1000, Math.trunc(limit ?? 1000)));
  const result = await conn.execute(sql`SELECT public.karixo_auth_otp_cleanup(${boundedLimit}) AS deleted`);
  const rows = (result as unknown as { rows: Array<{ deleted: number }> }).rows;
  return Number(rows[0]?.deleted ?? 0);
}
