// ─── KARIXO RECOVERY CODES (P10) ───────────────────────────────────────────
// Single-use backup codes for OTP phone login — the escape hatch when SMS is
// unavailable (lost SIM / travel / provider outage). Mirrors the OTP
// architecture:
//   - plaintext codes are generated, shown ONCE, and only their HMAC-SHA256
//     digests are persisted (same key derivation as otp-crypto.ts);
//   - single-use is an ATOMIC claim (UPDATE … WHERE used_at IS NULL
//     RETURNING) so two concurrent verifications cannot both succeed;
//   - verification is rate-limited in the route (5 / 2 min, same as OTP
//     verify) and returns generic errors — no "valid code" oracle.

import { sql } from "drizzle-orm";
import { createHmac, randomBytes } from "crypto";
import { db } from "@/db";
import { signedAuthCall } from "@/services/auth/signed-auth-db";
import { resolveOtpHmacSecret } from "./otp-crypto";

export const RECOVERY_CODE_COUNT = 8;
export const RECOVERY_CODE_LENGTH = 10;
export const RECOVERY_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no I/O/0/1
export const MAX_ACTIVE_CODES_PER_USER = 10;

function hmacRecoveryCode(userId: string, code: string): string {
  const secret = resolveOtpHmacSecret();
  return createHmac("sha256", secret)
    .update(`karixo:recovery:v1:${userId}:${code}`, "utf8")
    .digest("hex");
}

function randomRecoveryCode(): string {
  const bytes = randomBytes(RECOVERY_CODE_LENGTH);
  let out = "";
  for (let i = 0; i < RECOVERY_CODE_LENGTH; i++) {
    out += RECOVERY_CODE_ALPHABET[bytes[i] % RECOVERY_CODE_ALPHABET.length];
  }
  return out;
}

/**
 * Generates a fresh set of recovery codes for a user. Existing unused codes
 * are revoked first (rotating the set is a deliberate, audited action).
 * Returns the plaintext codes — the ONLY time they are ever visible.
 */
export async function generateRecoveryCodes(userId: string): Promise<string[]> {
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, randomRecoveryCode);
  const hashes = codes.map((code) => hmacRecoveryCode(userId, code));
  const result = await signedAuthCall<{ rows: Array<{ stored: number }> }>(
    (xid, nonce) => `karixo.auth.recovery.store.v1|${xid}|${nonce}|${userId}|${hashes.join(",")}`,
    (xid, nonce, signature) => sql`SELECT public.karixo_auth_recovery_store(${userId},ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(hashes)}::jsonb)),${xid}::bigint,${nonce}::uuid,${signature}) AS stored`,
  );
  if (Number(result.rows[0]?.stored) !== codes.length) throw new Error("Recovery code storage failed");
  return codes;
}

export async function claimRecoveryCode(userId: string, code: string): Promise<boolean> {
  const normalized = String(code).trim().toUpperCase();
  if (!normalized || normalized.length !== RECOVERY_CODE_LENGTH || !new RegExp(`^[${RECOVERY_CODE_ALPHABET}]{${RECOVERY_CODE_LENGTH}}$`).test(normalized)) return false;
  const hash = hmacRecoveryCode(userId, normalized);
  const result = await signedAuthCall<{ rows: Array<{ claimed: boolean }> }>(
    (xid, nonce) => `karixo.auth.recovery.claim.v1|${xid}|${nonce}|${userId}|${hash}`,
    (xid, nonce, signature) => sql`SELECT public.karixo_auth_claim_recovery_code(${userId},${hash},${xid}::bigint,${nonce}::uuid,${signature}) AS claimed`,
  );
  return result.rows[0]?.claimed === true;
}

export async function countActiveRecoveryCodes(userId: string): Promise<number> {
  const result = await signedAuthCall<{ rows: Array<{ count: number }> }>(
    (xid, nonce) => `karixo.auth.recovery.count.v1|${xid}|${nonce}|${userId}`,
    (xid, nonce, signature) => sql`SELECT public.karixo_auth_recovery_count(${userId},${xid}::bigint,${nonce}::uuid,${signature}) AS count`,
  );
  return Number(result.rows[0]?.count ?? 0);
}

export async function revokeAllRecoveryCodes(userId: string): Promise<number> {
  const result = await signedAuthCall<{ rows: Array<{ revoked: number }> }>(
    (xid, nonce) => `karixo.auth.recovery.revoke.v1|${xid}|${nonce}|${userId}`,
    (xid, nonce, signature) => sql`SELECT public.karixo_auth_recovery_revoke(${userId},${xid}::bigint,${nonce}::uuid,${signature}) AS revoked`,
  );
  return Number(result.rows[0]?.revoked ?? 0);
}

export async function cleanupRecoveryCodes(limit = 500): Promise<number> {
  const boundedLimit = Math.max(1, Math.min(1000, Math.trunc(limit)));
  const result = await db.execute(sql`SELECT public.karixo_auth_recovery_cleanup(${boundedLimit}) AS deleted`);
  const rows = (result as unknown as { rows: Array<{ deleted: number }> }).rows;
  return Number(rows[0]?.deleted ?? 0);
}

// Re-export for tests that want to assert hash ≠ plaintext without coupling
// to the internal helper.
export function hashRecoveryCodeForTest(userId: string, code: string): string {
  return hmacRecoveryCode(userId, code);
}
