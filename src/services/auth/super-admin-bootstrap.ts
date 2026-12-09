// ─── KARIXO SUPER-ADMIN BOOTSTRAP (ENV-DEFINED CREDENTIALS) ─────────────────
// The first (and break-glass) organizational account is defined ONLY by the
// deployment environment — never seeded in code, never created by a public
// endpoint, never stored in this repository.
//
//   SUPER_ADMIN_USERNAME      (required) canonical username, e.g. "karixo-root"
//   SUPER_ADMIN_PASSWORD_HASH (preferred) a scrypt verifier produced by
//                             `node scripts/hash-password.mjs`
//   SUPER_ADMIN_PASSWORD      (alternative) plaintext in the host's env; it is
//                             hashed on the first request and never stored
//   SUPER_ADMIN_PHONE         (optional) recovery/contact phone; generated
//                             placeholder when absent (the credential is the
//                             username + password, the phone is NOT a login path)
//   SUPER_ADMIN_FIRST_NAME / SUPER_ADMIN_LAST_NAME (optional, UI only)
//
// Guarantees:
//   • Idempotent: any number of instances may run it concurrently; the row is
//     upserted under a Postgres advisory lock, so exactly one account exists.
//   • Fail-closed: if the env pair is missing, staff login still works for
//     already-provisioned accounts — nothing is created and nothing is guessed.
//   • Never logs or returns the password.
//   • Always re-asserts role/isActive/isVerified, so a half-broken row cannot
//     keep a demoted account alive.
//
// ⚠️  Node runtime only (`node:crypto` via the password module).

import { safeServiceErrorCode } from "@/core/observability/error-code";
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { systemUsers, users, roles } from "@/db/schema";
import { ensureAuthSchema } from "@/db/ensure-auth-schema";
import { hashPassword } from "@/core/security/password";
import { signedAuthTxCall } from "@/services/auth/signed-auth-db";
import {
  SUPER_ADMIN_ENV_KEYS,
  readSuperAdminEnv,
} from "@/core/auth/super-admin-env";

// Re-exported so callers keep a single import site for the env contract.
export {
  SUPER_ADMIN_ENV_KEYS,
  readSuperAdminEnv,
  superAdminConfigured,
  type SuperAdminEnvConfig,
} from "@/core/auth/super-admin-env";

export interface BootstrapOutcome {
  status: "created" | "updated" | "unchanged" | "not_configured" | "failed";
  userId?: string;
  message?: string;
}

let inFlight: Promise<BootstrapOutcome> | null = null;

/**
 * Upsert the environment-defined super admin. Cached per instance so the
 * (comparatively expensive) scrypt hash runs at most once per process.
 */
export async function ensureSuperAdminFromEnv(): Promise<BootstrapOutcome> {
  if (!inFlight) {
    inFlight = runBootstrap().catch((err) => {
      // Allow a retry on the next request instead of caching a failure.
      inFlight = null;
      const code = safeServiceErrorCode(err);
      console.error("[super-admin-bootstrap] failed", { code });
      return { status: "failed" as const, message: code };
    });
  }
  return inFlight;
}

/** Test/ops hook: forget the cached outcome (e.g. after rotating the secret). */
export function resetSuperAdminBootstrapCache(): void {
  inFlight = null;
}

async function runBootstrap(): Promise<BootstrapOutcome> {
  const config = readSuperAdminEnv();
  if (!config.configured) {
    // Not an error: deployments that provision staff through the panel do not
    // need an env account. Logged once per instance, without any secret.
    console.warn(`[super-admin-bootstrap] skipped — ${config.problem}`);
    return { status: "not_configured", message: config.problem };
  }

  await ensureAuthSchema();

  // A hash from the environment is authoritative and used verbatim. A plaintext
  // secret is hashed here — the plaintext itself is never written anywhere.
  const passwordHash =
    config.credentialSource === "hash"
      ? (process.env[SUPER_ADMIN_ENV_KEYS.passwordHash] as string).trim()
      : await hashPassword(process.env[SUPER_ADMIN_ENV_KEYS.password] as string);

  // Deterministic placeholder phone for the rare deployment without one. It is
  // never a login path (staff login only accepts usernames); it exists only to
  // satisfy the NOT NULL/unique constraint without inventing a real number.
  const placeholderPhone = `000000${String(Math.abs(hashString(config.username)) % 10000).padStart(4, "0")}`;
  const phone = (config.phone ?? placeholderPhone).slice(0, 15);

  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('karixo_super_admin_env_bootstrap'))`);

    const now = new Date();

    const [byUsername] = await tx
      .select({ id: users.id, firstName: users.firstName, lastName: users.lastName })
      .from(users)
      .where(eq(users.username, config.username))
      .limit(1);

    let target = byUsername ?? null;

    if (!target) {
      // Adopt the oldest existing super_admin row (legacy bootstrap / manual
      // creation) instead of creating a second privileged identity.
      const [oldest] = await tx
        .select({ id: users.id, firstName: users.firstName, lastName: users.lastName })
        .from(users)
        .where(eq(users.role, "super_admin"))
        .orderBy(users.createdAt)
        .limit(1);
      target = oldest ?? null;
    }

    let status: BootstrapOutcome["status"] = "unchanged";
    let userId: string;

    if (!target) {
      userId = `usr_sa_${randomUUID()}`;
      await tx.insert(users).values({
        id: userId,
        phone,
        username: config.username,
        firstName: config.firstName,
        lastName: config.lastName,
        role: "super_admin",
        isActive: true,
        isVerified: true,
        mustChangePassword: false,
        acceptedTerms: true,
        phoneVerifiedAt: now,
        createdAt: now,
        updatedAt: now,
      });
      status = "created";
    } else {
      userId = target.id;
      const patch: Partial<typeof users.$inferInsert> = {
        username: config.username,
        role: "super_admin",
        isActive: true,
        isVerified: true,
        suspendedAt: null,
        deletedAt: null,
        updatedAt: now,
        firstName: target.firstName || config.firstName,
        lastName: target.lastName || config.lastName,
      };

      await tx.update(users).set(patch).where(eq(users.id, userId));
      status = Object.keys(patch).length > 3 ? "updated" : "unchanged";
    }

    const updatedAtMs = now.getTime();
    await signedAuthTxCall(tx,
      (xid, nonce) => `karixo.auth.staff.store.v1|${xid}|${nonce}|${userId}|${passwordHash}|${updatedAtMs}`,
      (xid, nonce, signature) => sql`SELECT public.karixo_auth_staff_store_verifier(${userId},${passwordHash},${updatedAtMs}::bigint,${xid}::bigint,${nonce}::uuid,${signature})`,
    );

    // ── Organizational profile row (best effort) ──────────────────────────
    // `system_users` powers the admin panel + audit trail. It must point at the
    // same identity so panel actions (suspend / disable) hit the real account.
    try {
      const [roleRow] = await tx
        .select({ id: roles.id })
        .from(roles)
        .where(eq(roles.key, "super_admin"))
        .limit(1);

      if (roleRow) {
        const [existingProfile] = await tx
          .select({ id: systemUsers.id })
          .from(systemUsers)
          .where(eq(systemUsers.userId, userId))
          .limit(1);

        if (existingProfile) {
          await tx
            .update(systemUsers)
            .set({ roleId: roleRow.id, isActive: true, status: "active", updatedAt: now })
            .where(eq(systemUsers.id, existingProfile.id));
        } else {
          await tx
            .insert(systemUsers)
            .values({
              userId,
              phone,
              firstName: config.firstName,
              lastName: config.lastName,
              roleId: roleRow.id,
              isActive: true,
              status: "active",
              createdAt: now,
              updatedAt: now,
            })
            .onConflictDoNothing();
        }
      }
    } catch (err) {
      console.warn(
        "[super-admin-bootstrap] profile row not synchronised:",
        { code: safeServiceErrorCode(err) }
      );
    }

    console.log(
      `[super-admin-bootstrap] ${status} super admin (credential: ${config.credentialSource})`
    );

    return { status, userId };
  });
}

/** Tiny non-cryptographic hash — only used to derive a placeholder phone. */
function hashString(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i++) {
    hash = (hash * 31 + value.charCodeAt(i)) | 0;
  }
  return hash;
}
