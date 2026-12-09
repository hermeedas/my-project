// ─── KARIXO SECURE SESSION MANAGER ─────────────────────────────────────────
// Production session architecture:
//   login → createSession() → HttpOnly cookie (random 32-byte token)
//   request → cookie → validateSession() → sessions table (SHA-256 hash)
//   logout → revokeSession() → clear cookie
//
// Security properties:
//   - raw tokens are never stored — only SHA-256 hashes
//   - tokens are server-generated (crypto.randomBytes), not client-constructible
//   - HttpOnly + SameSite=Lax + Secure (production) cookie flags
//   - expiry, revocation (logout/forced), rotation, last-used tracking
//   - multi-device supported (one session row per login)

import { createHash, createHmac, randomBytes, randomUUID } from "crypto";
import { and, eq, gt, inArray, isNull, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { currentRlsUserIdentity, enterRlsUserIdentity } from "@/db/rls-identity";
import { signedAuthCall } from "@/services/auth/signed-auth-db";
import { sessions, users } from "@/db/schema";
import { isAccountUsable } from "@/core/security/accountStatus";
import type { NextRequest } from "next/server";

// Canonical definition lives in `./session-cookie` so that `src/proxy.ts` can
// read the cookie name without importing the database layer. Re-exported here
// so existing importers keep working unchanged.
import { SESSION_COOKIE } from "./session-cookie";
export { SESSION_COOKIE };
const LAST_USED_INTERVAL_MS = 60_000;
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export interface SessionUser {
  id: string;
  role: string;
}

/** SHA-256 digest of a session token (P10 session list uses it to tag the
 *  current device without ever exposing tokens). */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function generateSessionToken(): string {
  return randomBytes(32).toString("hex");
}

/** Cookie options: HttpOnly, SameSite=Lax, Secure in production. */
export function sessionCookieOptions(): {
  httpOnly: boolean;
  sameSite: "lax";
  secure: boolean;
  path: string;
  maxAge: number;
} {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_TTL_MS / 1000,
  };
}

/**
 * Creates a session for a user and returns the raw token (to be set as an
 * HttpOnly cookie). Only the hash is persisted.
 */
export async function createSession(input: {
  userId: string;
  ip?: string;
  userAgent?: string;
}): Promise<{ token: string; expiresAt: Date }> {
  const fresh = newSession(input);
  if (process.env.DATABASE_RLS_CONTEXT_ENABLED === "true") {
    const secret = process.env.DATABASE_RLS_CONTEXT_SECRET;
    if (!secret || !/^[a-fA-F0-9]{64}$/.test(secret)) throw new Error("DATABASE_RLS_CONTEXT_SECRET is required for session creation");
    await db.transaction(async (tx) => {
      const xidResult = await tx.execute(sql`SELECT txid_current()::text AS xid`);
      const xid = (xidResult as unknown as { rows: Array<{ xid: string }> }).rows[0]?.xid;
      if (!xid) throw new Error("Unable to bind session creation to a PostgreSQL transaction");
      const nonce = randomUUID();
      const expiresAtMs = fresh.values.expiresAt.getTime();
      const payload = `karixo.auth.session.create.v1|${xid}|${nonce}|${fresh.values.id}|${input.userId}|${fresh.values.tokenHash}|${expiresAtMs}`;
      const signature = createHmac("sha256", Buffer.from(secret, "hex")).update(payload, "utf8").digest("hex");
      await tx.execute(sql`SELECT public.karixo_auth_create_session(
        ${fresh.values.id},${input.userId},${fresh.values.tokenHash},${expiresAtMs},
        ${fresh.values.ipAddress},${fresh.values.userAgent},${xid}::bigint,${nonce}::uuid,${signature})`);
    });
  } else {
    await db.insert(sessions).values(fresh.values);
  }
  return { token: fresh.token, expiresAt: fresh.values.expiresAt };
}

function newSession(input: { userId: string; ip?: string; userAgent?: string }) {
  const token = generateSessionToken();
  return { token, values: {
    id: `sess_${Date.now()}_${randomBytes(16).toString("hex")}`,
    userId: input.userId,
    tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + SESSION_TTL_MS),
    ipAddress: input.ip ? input.ip.trim().slice(0, 50) : null,
    userAgent: input.userAgent ? input.userAgent.slice(0, 1024) : null,
  } };
}

/**
 * Validates the session cookie: finds the row by token hash, checks it is
 * not revoked and not expired, refreshes last_used_at, and resolves the
 * user's DB role.
 */
const ACCOUNT_TIMESTAMP_FIELDS = new Set([
  "lastLoginAt", "phoneVerifiedAt", "emailVerifiedAt", "termsAcceptedAt",
  "deletedAt", "suspendedAt", "createdAt", "updatedAt",
]);

function accountFromBootstrap(value: Record<string, unknown>): typeof users.$inferSelect {
  const account: Record<string, unknown> = {};
  for (const [column, raw] of Object.entries(value)) {
    const key = column.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
    account[key] = ACCOUNT_TIMESTAMP_FIELDS.has(key) && typeof raw === "string" ? new Date(raw) : raw;
  }
  // Keep the legacy account type compatible while ensuring session bootstrap
  // never hands credential/OTP/lockout material to ordinary callers.
  for (const key of ["passwordHash", "passwordUpdatedAt", "failedLoginAttempts", "lockedUntil"]) {
    account[key] = null;
  }
  return account as typeof users.$inferSelect;
}

/** Return the verifier only for the currently authenticated staff account. */
export async function ownStaffPasswordVerifier(userId: string): Promise<string | null> {
  if (process.env.DATABASE_RLS_CONTEXT_ENABLED === "true" && currentRlsUserIdentity()?.subject !== userId) return null;
  const result = await signedAuthCall<{ rows: Array<{ verifier: string | null }> }>(
    (xid, nonce) => `karixo.auth.staff.verifier.v1|${xid}|${nonce}|${userId}`,
    (xid, nonce, signature) => sql`SELECT public.karixo_auth_staff_verifier(${userId},${xid}::bigint,${nonce}::uuid,${signature}) AS verifier`,
  );
  return result.rows[0]?.verifier ?? null;
}

export async function validateSessionAccount(token: string): Promise<typeof users.$inferSelect | null> {
  if (!token || token.length < 32) return null;

  // Once RLS rollout is explicitly enabled, users/sessions bootstrap is done
  // by a narrowly scoped SECURITY DEFINER function keyed by the server-held
  // token hash. The function returns only the matching usable account; no
  // unauthenticated caller-selected user ID or RLS bypass is involved.
  if (process.env.DATABASE_RLS_CONTEXT_ENABLED === "true") {
    const result = await db.execute(sql`SELECT session_id, last_used_at, account
      FROM public.karixo_authenticate_session(${hashToken(token)})`);
    const row = (result as unknown as { rows: Array<{ session_id: string; last_used_at: string | Date; account: Record<string, unknown> }> }).rows[0];
    if (!row?.account || !isAccountUsable(accountFromBootstrap(row.account))) return null;
    const account = accountFromBootstrap(row.account);
    enterRlsUserIdentity({ kind: "user", subject: account.id });
    return account;
  }

  const now = new Date();
  const [user] = await db.select({
    sessionId: sessions.id,
    lastUsedAt: sessions.lastUsedAt,
    account: {
      id: users.id, phone: users.phone, email: users.email, username: users.username,
      mustChangePassword: users.mustChangePassword, firstName: users.firstName, lastName: users.lastName,
      avatarUrl: users.avatarUrl, role: users.role, isActive: users.isActive, isVerified: users.isVerified,
      lastLoginAt: users.lastLoginAt, phoneVerifiedAt: users.phoneVerifiedAt, emailVerifiedAt: users.emailVerifiedAt,
      acceptedTerms: users.acceptedTerms, termsVersion: users.termsVersion, termsAcceptedAt: users.termsAcceptedAt,
      deletedAt: users.deletedAt, suspendedAt: users.suspendedAt, createdAt: users.createdAt, updatedAt: users.updatedAt,
    },
  }).from(sessions).innerJoin(users, eq(sessions.userId, users.id)).where(and(
    eq(sessions.tokenHash, hashToken(token)),
    isNull(sessions.revokedAt),
    gt(sessions.expiresAt, now),
  )).limit(1);
  if (!user || !isAccountUsable(user.account)) return null;

  // Last-used is display metadata, not proof of auth freshness. Bound the
  // write rate even when concurrent requests hit multiple app instances.
  const cutoff = new Date(now.getTime() - LAST_USED_INTERVAL_MS);
  if (user.lastUsedAt < cutoff) await db.update(sessions).set({ lastUsedAt: now }).where(and(
    eq(sessions.id, user.sessionId), isNull(sessions.revokedAt), gt(sessions.expiresAt, now), lt(sessions.lastUsedAt, cutoff),
  )).catch(() => undefined);

  // Only establish the scope after the database validated the session token,
  // account state and user row. Body/header-supplied identity is never read.
  if (process.env.DATABASE_RLS_CONTEXT_ENABLED === "true") {
    enterRlsUserIdentity({ kind: "user", subject: user.account.id });
  }
  return accountFromBootstrap(user.account as unknown as Record<string, unknown>);
}

export async function validateSession(token: string): Promise<SessionUser | null> {
  const account = await validateSessionAccount(token);
  return account ? { id: account.id, role: account.role } : null;
}

/** Compare a browser-held token hash without exposing stored session hashes. */
export async function isCurrentSession(sessionId: string, userId: string, tokenHash: string | null): Promise<boolean> {
  if (!tokenHash) return false;
  if (process.env.DATABASE_RLS_CONTEXT_ENABLED === "true") {
    if (currentRlsUserIdentity()?.subject !== userId) return false;
    const result = await db.execute(sql`SELECT public.karixo_rls_session_matches_token(${sessionId},${tokenHash}) AS matches`);
    const rows = (result as unknown as { rows: Array<{ matches: boolean }> }).rows;
    return rows[0]?.matches === true;
  }
  const [row] = await db.select({ tokenHash: sessions.tokenHash }).from(sessions).where(and(
    eq(sessions.id, sessionId), eq(sessions.userId, userId), eq(sessions.tokenHash, tokenHash),
  )).limit(1);
  return !!row;
}

/** Revokes a session (logout / forced logout). */
export async function revokeSession(token: string): Promise<void> {
  if (!token) return;
  const tokenHash = hashToken(token);
  if (process.env.DATABASE_RLS_CONTEXT_ENABLED === "true") {
    await db.execute(sql`SELECT public.karixo_auth_revoke_session(${tokenHash})`);
  } else {
    await db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.tokenHash, tokenHash));
  }
}

/** Revokes all sessions for a user (force logout everywhere). */
export async function revokeAllUserSessions(userId: string): Promise<void> {
  if (process.env.DATABASE_RLS_CONTEXT_ENABLED === "true") {
    // sessions is RLS-protected since 0077 and runtime holds only a
    // column-level UPDATE behind owner/admin policies: a direct UPDATE for a
    // different user (or without an identity) would silently match zero rows.
    // The signed, transaction-bound definer function (0104) makes the revoke
    // explicit; route-level staff/self authorization is enforced by the
    // caller before this point.
    await signedAuthCall(
      (xid, nonce) => `karixo.auth.session.revoke_all.v1|${xid}|${nonce}|${userId}`,
      (xid, nonce, signature) => sql`SELECT public.karixo_auth_revoke_all_user_sessions(${userId},${xid}::bigint,${nonce}::uuid,${signature})`,
    );
    return;
  }
  await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(eq(sessions.userId, userId));
}

/** Rotates a session: revokes the old token, issues a new one. */
export async function rotateSession(
  oldToken: string
): Promise<{ token: string; expiresAt: Date } | null> {
  if (!oldToken || oldToken.length < 32) return null;
  const oldHash = hashToken(oldToken);
  if (process.env.DATABASE_RLS_CONTEXT_ENABLED === "true") {
    const secret = process.env.DATABASE_RLS_CONTEXT_SECRET;
    if (!secret || !/^[a-fA-F0-9]{64}$/.test(secret)) throw new Error("DATABASE_RLS_CONTEXT_SECRET is required for session rotation");
    const fresh = newSession({ userId: "" });
    const rotated = await db.transaction(async (tx) => {
      const xidResult = await tx.execute(sql`SELECT txid_current()::text AS xid`);
      const xid = (xidResult as unknown as { rows: Array<{ xid: string }> }).rows[0]?.xid;
      if (!xid) throw new Error("Unable to bind session rotation to a PostgreSQL transaction");
      const nonce = randomUUID();
      const expiresAtMs = fresh.values.expiresAt.getTime();
      const payload = `karixo.auth.session.rotate.v1|${xid}|${nonce}|${oldHash}|${fresh.values.id}|${fresh.values.tokenHash}|${expiresAtMs}`;
      const signature = createHmac("sha256", Buffer.from(secret, "hex")).update(payload, "utf8").digest("hex");
      const result = await tx.execute(sql`SELECT public.karixo_auth_rotate_session(
        ${oldHash},${fresh.values.id},${fresh.values.tokenHash},${expiresAtMs},${fresh.values.ipAddress},
        ${fresh.values.userAgent},${xid}::bigint,${nonce}::uuid,${signature}) AS rotated`);
      return (result as unknown as { rows: Array<{ rotated: boolean }> }).rows[0]?.rotated === true;
    });
    return rotated ? { token: fresh.token, expiresAt: fresh.values.expiresAt } : null;
  }
  return db.transaction(async (tx) => {
    // Only the request that consumes a still-valid source token can create a
    // successor. An insertion failure rolls back consumption of the old token.
    const now = new Date();
    const [old] = await tx.update(sessions).set({ revokedAt: now }).where(and(
      eq(sessions.tokenHash, oldHash), isNull(sessions.revokedAt), gt(sessions.expiresAt, now),
      sql`exists (select 1 from ${users} where ${users.id} = ${sessions.userId}
        and ${users.isActive} and ${users.suspendedAt} is null and ${users.deletedAt} is null)`,
    )).returning({ userId: sessions.userId });
    if (!old) return null;
    const fresh = newSession(old);
    await tx.insert(sessions).values(fresh.values);
    return { token: fresh.token, expiresAt: fresh.values.expiresAt };
  });
}

/** Removes expired sessions (cleanup strategy — call periodically). */
export async function cleanupExpiredSessions(): Promise<number> {
  const result = await db.execute(sql`SELECT public.karixo_cleanup_expired_sessions(now(),1000) AS deleted`);
  const rows = (result as unknown as { rows: Array<{ deleted: number }> }).rows;
  return Number(rows[0]?.deleted ?? 0);
}

/** Extracts the session token from the cookie ONLY. */
export function getSessionToken(req: NextRequest): string | null {
  // The legacy `Authorization: Bearer <raw-token>` channel has been removed.
  // Every authenticated route must use the HttpOnly session cookie.
  return req.cookies.get(SESSION_COOKIE)?.value ?? null;
}
