// ─── KARIXO STAFF AUTHENTICATION SERVICE (NODE-ONLY) ───────────────────────
// Single implementation of "is this username + password combination a valid
// organizational credential?", used by:
//   • POST /api/auth/staff/login      (the only staff login endpoint)
//   • POST /api/admin/system-users    (creating a staff member)
//   • PATCH /api/admin/system-users/:id (resetting a staff password)
//
// Trust boundary: this module never sees a request, never mints a session and
// never returns a user object to a caller that has not authenticated. It answers
// exactly one question and updates the lockout ledger.
//
// Threat model covered here
//   1. Offline cracking      → scrypt(N=32768,r=8,p=1) + per-user salt + a
//                              server-side pepper from `AUTH_PASSWORD_PEPPER`.
//   2. Account enumeration   → unknown username, wrong password and a missing
//                              verifier all return `INVALID_CREDENTIALS` after
//                              the SAME scrypt work (dummy verifier).
//   3. Online brute force    → per-IP + per-username rate limits in the route,
//                              plus a durable per-account lockout ledger here
//                              (`failed_login_attempts` / `locked_until`).
//   4. Credential stuffing   → lockout is applied to the ACCOUNT, so rotating
//                              IPs does not bypass it.
//   5. Stale credentials     → `must_change_password`, `password_updated_at`
//                              and `forced_logout_at` are honoured on login.
//
// ⚠️  Node runtime only (`node:crypto`). Never import from `src/proxy.ts`.

import { db } from "@/db";
import { eq, sql } from "drizzle-orm";
import { users } from "@/db/schema";
import { signedAuthCall } from "./signed-auth-db";
import { ensureAuthSchema } from "@/db/ensure-auth-schema";
import { isAccountUsable, isStaffRole } from "@/core/security/accountStatus";
import {
  checkPassword,
  checkUsername,
  normalizeUsername,
} from "@/core/auth/staff-credentials";
import {
  hashPassword,
  passwordNeedsRehash,
  verifyPassword,
  verifyPasswordWithDummyWork,
} from "@/core/security/password";

/** Lockout policy: 5 consecutive failures, then 15 minutes. */
export const LOCKOUT_THRESHOLD = 5;
export const LOCKOUT_MS = 15 * 60 * 1000;

/** Bcrypt-style stable error code shared by every failure branch. */
export const INVALID_CREDENTIALS = "INVALID_CREDENTIALS";

export interface StaffIdentity {
  id: string;
  username: string;
  role: string;
  firstName: string | null;
  lastName: string | null;
  phone: string;
  isActive: boolean;
  isVerified: boolean;
  mustChangePassword: boolean;
}

export type StaffLoginFailureReason =
  | "invalid_credentials"
  | "locked"
  | "account_unusable"
  | "not_staff";

export type StaffLoginResult =
  | {
      ok: true;
      user: StaffIdentity;
      /** The verifier was upgraded to today's parameters during this login. */
      rehashed: boolean;
    }
  | {
      ok: false;
      reason: StaffLoginFailureReason;
      /** Milliseconds until the lockout expires (reason = "locked"). */
      retryAfterMs?: number;
    };

const UUID_LIKE = /^[A-Za-z0-9._:-]{3,64}$/;

/**
 * Canonical username lookup. Returns `null` for anything that cannot be a
 * username at all, WITHOUT touching the database (the caller still performs the
 * dummy scrypt work).
 */
function lookupableUsername(raw: unknown): string | null {
  const normalized = normalizeUsername(raw);
  if (!normalized || normalized.length > 64 || !UUID_LIKE.test(normalized)) return null;
  return normalized;
}

type StaffLookupRow = {
  user_id: string; username: string | null; role: string; first_name: string | null; last_name: string | null;
  phone: string; is_active: boolean; is_verified: boolean; must_change_password: boolean; password_hash: string | null;
  password_updated_at: Date | null; failed_login_attempts: number; locked_until: Date | null;
  deleted_at: Date | null; suspended_at: Date | null;
};

async function findStaffByUsername(username: string): Promise<StaffLookupRow | null> {
  await ensureAuthSchema();
  const result = await signedAuthCall<{ rows: StaffLookupRow[] }>(
    (xid, nonce) => `karixo.auth.staff.lookup.v1|${xid}|${nonce}|${username}`,
    (xid, nonce, signature) => sql`SELECT * FROM public.karixo_auth_staff_lookup(${username},${xid}::bigint,${nonce}::uuid,${signature})`,
  );
  return result.rows[0] ?? null;
}

async function registerFailure(username: string): Promise<void> {
  await signedAuthCall(
    (xid, nonce) => `karixo.auth.staff.failure.v1|${xid}|${nonce}|${username}`,
    (xid, nonce, signature) => sql`SELECT public.karixo_auth_staff_failure(${username},${xid}::bigint,${nonce}::uuid,${signature})`,
  );
}

export async function authenticateStaff(input: {
  username: unknown;
  password: unknown;
}): Promise<StaffLoginResult> {
  const username = lookupableUsername(input.username);
  const password = typeof input.password === "string" ? input.password : "";

  if (!username || password.length === 0 || password.length > 512) {
    await verifyPasswordWithDummyWork(password);
    return { ok: false, reason: "invalid_credentials" };
  }

  const row = await findStaffByUsername(username);
  if (!row) {
    await verifyPasswordWithDummyWork(password);
    return { ok: false, reason: "invalid_credentials" };
  }

  if (row.locked_until && row.locked_until.getTime() > Date.now()) {
    await verifyPasswordWithDummyWork(password);
    return { ok: false, reason: "locked", retryAfterMs: Math.max(0, row.locked_until.getTime() - Date.now()) };
  }
  if (!isStaffRole(row.role)) {
    await verifyPasswordWithDummyWork(password);
    return { ok: false, reason: "not_staff" };
  }

  const passwordOk = await verifyPassword(password, row.password_hash);
  if (!passwordOk) {
    await registerFailure(username);
    return { ok: false, reason: "invalid_credentials" };
  }

  const account = { isActive: row.is_active, deletedAt: row.deleted_at, suspendedAt: row.suspended_at };
  if (!isAccountUsable(account)) {
    await registerFailure(username);
    return { ok: false, reason: "account_unusable" };
  }
  if (!row.password_hash) return { ok: false, reason: "invalid_credentials" };

  const shouldRehash = passwordNeedsRehash(row.password_hash);
  const upgraded = shouldRehash ? await hashPassword(password) : null;
  const success = await signedAuthCall<{ rows: Array<{ accepted: boolean }> }>(
    (xid, nonce) => `karixo.auth.staff.success.v1|${xid}|${nonce}|${username}|${row.password_hash}|${upgraded ?? ""}`,
    (xid, nonce, signature) => sql`SELECT public.karixo_auth_staff_success(${username},${row.password_hash},${upgraded},${xid}::bigint,${nonce}::uuid,${signature}) AS accepted`,
  );
  if (success.rows[0]?.accepted !== true) return { ok: false, reason: "account_unusable" };

  return {
    ok: true,
    rehashed: !!upgraded,
    user: {
      id: row.user_id,
      username: row.username ?? username,
      role: row.role,
      firstName: row.first_name,
      lastName: row.last_name,
      phone: row.phone,
      isActive: row.is_active,
      isVerified: row.is_verified,
      mustChangePassword: row.must_change_password,
    },
  };
}

/** Clear a lockout only through a signed, fixed-purpose database operation. */
export async function unlockStaffAccount(userId: string): Promise<void> {
  await signedAuthCall(
    (xid, nonce) => `karixo.auth.staff.unlock.v1|${xid}|${nonce}|${userId}`,
    (xid, nonce, signature) => sql`SELECT public.karixo_auth_staff_unlock(${userId},${xid}::bigint,${nonce}::uuid,${signature})`,
  );
}

export interface CredentialInput {
  username: unknown;
  password: unknown;
  firstName?: string | null;
  lastName?: string | null;
}

export type CredentialValidation =
  | { ok: true; username: string; password: string; passwordHash: string }
  | { ok: false; field: "username" | "password"; message: string; details?: string[] };

/**
 * Validate + hash a NEW credential pair. Used by the create and reset paths so
 * the panel and the API can never disagree about what a valid password is.
 */
export async function prepareStaffCredential(
  input: CredentialInput
): Promise<CredentialValidation> {
  const usernameCheck = checkUsername(input.username);
  if (!usernameCheck.ok) {
    return { ok: false, field: "username", message: usernameCheck.error ?? "نام کاربری نامعتبر است" };
  }

  const passwordCheck = checkPassword(input.password, {
    username: usernameCheck.normalized,
    firstName: input.firstName ?? undefined,
    lastName: input.lastName ?? undefined,
  });
  if (!passwordCheck.ok) {
    return {
      ok: false,
      field: "password",
      message: passwordCheck.errors[0] ?? "رمز عبور نامعتبر است",
      details: passwordCheck.errors,
    };
  }

  const password = input.password as string;
  const passwordHash = await hashPassword(password);
  return { ok: true, username: usernameCheck.normalized, password, passwordHash };
}

/** True when the username is already taken (case-insensitively canonical). */
export async function isUsernameTaken(username: string, exceptUserId?: string): Promise<boolean> {
  await ensureAuthSchema();
  const normalized = normalizeUsername(username);
  if (!normalized) return false;
  const [row] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.username, normalized))
    .limit(1);
  if (!row) return false;
  return !exceptUserId || row.id !== exceptUserId;
}
