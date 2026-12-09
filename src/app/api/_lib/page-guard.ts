// ─── KARIXO SERVER-SIDE PAGE AUTH GUARD ────────────────────────────────────
// Real authorization for private App-Router pages. Unlike `RouteGuard.tsx`
// (client-only UI guard), this runs in the server layout and:
//
//   1. reads the HttpOnly session cookie (never localStorage),
//   2. resolves it against the sessions table (never trusts cookie presence),
//   3. redirects guests to the login ENTRY that owns this area (never a shared
//      catch-all), preserving `?next=`,
//   4. redirects logged-in-but-wrong-role users to their role home,
//   5. only then renders the protected UI.
//
// The existing `RouteGuard` remains as a client-side defense-in-depth layer.
// This is the layer that makes manual URL entry non-authoritative; `proxy.ts`
// stays the fastest cookie-presence bounce but must never be the security gate.
//
// Server-only: imports `@/db` (via session-manager) and Next server APIs.

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";
import { validateSession, SESSION_COOKIE } from "./session-manager";
import { resolvePermissionsForUser } from "./authorization";
import { isStaffRole } from "@/core/security/accountStatus";
import { homeForRole } from "@/core/auth/destination";
import { authEntry, type AuthEntryKey } from "@/core/auth/entries";
import { sanitizeRedirectUrl } from "@/core/security/redirect-url";
import type { Role } from "@/core/auth/rbac";

/** Where a staff member goes to replace a password the platform issued. */
export const PASSWORD_CHANGE_PATH = "/admin/account/password";

/**
 * True when the identity still has to replace its password.
 *
 * Fails OPEN on a database error (returns false): the guard above already
 * proved the session and the role, and a drifted schema without the column must
 * not lock every staff member out of the panel.
 */
async function hasPendingPasswordChange(userId: string): Promise<boolean> {
  try {
    const [row] = await db
      .select({ mustChangePassword: users.mustChangePassword })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return row?.mustChangePassword === true;
  } catch {
    return false;
  }
}

export interface AuthorizedPageUser {
  id: string;
  role: Role;
}

/**
 * Bounce to the login screen of the entry that owns the current area.
 *
 * The intended path is forwarded by `proxy.ts` in `x-karixo-path` for
 * cookie-bearing requests, so a session that expired or was revoked
 * server-side still returns the user to where they were going after they
 * log back in. The value is sanitized to a relative path before it is
 * echoed into the redirect — it is never trusted as a destination on its own.
 */
async function entryLoginUrl(entryKey: AuthEntryKey): Promise<string> {
  const entry = authEntry(entryKey);
  const requestHeaders = await headers();
  const intended = sanitizeRedirectUrl(requestHeaders.get("x-karixo-path"));

  return intended
    ? `${entry.path}?next=${encodeURIComponent(intended)}`
    : entry.path;
}

/**
 * Require the current server request to have an authenticated session whose
 * role is in `allow`. Redirects instead of rendering when the check fails.
 *
 * `entry` names the login screen that owns this area (defaults to the public
 * entry) so guests are never sent to a login screen for a different audience.
 *
 * Returns the server-resolved identity so a layout can use it if needed.
 */
export async function requireServerPageRole(
  allow: Role[],
  entry: AuthEntryKey = "public",
  options: { allowPendingPasswordChange?: boolean } = {}
): Promise<AuthorizedPageUser> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  if (!token) {
    // The edge proxy normally captures `?next=` before this runs. This branch
    // is the DB-backed fallback when a request reaches the server component.
    redirect(await entryLoginUrl(entry));
  }

  const sessionUser = await validateSession(token);
  if (!sessionUser) {
    redirect(await entryLoginUrl(entry));
  }

  const role = sessionUser.role as Role;
  if (!allow.includes(role)) {
    redirect(homeForRole(role));
  }

  // A password issued by a super admin (or expired by policy) must be replaced
  // before the panel is usable. This is the server-side enforcement of
  // `users.must_change_password`; the login response only *points* here, it
  // does not enforce anything on its own.
  // Only organizational accounts can carry a platform-issued password; public
  // accounts never do, so they do not pay for the extra query.
  if (!options.allowPendingPasswordChange && isStaffRole(role)) {
    const pendingChange = await hasPendingPasswordChange(sessionUser.id);
    if (pendingChange) redirect(PASSWORD_CHANGE_PATH);
  }

  return { id: sessionUser.id, role };
}

/** Any authenticated user (all roles except guest). */
export const ANY_AUTHENTICATED_ROLES: Role[] = [
  "client",
  "specialist",
  "moderator",
  "support_agent",
  "financial_manager",
  "admin",
  "super_admin",
];

/**
 * Require the caller to hold at least one of `permissionKeys` (or the "*"
 * wildcard). Uses the SAME DB permission resolver as the API routes, so a page
 * can never grant what the API would reject. Redirects to the role home when
 * the permission is absent.
 */
export async function requireServerPagePermission(
  permissionKeys: string[],
  entry: AuthEntryKey = "public"
): Promise<AuthorizedPageUser> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  if (!token) redirect(await entryLoginUrl(entry));

  const sessionUser = await validateSession(token);
  if (!sessionUser) redirect(await entryLoginUrl(entry));

  const [user] = await db
    .select({ id: users.id, role: users.role })
    .from(users)
    .where(eq(users.id, sessionUser.id))
    .limit(1);
  if (!user) redirect(await entryLoginUrl(entry));

  const role = user.role as Role;
  const permissions = await resolvePermissionsForUser(user);
  const allowed =
    permissions.includes("*") ||
    permissionKeys.some((k) => permissions.includes(k));
  if (!allowed) redirect(homeForRole(role));

  return { id: user.id, role };
}
