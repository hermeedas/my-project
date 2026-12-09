// Functional regressions for the boundary between public OTP accounts and
// privileged staff identities. This suite creates only unique synthetic rows;
// run it through the disposable candidate PostgreSQL harness.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { adminActivityLogs, roles, sessions, specialistProfiles, systemUsers, userAuthCredentials, users } from "@/db/schema";
import { otpChallenges } from "@/db/otp-schema";
import { authStepUps } from "@/db/stepup-schema";
import { createSession, hashToken, validateSession } from "@/app/api/_lib/session-manager";
import { logAdminAction } from "@/app/api/_lib/audit";
import { consumeRateLimit } from "@/core/security/rateLimiter";
import { PATCH as patchUser } from "@/app/api/admin/users/[id]/route";
import { PATCH as patchStaff } from "@/app/api/admin/system-users/[id]/route";
import { POST as requestOtp } from "@/app/api/auth/otp/request/route";
import { POST as verifyOtp } from "@/app/api/auth/otp/verify/route";
import { CURRENT_TERMS_VERSION } from "@/core/legal/terms";
import { createStaffMember, loadManageableStaff } from "@/services/auth/staff-provisioning";
import { recordBoundStepUp } from "@/services/auth/step-up-service";
import { injectSyntheticOtp, restoreSyntheticOtp, syntheticPhone } from "./helpers/synthetic-otp";

function req(body: unknown, token?: string) {
  return {
    method: "PATCH",
    url: "http://localhost/api/fixture",
    nextUrl: new URL("http://localhost/api/fixture"),
    headers: { get: () => null },
    cookies: { get: (name: string) => name === "karixo_session" && token ? { value: token } : undefined },
    json: async () => body,
  } as never;
}
const params = (id: string) => ({ params: Promise.resolve({ id }) });

async function main() {
  const suffix = randomUUID().replace(/-/g, "").slice(0, 12);
  const id = (prefix: string) => `usr_boundary_${prefix}_${suffix}`;
  const ids = [id("admin"), id("super"), id("public"), id("moderator"), id("drift"), id("legacy"), id("otp")];
  const [adminId, superId, publicId, moderatorId, driftId, legacyId, otpId] = ids;
  const phones = Array.from({ length: 9 }, (_, i) => syntheticPhone(`09${String(21 + i)}`));
  const profileIds: string[] = [];
  const createdUserIds = [...ids];
  let passed = 0;
  let failed = 0;
  const check = async (name: string, fn: () => Promise<void>) => {
    try { await fn(); passed++; console.log(`✅ ${name}`); }
    catch (error) { failed++; console.error(`❌ ${name}`, error); }
  };
  const roleById = async (userId: string) => (await db.select().from(users).where(eq(users.id, userId)).limit(1))[0];
  const otp = injectSyntheticOtp();
  try {
    const knownRoles = await db.select({ id: roles.id, key: roles.key }).from(roles)
      .where(inArray(roles.key, ["moderator", "admin", "super_admin"]));
    const roleId = (key: string) => {
      const role = knownRoles.find((r) => r.key === key);
      assert.ok(role, `seeded ${key} role is required`);
      return role.id;
    };
    await db.insert(users).values([
      { id: adminId, phone: phones[0], role: "admin", isActive: true, isVerified: true },
      { id: superId, phone: phones[1], role: "super_admin", isActive: true, isVerified: true },
      { id: publicId, phone: phones[2], role: "client", isActive: true, isVerified: true },
      { id: moderatorId, phone: phones[3], username: `qa.mod.${suffix}`, role: "moderator", isActive: true, isVerified: true },
      // A stale lower-role profile must never authorize edits to the real admin identity.
      { id: driftId, phone: phones[4], username: `qa.drift.${suffix}`, role: "admin", isActive: true, isVerified: true },
      { id: legacyId, phone: phones[5], role: "super_admin", isActive: true, isVerified: true },
      { id: otpId, phone: phones[6], role: "super_admin", isActive: true, isVerified: false },
    ]);
    const profiles = await db.insert(systemUsers).values([
      { userId: moderatorId, phone: phones[3], firstName: "Fixture", lastName: "Moderator", roleId: roleId("moderator") },
      { userId: driftId, phone: phones[4], firstName: "Fixture", lastName: "Drift", roleId: roleId("moderator") },
      // A legacy unlinked privileged profile is protected as well.
      { userId: null, phone: phones[7], firstName: "Fixture", lastName: "Legacy", roleId: roleId("super_admin") },
    ]).returning({ id: systemUsers.id });
    profileIds.push(...profiles.map((p) => p.id));
    const [moderatorProfile, driftProfile, legacyProfile] = profiles;
    const adminSession = await createSession({ userId: adminId });
    const superSession = await createSession({ userId: superId });
    const publicSession = await createSession({ userId: publicId });
    const moderatorSession = await createSession({ userId: moderatorId });

    await check("public-account changes require fresh session-bound step-up", async () => {
      try {
        const response = await patchUser(req({ isActive: false }, adminSession.token), params(publicId));
        assert.equal(response.status, 403);
        assert.equal((await response.json()).error, "STEP_UP_REQUIRED");
        assert.equal((await roleById(publicId)).isActive, true);
      } finally {
        await db.update(users).set({ isActive: true, suspendedAt: null }).where(eq(users.id, publicId));
        await db.update(sessions).set({ revokedAt: null }).where(eq(sessions.tokenHash, hashToken(publicSession.token)));
      }
    });
    assert.equal(await recordBoundStepUp({ id: adminId, role: "admin", tokenHash: hashToken(adminSession.token) }, "totp"), true);
    assert.equal(await recordBoundStepUp({ id: superId, role: "super_admin", tokenHash: hashToken(superSession.token) }, "totp"), true);

    await check("public accounts cannot be promoted into staff through the public user editor", async () => {
      try {
        const response = await patchUser(req({ role: "admin" }, superSession.token), params(publicId));
        assert.equal(response.status, 403);
        assert.equal((await roleById(publicId)).role, "client");
      } finally {
        await db.update(users).set({ role: "client" }).where(eq(users.id, publicId));
        await db.update(sessions).set({ revokedAt: null }).where(eq(sessions.tokenHash, hashToken(publicSession.token)));
      }
    });

    await check("the generic editor cannot deverify the super admin", async () => {
      try {
        const response = await patchUser(req({ isVerified: false }, adminSession.token), params(superId));
        assert.equal(response.status, 403);
        assert.equal((await roleById(superId)).isVerified, true);
      } finally { await db.update(users).set({ isVerified: true }).where(eq(users.id, superId)); }
    });

    await check("the generic editor cannot demote a peer admin", async () => {
      try {
        const response = await patchUser(req({ role: "client" }, adminSession.token), params(driftId));
        assert.equal(response.status, 403);
        assert.equal((await roleById(driftId)).role, "admin");
      } finally { await db.update(users).set({ role: "admin" }).where(eq(users.id, driftId)); }
    });

    await check("fresh step-up still allows a public client to become a specialist and revokes old sessions", async () => {
      const response = await patchUser(req({ role: "specialist" }, adminSession.token), params(publicId));
      assert.equal(response.status, 200);
      assert.equal((await roleById(publicId)).role, "specialist");
      assert.equal(await validateSession(publicSession.token), null);
      assert.equal((await db.select({ id: specialistProfiles.id }).from(specialistProfiles).where(eq(specialistProfiles.userId, publicId))).length, 1);
    });

    await check("a stale low-role staff profile cannot authorize changes to its admin identity", async () => {
      const manageable = await loadManageableStaff(driftProfile.id, "admin");
      assert.equal(manageable.ok, false);
      const response = await patchStaff(req({ password: "Blue-Otter-Sings-42!", mustChangePassword: false }, adminSession.token), params(driftProfile.id));
      assert.ok([403, 409].includes(response.status), `unexpected status ${response.status}`);
      assert.equal((await db.select({ hash: userAuthCredentials.passwordHash }).from(userAuthCredentials).where(eq(userAuthCredentials.userId, driftId)))[0]?.hash ?? null, null);
    });

    await check("a rejected combined staff update leaves both roles and the existing session intact", async () => {
      try {
        const response = await patchStaff(req({ roleId: roleId("admin"), password: "weak" }, superSession.token), params(moderatorProfile.id));
        assert.equal(response.status, 400);
        assert.equal((await roleById(moderatorId)).role, "moderator");
        assert.equal((await db.select().from(systemUsers).where(eq(systemUsers.id, moderatorProfile.id)))[0].roleId, roleId("moderator"));
        assert.equal((await validateSession(moderatorSession.token))?.role, "moderator");
      } finally {
        await db.update(users).set({ role: "moderator" }).where(eq(users.id, moderatorId));
        await db.update(systemUsers).set({ roleId: roleId("moderator") }).where(eq(systemUsers.id, moderatorProfile.id));
      }
    });

    const provision = (phone: string, actorRole: string) => createStaffMember({
      firstName: "Fixture", lastName: "Person", phone, roleId: roleId("moderator"),
      username: `qa.new.${randomUUID().replace(/-/g, "").slice(0, 12)}`,
      password: "Blue-Otter-Sings-42!", actorRole, actorUserId: adminId,
    });
    await check("an admin cannot adopt a legacy super-admin identity by provisioning a lower role", async () => {
      const result = await provision(phones[5], "admin");
      if (result.ok) profileIds.push(result.staff.systemUserId);
      assert.equal(result.ok, false);
      assert.equal((await roleById(legacyId)).role, "super_admin");
      assert.equal((await roleById(legacyId)).username, null);
    });
    await check("an admin cannot adopt an unlinked super-admin profile", async () => {
      const result = await provision(phones[7], "admin");
      if (result.ok) createdUserIds.push(result.staff.userId);
      assert.equal(result.ok, false);
      assert.equal((await db.select().from(systemUsers).where(eq(systemUsers.id, legacyProfile.id)))[0].roleId, roleId("super_admin"));
    });
    await check("normal lower-role staff provisioning still succeeds", async () => {
      const result = await provision(phones[8], "admin");
      assert.equal(result.ok, true);
      if (result.ok) {
        createdUserIds.push(result.staff.userId);
        profileIds.push(result.staff.systemUserId);
        assert.equal((await roleById(result.staff.userId)).role, "moderator");
      }
    });

    await check("production never falls back to the process-local rate limiter", async () => {
      const env = process.env as Record<string, string | undefined>;
      const prevEnv = env.NODE_ENV;
      const prevBackend = env.RATE_LIMIT_BACKEND;
      try {
        env.NODE_ENV = "production";
        env.RATE_LIMIT_BACKEND = "memory";
        const result = await consumeRateLimit(`boundary_memory_${suffix}`, 5, 60_000);
        assert.equal(result.allowed, false);
      } finally {
        if (prevEnv === undefined) delete env.NODE_ENV;
        else env.NODE_ENV = prevEnv;
        if (prevBackend === undefined) delete env.RATE_LIMIT_BACKEND;
        else env.RATE_LIMIT_BACKEND = prevBackend;
      }
    });

    await check("an audit entry keeps the result the caller reported", async () => {
      const action = `boundary_audit_${suffix}`;
      await logAdminAction({
        actorId: adminId,
        action,
        module: "security",
        result: "failed",
      });
      const [row] = await db.select({ result: adminActivityLogs.result }).from(adminActivityLogs)
        .where(eq(adminActivityLogs.action, action)).limit(1);
      assert.equal(row?.result, "failed");
    });

    await check("a valid public registration OTP cannot rewrite an unverified staff identity", async () => {
      const requested = await requestOtp(req({ phone: phones[6], register: true }));
      assert.equal(requested.status, 200);
      const response = await verifyOtp(req({
        phone: phones[6], code: otp.getCode(phones[6]), register: true,
        firstName: "Fixture", lastName: "Person", role: "client",
        acceptedTerms: true, termsVersion: CURRENT_TERMS_VERSION,
      }));
      assert.equal(response.status, 403);
      assert.equal((await response.json()).error, "WRONG_ENTRY");
      assert.equal(response.cookies.get("karixo_session"), undefined);
      const row = await roleById(otpId);
      assert.equal(row.role, "super_admin");
      assert.equal(row.isVerified, false);
    });
  } finally {
    restoreSyntheticOtp(otp.mock);
    await db.delete(otpChallenges).where(inArray(otpChallenges.phone, phones)).catch(() => {});
    await db.delete(adminActivityLogs).where(inArray(adminActivityLogs.systemUserId, createdUserIds)).catch(() => {});
    await db.delete(authStepUps).where(inArray(authStepUps.userId, createdUserIds)).catch(() => {});
    await db.delete(sessions).where(inArray(sessions.userId, createdUserIds)).catch(() => {});
    await db.delete(systemUsers).where(inArray(systemUsers.id, profileIds)).catch(() => {});
    await db.delete(specialistProfiles).where(inArray(specialistProfiles.userId, createdUserIds)).catch(() => {});
    await db.delete(users).where(inArray(users.id, createdUserIds)).catch(() => {});
  }
  console.log(`\nSecurity role boundaries: ${passed} passed, ${failed} failed`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
