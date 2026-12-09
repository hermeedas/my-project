// ─── KARIXO WEB AUTHN / PASSKEY SERVICE ─────────────────────────────────────
// Maintained-library (SimpleWebAuthn v14) wrapper. The server generates and
// verifies every challenge; the browser only performs the platform ceremony.
//
// Security properties:
//   - raw challenge is NEVER persisted — only SHA-256 hash
//   - challenge is one-time, 5-minute TTL, purpose-bound, user-bound (login)
//   - credential stores public key material only (never private key / biometric)
//   - counter is updated after every successful assertion (replay protection)
//   - revocation is a soft delete (keeps audit intact)

import { createHash, randomBytes, randomUUID } from "crypto";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { webauthnChallenges, webauthnCredentials } from "@/db/webauthn-schema";
import { ensureAuthSchema } from "@/db/ensure-auth-schema";
import { signedAuthCall } from "@/services/auth/signed-auth-db";
import type { WebAuthnCredential } from "@simplewebauthn/server";

export const WEB_AUTHN_CHALLENGE_TTL_MS = 5 * 60 * 1000;
export const WEB_AUTHN_STAFF_ROLES = ["admin", "super_admin"] as const;

export interface RpConfig {
  rpID: string;
  rpName: string;
  origin: string;
}

/** Resolve the WebAuthn RP config from env with safe dev defaults. */
export function resolveRpConfig(fallbackOrigin?: string): RpConfig {
  const fallback = fallbackOrigin || process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000";
  const origin = process.env.WEB_AUTHN_ORIGIN?.trim() || fallback;
  const rpID = process.env.WEB_AUTHN_RP_ID?.trim() ||
    (() => {
      try {
        return new URL(origin).hostname;
      } catch {
        return "localhost";
      }
    })();
  return {
    rpID,
    rpName: process.env.WEB_AUTHN_RP_NAME?.trim() || "KARIXO",
    origin,
  };
}

/** Allowed to manage a passkey. */
export function isWebAuthnEligibleRole(role: string): boolean {
  return (WEB_AUTHN_STAFF_ROLES as readonly string[]).includes(role);
}

/**
 * Passkey LOGIN master switch.
 *
 * Staff authentication is username + password (`POST /api/auth/staff/login`).
 * A passkey can still mint a session, but only when the deployment explicitly
 * opts in — otherwise a single-possession credential would be an alternative
 * way into the panel that bypasses the password entirely. WebAuthn keeps its
 * role as the phishing-resistant STEP-UP factor for sensitive actions
 * (`/api/auth/stepup/webauthn/*`), which is independent of this switch.
 *
 * Default: disabled.
 */
export function isPasskeyLoginEnabled(): boolean {
  return ["true", "1", "yes"].includes(
    String(process.env.STAFF_PASSKEY_LOGIN ?? "").toLowerCase()
  );
}

export function hashWebAuthnChallenge(challenge: string): string {
  return createHash("sha256").update(challenge).digest("hex");
}

/** URL-safe base64 credential ids accepted by SimpleWebAuthn / WebAuthn.
 *  The 255 bound matches the SQL-side grammar in migration 0103: the
 *  PostgreSQL regex engine refuses repetition counts above 255
 *  (RE_DUP_MAX), and real credential ids are far shorter in practice. */
export function isWebAuthnBase64UrlId(value: string): boolean {
  return /^[A-Za-z0-9_-]{8,255}$/.test(value);
}

/**
 * SimpleWebAuthn accepts a challenge as raw bytes. `createWebAuthnChallenge`
 * returns the base64url string we will persist; this converts that same value
 * into the byte array so the options' returned `challenge` (the one the
 * browser signs and the verifier re-reads) is exactly the stored digest.
 */
export function webAuthnChallengeBytes(challenge: string): Uint8Array<ArrayBuffer> {
  const buffer = Buffer.from(challenge, "base64url");
  return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength) as Uint8Array<ArrayBuffer>;
}

export interface ChallengeRecord {
  id: string;
  challengeHash: string;
  userId: string | null;
  purpose: string;
  expiresAt: Date;
  consumedAt: Date | null;
  createdAt: Date;
}

export async function createWebAuthnChallenge(input: {
  userId?: string | null;
  purpose: "register" | "login" | "stepup";
  stepUpBinding?: string;
}): Promise<string> {
  await ensureAuthSchema();
  const challenge = randomBytes(32).toString("base64url");
  const challengeHash = hashWebAuthnChallenge(challenge);
  // 0102 revoked every direct grant on webauthn_challenges: issue/consume run
  // through signed, transaction-bound definer functions (0103), exactly like
  // the OTP challenge family. The raw challenge never reaches the database.
  await signedAuthCall(
    (xid, nonce) => `karixo.auth.webauthn.issue.v1|${xid}|${nonce}|${challengeHash}|${input.purpose}|${input.userId ?? "-"}|${input.stepUpBinding ?? "-"}|${WEB_AUTHN_CHALLENGE_TTL_MS}`,
    (xid, nonce, signature) => sql`SELECT public.karixo_auth_webauthn_issue(${challengeHash},${input.purpose},${input.userId ?? null},${input.stepUpBinding ?? null},${WEB_AUTHN_CHALLENGE_TTL_MS},${xid}::bigint,${nonce}::uuid,${signature})`,
  );
  return challenge;
}

/**
 * Atomically claim a challenge by its raw value. Returns the row only when the
 * challenge is unexpired, unconsumed, purpose-bound and (for login/step-up)
 * bound to the expected user. Marks it consumed in the same UPDATE so a replay
 * can never succeed.
 */
export async function consumeWebAuthnChallenge(input: {
  challenge: string;
  purpose: "register" | "login" | "stepup";
  stepUpBinding?: string;
  userId?: string | null;
}): Promise<ChallengeRecord | null> {
  await ensureAuthSchema();
  const challengeHash = hashWebAuthnChallenge(input.challenge);

  // Atomic claim inside the definer function (single UPDATE ... RETURNING):
  // unexpired, unconsumed, purpose-bound, user-bound when provided, and
  // step-up-binding-bound for the stepup purpose. A replay can never claim it.
  const result = await signedAuthCall<{ rows: Array<Record<string, unknown>> }>(
    (xid, nonce) => `karixo.auth.webauthn.consume.v1|${xid}|${nonce}|${challengeHash}|${input.purpose}|${input.userId ?? "-"}|${input.stepUpBinding ?? "-"}`,
    (xid, nonce, signature) => sql`SELECT * FROM public.karixo_auth_webauthn_consume(${challengeHash},${input.purpose},${input.userId ?? null},${input.stepUpBinding ?? null},${xid}::bigint,${nonce}::uuid,${signature})`,
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    id: String(row.challenge_id),
    challengeHash: String(row.challenge_hash),
    userId: (row.user_id as string | null) ?? null,
    purpose: String(row.purpose),
    expiresAt: row.expires_at as Date,
    consumedAt: (row.consumed_at as Date | null) ?? null,
    createdAt: row.created_at as Date,
  };
}

export interface StoredWebAuthnCredential {
  id: string;
  userId: string;
  publicKey: string;
  counter: number;
  transports: string[];
  deviceType: string;
  backedUp: boolean;
  name: string | null;
  revokedAt: Date | null;
  lastUsedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export async function listWebAuthnCredentials(
  userId: string,
  includeRevoked = false
): Promise<StoredWebAuthnCredential[]> {
  await ensureAuthSchema();
  const rows = includeRevoked
    ? await db
        .select()
        .from(webauthnCredentials)
        .where(eq(webauthnCredentials.userId, userId))
        .orderBy(webauthnCredentials.createdAt)
    : await db
        .select()
        .from(webauthnCredentials)
        .where(
          and(
            eq(webauthnCredentials.userId, userId),
            isNull(webauthnCredentials.revokedAt)
          )
        )
        .orderBy(webauthnCredentials.createdAt);
  return rows as unknown as StoredWebAuthnCredential[];
}

export async function findWebAuthnCredential(
  credentialId: string
): Promise<StoredWebAuthnCredential | null> {
  await ensureAuthSchema();
  // Pre-authentication passkey login (and step-up) reads the credential
  // through the signed definer lookup from 0103 — user_webauthn_credentials is
  // owner-scoped under RLS and this call runs before any session exists.
  const result = await signedAuthCall<{ rows: Array<Record<string, unknown>> }>(
    (xid, nonce) => `karixo.auth.webauthn.login_credential.v1|${xid}|${nonce}|${credentialId}`,
    (xid, nonce, signature) => sql`SELECT * FROM public.karixo_auth_webauthn_login_credential(${credentialId},${xid}::bigint,${nonce}::uuid,${signature})`,
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    id: String(row.credential_id),
    userId: String(row.user_id),
    publicKey: String(row.public_key),
    counter: Number(row.counter),
    transports: (row.transports as string[] | null) ?? [],
    deviceType: String(row.device_type),
    backedUp: row.backed_up === true,
    name: (row.name as string | null) ?? null,
    revokedAt: (row.revoked_at as Date | null) ?? null,
    lastUsedAt: (row.last_used_at as Date | null) ?? null,
    createdAt: row.created_at as Date,
    updatedAt: row.updated_at as Date,
  };
}

export async function saveWebAuthnCredential(input: {
  credential: WebAuthnCredential;
  userId: string;
  deviceType: string;
  backedUp: boolean;
  name?: string;
}): Promise<void> {
  await ensureAuthSchema();
  await db.insert(webauthnCredentials).values({
    id: input.credential.id,
    userId: input.userId,
    publicKey: Buffer.from(input.credential.publicKey).toString("base64url"),
    counter: input.credential.counter,
    transports: input.credential.transports ?? [],
    deviceType: input.deviceType,
    backedUp: input.backedUp,
    name: input.name?.trim().slice(0, 100) || null,
  }).onConflictDoNothing();
}

export async function updateWebAuthnCredentialCounter(
  credentialId: string,
  counter: number
): Promise<void> {
  await ensureAuthSchema();
  // The assertion was just verified; record the new counter through the
  // signed definer write so pre-session callers do not depend on RLS identity.
  await signedAuthCall(
    (xid, nonce) => `karixo.auth.webauthn.credential_used.v1|${xid}|${nonce}|${credentialId}|${counter}`,
    (xid, nonce, signature) => sql`SELECT public.karixo_auth_webauthn_credential_used(${credentialId},${counter},${xid}::bigint,${nonce}::uuid,${signature})`,
  );
}

export async function revokeWebAuthnCredential(
  userId: string,
  credentialId: string
): Promise<boolean> {
  await ensureAuthSchema();
  const result = await db
    .update(webauthnCredentials)
    .set({ revokedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(webauthnCredentials.id, credentialId), eq(webauthnCredentials.userId, userId), isNull(webauthnCredentials.revokedAt)))
    .returning({ id: webauthnCredentials.id });
  return result.length === 1;
}

export function toSimpleWebAuthnCredential(
  row: StoredWebAuthnCredential
): WebAuthnCredential {
  return {
    id: row.id,
    publicKey: Uint8Array.from(Buffer.from(row.publicKey, "base64url")),
    counter: row.counter,
    transports: row.transports,
  };
}

/**
 * Counter-regression policy. A lower counter after an assertion can indicate a
 * cloned/replayed authenticator, so it is rejected by default. Backed-up
 * multi-device passkeys (iCloud/Google sync) are allowed to reset the counter
 * exactly as designed by the platform (this is the WebAuthn-recommended
 * exception for backup-eligible credentials).
 */
export function shouldAcceptWebAuthnCounter(
  newCounter: number,
  currentCounter: number,
  rowDeviceType: string,
  assertionDeviceType: string,
  assertionBackedUp: boolean
): boolean {
  if (newCounter === 0) return true;
  if (newCounter > currentCounter) return true;
  if (
    rowDeviceType === "multiDevice" &&
    assertionDeviceType === "multiDevice" &&
    assertionBackedUp
  ) {
    return true;
  }
  return false;
}
