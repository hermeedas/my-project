// ─── KARIXO STAFF PROVISIONING (ADMIN PANEL) ───────────────────────────────
// Creates, renames, suspends and re-credentials organizational accounts.
//
// The platform has exactly ONE authentication subject: the `users` row (sessions
// are keyed to `users.id`). `system_users` is the *organizational profile* the
// panel lists and audits. A staff member therefore always exists as a pair, and
// every mutation here writes through to both rows inside a single transaction so
// the panel and the login can never disagree.
//
// Guards enforced here (not in the UI):
//   • a public account (client/specialist) can never be promoted by creating a
//     staff profile with its phone — that would be an escalation path;
//   • `super_admin` cannot be created or re-roled from the panel: it exists only
//     through the deployment environment (see super-admin-bootstrap.ts);
//   • the caller may not grant a role above their own, and only a super_admin
//     may touch an `admin` account;
//   • usernames are canonical, unique and policy-checked;
//   • passwords are validated with the same policy as the login and stored as
//     scrypt verifiers only.
//
// ⚠️  Node runtime only (password hashing).

import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { roles, systemUsers, users } from "@/db/schema";
import { ensureAuthSchema } from "@/db/ensure-auth-schema";
import { isStaffRole } from "@/core/security/accountStatus";
import {
  isUsernameTaken,
  prepareStaffCredential,
} from "@/services/auth/staff-auth-service";
import { checkPassword } from "@/core/auth/staff-credentials";
import { hashPassword } from "@/core/security/password";
import { signedAuthCall, signedAuthTxCall } from "@/services/auth/signed-auth-db";

/** Privilege ranking used to stop horizontal/vertical escalation in the panel. */
const ROLE_RANK: Record<string, number> = {
  support_agent: 1,
  moderator: 2,
  financial_manager: 3,
  admin: 4,
  super_admin: 5,
};

function fail(status: number, code: string, message: string, details?: string[]) {
  return { ok: false as const, status, code, message, details };
}

async function storeStaffVerifier(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], userId: string, passwordHash: string, updatedAt: Date): Promise<void> {
  const updatedAtMs = updatedAt.getTime();
  await signedAuthTxCall(tx,
    (xid, nonce) => `karixo.auth.staff.store.v1|${xid}|${nonce}|${userId}|${passwordHash}|${updatedAtMs}`,
    (xid, nonce, signature) => sql`SELECT public.karixo_auth_staff_store_verifier(${userId},${passwordHash},${updatedAtMs}::bigint,${xid}::bigint,${nonce}::uuid,${signature})`,
  );
}

/**
 * True when `actorRole` may grant/manage `targetRole`.
 *
 * super_admin is never assignable from the panel. `admin` may only be granted
 * by a super_admin. Everything else is available to any caller that already
 * passed the `staff.manage` permission check.
 */
export function canManageRole(actorRole: string, targetRole: string): boolean {
  if (targetRole === "super_admin") return false;
  if (!isStaffRole(targetRole)) return false;
  if (actorRole === "super_admin") return true;
  if (targetRole === "admin") return false;
  return (ROLE_RANK[actorRole] ?? 0) > (ROLE_RANK[targetRole] ?? 99);
}

export interface CreateStaffInput {
  firstName: string;
  lastName: string;
  phone: string;
  email?: string | null;
  roleId: string;
  username: string;
  password: string;
  mustChangePassword?: boolean;
  actorRole: string;
  actorUserId: string;
}

export interface CreatedStaff {
  systemUserId: string;
  userId: string;
  username: string;
  roleKey: string;
}

/**
 * Creates the `users` identity + the `system_users` profile atomically.
 * Returns a discriminated result instead of throwing so the route can map it
 * to the right HTTP status without guessing.
 */
export async function createStaffMember(
  input: CreateStaffInput
): Promise<{ ok: true; staff: CreatedStaff } | { ok: false; status: number; code: string; message: string; details?: string[] }> {
  await ensureAuthSchema();

  const [role] = await db.select().from(roles).where(eq(roles.id, input.roleId)).limit(1);
  if (!role) {
    return fail(400, "VALIDATION_ERROR", "نقش انتخاب شده معتبر نیست");
  }
  if (!isStaffRole(role.key)) {
    return fail(400, "VALIDATION_ERROR", "فقط نقش‌های سازمانی قابل تخصیص هستند");
  }
  if (role.key === "super_admin") {
    return fail(
      403,
      "FORBIDDEN",
      "حساب مدیر ارشد از طریق متغیرهای محیطی ساخته می‌شود و از این پنل قابل ایجاد نیست"
    );
  }
  if (!canManageRole(input.actorRole, role.key)) {
    return fail(403, "FORBIDDEN", "شما مجاز به ایجاد حسابی با این نقش نیستید");
  }

  const credential = await prepareStaffCredential({
    username: input.username,
    password: input.password,
    firstName: input.firstName,
    lastName: input.lastName,
  });
  if (!credential.ok) {
    return fail(
      400,
      credential.field === "username" ? "INVALID_USERNAME" : "WEAK_PASSWORD",
      credential.message,
      credential.details
    );
  }

  if (await isUsernameTaken(credential.username)) {
    return fail(409, "USERNAME_TAKEN", "این نام کاربری قبلاً استفاده شده است");
  }

  const phone = input.phone.replace(/[\s\-()]+/g, "");

  // The break-glass super admin's contact phone belongs to that identity even
  // before it has a username, so it can never be claimed by provisioning.
  const protectedPhone = (process.env.SUPER_ADMIN_PHONE ?? "").replace(/[\s\-()]+/g, "");
  if (protectedPhone && protectedPhone === phone) {
    return fail(403, "PROTECTED_ACCOUNT", "این شماره متعلق به حساب مدیر ارشد است");
  }

  try {
    const created = await db.transaction(async (tx) => {
      // Phone reuse rules. `users.phone` is unique, and a public account must
      // never be silently turned into a staff identity.
      const [existingIdentity] = await tx
        .select({ id: users.id, role: users.role, username: users.username, email: users.email })
        .from(users)
        .where(eq(users.phone, phone))
        .limit(1);
      if (existingIdentity) {
        if (!isStaffRole(existingIdentity.role)) {
          throw Object.assign(new Error("PHONE_BELONGS_TO_PUBLIC_ACCOUNT"), { code: "PHONE_TAKEN" });
        }
        if (existingIdentity.username) {
          throw Object.assign(new Error("PHONE_ALREADY_STAFF"), { code: "PHONE_TAKEN" });
        }
        // A phone match must never let a caller "adopt" an identity that
        // already carries more privilege than they may hand out. Without this,
        // creating a lower-role profile for an unverified super-admin phone
        // would rewrite that identity's role and take the account over.
        if (existingIdentity.role === "super_admin") {
          throw Object.assign(new Error("PROTECTED_ACCOUNT"), { code: "PROTECTED_ACCOUNT" });
        }
        if (!canManageRole(input.actorRole, existingIdentity.role)) {
          throw Object.assign(new Error("TARGET_OUTRANKS_ACTOR"), { code: "PROTECTED_ACCOUNT" });
        }
      }

      const now = new Date();
      const userId = existingIdentity?.id ?? `usr_staff_${randomUUID()}`;

      if (existingIdentity) {
        await tx
          .update(users)
          .set({
            username: credential.username,
            role: role.key as typeof users.$inferInsert.role,
            firstName: input.firstName,
            lastName: input.lastName,
            email: input.email ?? existingIdentity.email,
            isActive: true,
            isVerified: true,
            mustChangePassword: input.mustChangePassword ?? true,
            deletedAt: null,
            suspendedAt: null,
            updatedAt: now,
          })
          .where(eq(users.id, userId));
      } else {
        await tx.insert(users).values({
          id: userId,
          phone,
          username: credential.username,
          firstName: input.firstName,
          lastName: input.lastName,
          email: input.email ?? null,
          role: role.key as typeof users.$inferInsert.role,
          isActive: true,
          isVerified: true,
          mustChangePassword: input.mustChangePassword ?? true,
          acceptedTerms: true,
          createdAt: now,
          updatedAt: now,
        });
      }
      await storeStaffVerifier(tx, userId, credential.passwordHash, now);

      // Adopt a legacy/unlinked profile row with the same phone instead of
      // failing on the unique constraint (older deployments seeded rows that
      // never had a login identity).
      const [existingProfile] = await tx
        .select({
          id: systemUsers.id,
          userId: systemUsers.userId,
          roleKey: roles.key,
        })
        .from(systemUsers)
        .leftJoin(roles, eq(roles.id, systemUsers.roleId))
        .where(eq(systemUsers.phone, phone))
        .limit(1);

      let systemUserId: string;
      if (existingProfile) {
        if (existingProfile.userId && existingProfile.userId !== userId) {
          throw Object.assign(new Error("PROFILE_LINKED_ELSEWHERE"), { code: "PHONE_TAKEN" });
        }
        // Same rule for an unlinked legacy profile: adopting it must not
        // overwrite a role the caller is not allowed to manage.
        if (existingProfile.roleKey === "super_admin") {
          throw Object.assign(new Error("PROTECTED_PROFILE"), { code: "PROTECTED_ACCOUNT" });
        }
        if (existingProfile.roleKey && !canManageRole(input.actorRole, existingProfile.roleKey)) {
          throw Object.assign(new Error("PROFILE_OUTRANKS_ACTOR"), { code: "PROTECTED_ACCOUNT" });
        }
        systemUserId = existingProfile.id;
        await tx
          .update(systemUsers)
          .set({
            userId,
            firstName: input.firstName,
            lastName: input.lastName,
            email: input.email ?? null,
            roleId: role.id,
            isActive: true,
            status: "active",
            suspendedAt: null,
            suspendedReason: null,
            deletedAt: null,
            mustResetPassword: input.mustChangePassword ?? true,
            updatedAt: now,
          })
          .where(eq(systemUsers.id, systemUserId));
      } else {
        const [inserted] = await tx
          .insert(systemUsers)
          .values({
            userId,
            phone,
            firstName: input.firstName,
            lastName: input.lastName,
            email: input.email ?? null,
            roleId: role.id,
            isActive: true,
            status: "active",
            mustResetPassword: input.mustChangePassword ?? true,
            createdBy: null,
            createdAt: now,
            updatedAt: now,
          })
          .returning({ id: systemUsers.id });
        systemUserId = inserted.id;
      }

      return { userId, systemUserId, username: credential.username, roleKey: role.key };
    });

    return { ok: true, staff: created };
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === "PHONE_TAKEN") {
      return fail(
        409,
        "PHONE_TAKEN",
        "این شماره موبایل قبلاً در سامانه ثبت شده است و قابل استفاده برای حساب سازمانی جدید نیست"
      );
    }
    if (code === "PROTECTED_ACCOUNT") {
      return fail(
        403,
        "PROTECTED_ACCOUNT",
        "این شماره یا پروفایل متعلق به حسابی با سطح دسترسی بالاتر است و از این مسیر قابل تخصیص نیست"
      );
    }
    if (code === "23505") {
      // Unique violation raced with a concurrent create.
      return fail(409, "DUPLICATE", "این نام کاربری یا شماره موبایل قبلاً ثبت شده است");
    }
    console.error(
      "[staff-provisioning] create failed",
      err instanceof Error ? `${err.name}: ${err.message}` : err
    );
    return fail(500, "STAFF_ERROR", "خطا در ایجاد حساب سازمانی");
  }
}

export interface StaffTarget {
  /** `system_users.id` */
  systemUserId: string;
  /** linked `users.id`, when the profile has an identity */
  userId: string | null;
  roleKey: string;
  /** login username of the linked identity, when present */
  username: string | null;
  firstName: string;
  lastName: string;
}

/**
 * Loads a staff profile and enforces "may this caller touch it?".
 * The env-defined super admin is immutable from the panel.
 */
export async function loadManageableStaff(
  systemUserId: string,
  actorRole: string
): Promise<{ ok: true; target: StaffTarget } | { ok: false; status: number; code: string; message: string }> {
  const [row] = await db
    .select({
      systemUserId: systemUsers.id,
      userId: systemUsers.userId,
      roleId: systemUsers.roleId,
      firstName: systemUsers.firstName,
      lastName: systemUsers.lastName,
      deletedAt: systemUsers.deletedAt,
      username: users.username,
      identityRole: users.role,
      isActive: systemUsers.isActive,
    })
    .from(systemUsers)
    .leftJoin(users, eq(users.id, systemUsers.userId))
    .where(eq(systemUsers.id, systemUserId))
    .limit(1);

  if (!row) {
    return { ok: false, status: 404, code: "NOT_FOUND", message: "کارمند یافت نشد" };
  }

  const [role] = await db.select().from(roles).where(eq(roles.id, row.roleId)).limit(1);
  const profileRoleKey = role?.key ?? "";
  const identityRoleKey = row.userId ? row.identityRole ?? "" : "";

  // The permission a session actually receives comes from `users.role`, so a
  // stale `system_users.roleId` must never be allowed to make a privileged
  // identity look ordinary. Fail closed on drift and let provisioning repair it.
  if (identityRoleKey && identityRoleKey !== profileRoleKey) {
    return {
      ok: false,
      status: 409,
      code: "ROLE_DRIFT",
      message: "نقش پروفایل سازمانی با نقش حساب ورودی هم‌خوان نیست؛ ابتدا آن را اصلاح کنید",
    };
  }
  const roleKey = identityRoleKey || profileRoleKey;

  const envSuperAdmin = (process.env.SUPER_ADMIN_USERNAME ?? "").trim().toLowerCase();
  if (
    roleKey === "super_admin" ||
    profileRoleKey === "super_admin" ||
    (row.username && envSuperAdmin && row.username === envSuperAdmin)
  ) {
    return {
      ok: false,
      status: 403,
      code: "PROTECTED_ACCOUNT",
      message: "حساب مدیر ارشد فقط از طریق متغیرهای محیطی مدیریت می‌شود",
    };
  }

  if (!canManageRole(actorRole, roleKey)) {
    return {
      ok: false,
      status: 403,
      code: "FORBIDDEN",
      message: "شما مجاز به مدیریت این حساب نیستید",
    };
  }

  return {
    ok: true,
    target: {
      systemUserId: row.systemUserId,
      userId: row.userId,
      roleKey,
      username: row.username ?? null,
      firstName: row.firstName,
      lastName: row.lastName,
    },
  };
}

export interface SetPasswordResult {
  ok: boolean;
  status?: number;
  code?: string;
  message?: string;
  details?: string[];
}

/** Validates + stores a new password for an existing staff identity. */
export async function setStaffPassword(input: {
  target: StaffTarget;
  password: string;
  mustChangePassword: boolean;
}): Promise<SetPasswordResult> {
  if (!input.target.userId) {
    return {
      ok: false,
      status: 400,
      code: "NO_IDENTITY",
      message: "این حساب ورودی ندارد؛ ابتدا آن را با نام کاربری و رمز عبور بسازید",
    };
  }

  const [identity] = await db
    .select({ username: users.username })
    .from(users)
    .where(eq(users.id, input.target.userId))
    .limit(1);

  const policy = checkPassword(input.password, {
    username: identity?.username ?? undefined,
    firstName: input.target.firstName,
    lastName: input.target.lastName,
  });
  if (!policy.ok) {
    return {
      ok: false,
      status: 400,
      code: "WEAK_PASSWORD",
      message: policy.errors[0] ?? "رمز عبور به‌اندازه کافی قوی نیست",
      details: policy.errors,
    };
  }

  const passwordHash = await hashPassword(input.password);
  const now = new Date();

  await db.transaction(async (tx) => {
    await tx
      .update(users)
      .set({
        mustChangePassword: input.mustChangePassword,
        updatedAt: now,
      })
      .where(eq(users.id, input.target.userId as string));
    await storeStaffVerifier(tx, input.target.userId as string, passwordHash, now);

    await tx
      .update(systemUsers)
      .set({
        mustResetPassword: input.mustChangePassword,
        forcedLogoutAt: now,
        updatedAt: now,
      })
      .where(eq(systemUsers.id, input.target.systemUserId));
  });

  return { ok: true };
}

/** Clears the durable lockout on the linked identity. */
export async function unlockStaffIdentity(userId: string | null): Promise<boolean> {
  if (!userId) return false;
  await signedAuthCall(
    (xid, nonce) => `karixo.auth.staff.unlock.v1|${xid}|${nonce}|${userId}`,
    (xid, nonce, signature) => sql`SELECT public.karixo_auth_staff_unlock(${userId},${xid}::bigint,${nonce}::uuid,${signature})`,
  );
  return true;
}

/** Mirrors a panel status change onto the identity so login honours it at once. */
export async function syncStaffIdentity(input: {
  userId: string | null;
  isActive?: boolean;
  suspended?: boolean;
  roleKey?: string;
  firstName?: string;
  lastName?: string;
  email?: string | null;
}): Promise<void> {
  if (!input.userId) return;

  const patch: Partial<typeof users.$inferInsert> = { updatedAt: new Date() };
  if (typeof input.isActive === "boolean") patch.isActive = input.isActive;
  if (input.suspended === true) {
    patch.suspendedAt = new Date();
    patch.isActive = false;
  } else if (input.suspended === false) {
    patch.suspendedAt = null;
  }
  if (input.roleKey && isStaffRole(input.roleKey)) {
    patch.role = input.roleKey as typeof users.$inferInsert.role;
  }
  if (input.firstName) patch.firstName = input.firstName;
  if (input.lastName) patch.lastName = input.lastName;
  if (input.email !== undefined) patch.email = input.email;

  await db.update(users).set(patch).where(eq(users.id, input.userId));
}

/**
 * Frees an identity on soft delete: the username becomes available again, the
 * account can never authenticate, and the audit trail keeps the old name.
 */
export async function retireStaffIdentity(userId: string | null): Promise<void> {
  if (!userId) return;
  await db.transaction(async (tx) => {
    await tx.update(users).set({ username: null, isActive: false, deletedAt: new Date(), updatedAt: new Date() }).where(eq(users.id, userId));
    await signedAuthTxCall(tx,
      (xid, nonce) => `karixo.auth.staff.clear.v1|${xid}|${nonce}|${userId}`,
      (xid, nonce, signature) => sql`SELECT public.karixo_auth_staff_clear_verifier(${userId},${xid}::bigint,${nonce}::uuid,${signature})`,
    );
  });
}

/** Username availability for the panel's live validation. */
export async function usernameAvailable(username: string): Promise<boolean> {
  const taken = await isUsernameTaken(username);
  return !taken;
}
