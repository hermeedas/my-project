// ─── KARIXO RBAC TAMPER TESTS ─────────────────────────────────────────────
// Functional checks that the admin user PATCH route refuses privilege
// escalation and status tampering:
//   - every mutation needs a fresh, session-bound second factor
//   - no caller can grant an ORGANIZATIONAL role from the general user editor
//     (that path belongs to /api/admin/system-users and its hierarchy rules)
//   - a non-platform-admin cannot mutate users at all
//   - a staff identity cannot be edited from this editor
//   - the platform admin cannot deactivate themselves
//   - a forged cross-site origin is refused before any DB work
//   - a forged session (injected role) is refused
// Fixtures are isolated and deleted in a finally block. Requires DATABASE_URL.

import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { users, sessions } from "@/db/schema";
import { authStepUps } from "@/db/stepup-schema";
import { createSession, hashToken } from "@/app/api/_lib/session-manager";
import { recordBoundStepUp } from "@/services/auth/step-up-service";
import { PATCH } from "@/app/api/admin/users/[id]/route";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, extra?: unknown) {
  if (ok) { passed++; console.log(`✅ ${name}`); }
  else { failed++; console.log(`❌ ${name}`, extra ?? ""); }
}

const stamp = Date.now().toString(36);
const adminId = `usr_tamper_admin_${stamp}`;
const superAdminId = `usr_tamper_super_${stamp}`;
const targetId = `usr_tamper_target_${stamp}`;
const modId = `usr_tamper_mod_${stamp}`;
const adminPhone = `0920${String(Date.now() % 10_000_000).padStart(7, "0")}`;
const superPhone = `0921${String(Date.now() % 10_000_000).padStart(7, "0")}`;
const targetPhone = `0922${String(Date.now() % 10_000_000).padStart(7, "0")}`;
const modPhone = `0923${String(Date.now() % 10_000_000).padStart(7, "0")}`;

async function createUser(id: string, phone: string, role: string) {
  await db.insert(users).values({
    id, phone, role: role as never, isActive: true, isVerified: true,
  }).onConflictDoNothing();
}

function fakeReq(body: unknown, token?: string, headers: Record<string, string> = {}) {
  return {
    json: async () => body,
    text: async () => JSON.stringify(body),
    method: "PATCH",
    headers: {
      get: (name: string) => headers[name.toLowerCase()] ?? null,
    },
    cookies: {
      get: (name: string) =>
        name === "karixo_session" && token ? { value: token } : undefined,
    },
    nextUrl: new URL("http://localhost/api"),
    url: "http://localhost/api/admin/users/x",
  } as never;
}

async function roleOf(id: string): Promise<string | null> {
  const [row] = await db.select({ role: users.role }).from(users).where(eq(users.id, id)).limit(1);
  return row?.role ?? null;
}

async function isActiveOf(id: string): Promise<boolean | null> {
  const [row] = await db.select({ isActive: users.isActive }).from(users).where(eq(users.id, id)).limit(1);
  return row?.isActive ?? null;
}

async function main() {
  console.log("\n🔀 Karixo RBAC Tamper Tests");
  console.log("==================================================");

  if (!process.env.DATABASE_URL) {
    console.error("❌ DATABASE_URL is not set — this suite requires a real database.");
    process.exit(1);
  }

  try {
    await createUser(adminId, adminPhone, "admin");
    await createUser(superAdminId, superPhone, "super_admin");
    await createUser(targetId, targetPhone, "client");
    await createUser(modId, modPhone, "moderator");

    const adminSession = await createSession({ userId: adminId });
    const superSession = await createSession({ userId: superAdminId });
    const modSession = await createSession({ userId: modId });

    // ── 0. Nothing is mutable without a fresh session-bound second factor ──
    const withoutStepUp = await PATCH(
      fakeReq({ isVerified: false }, adminSession.token),
      { params: Promise.resolve({ id: targetId }) }
    );
    check(
      "mutation without fresh step-up is refused (403 STEP_UP_REQUIRED)",
      withoutStepUp.status === 403 && (await withoutStepUp.json()).error === "STEP_UP_REQUIRED",
      withoutStepUp.status
    );
    check("a refused step-up leaves the target untouched", (await roleOf(targetId)) === "client");

    for (const [id, session] of [
      [adminId, adminSession.token],
      [superAdminId, superSession.token],
    ] as const) {
      const recorded = await recordBoundStepUp(
        { id, role: id === superAdminId ? "super_admin" : "admin", tokenHash: hashToken(session) },
        "totp"
      );
      check(`fresh step-up recorded for ${id === superAdminId ? "super_admin" : "admin"}`, recorded);
    }

    // ── 1. No caller can grant an organizational role from this editor ──────
    const grantByAdmin = await PATCH(
      fakeReq({ role: "admin" }, adminSession.token),
      { params: Promise.resolve({ id: targetId }) }
    );
    check("admin granting admin role is refused (403)", grantByAdmin.status === 403, grantByAdmin.status);
    check("target role is UNCHANGED after a refused admin grant", (await roleOf(targetId)) === "client");

    const staffGrantAttempt = await PATCH(
      fakeReq({ role: "moderator" }, adminSession.token),
      { params: Promise.resolve({ id: targetId }) }
    );
    check("admin assigning a staff role is refused (403)", staffGrantAttempt.status === 403, staffGrantAttempt.status);
    check("target role unchanged after refused staff grant", (await roleOf(targetId)) === "client");

    // ── 2. The marketplace promotion this editor DOES own still works ───────
    const assignSpecialist = await PATCH(
      fakeReq({ role: "specialist" }, adminSession.token),
      { params: Promise.resolve({ id: targetId }) }
    );
    check("admin assigning the specialist role works (200)", assignSpecialist.status === 200, assignSpecialist.status);
    check("target role changed to specialist", (await roleOf(targetId)) === "specialist");
    const specialistProfile = await db.execute(
      sql`SELECT 1 FROM specialist_profiles WHERE user_id = ${targetId}`
    );
    check("specialist profile row was created", specialistProfile.rows.length === 1);

    // Restore fixture for the remaining cases.
    await db.execute(sql`DELETE FROM specialist_profiles WHERE user_id = ${targetId}`);
    await db.update(users).set({ role: "client" as never }).where(eq(users.id, targetId));

    // ── 3. Even a super_admin must use the staff panel for staff roles ──────
    const grantBySuper = await PATCH(
      fakeReq({ role: "admin" }, superSession.token),
      { params: Promise.resolve({ id: targetId }) }
    );
    check("super_admin staff grant is refused here (403)", grantBySuper.status === 403, grantBySuper.status);
    check("target role unchanged after refused super_admin staff grant", (await roleOf(targetId)) === "client");

    // ── 3b. A staff identity is not editable from the general user editor ───
    const staffTarget = await PATCH(
      fakeReq({ isVerified: false }, superSession.token),
      { params: Promise.resolve({ id: modId }) }
    );
    check(
      "editing a staff identity here is refused (403 STAFF_ACCOUNT)",
      staffTarget.status === 403 && (await staffTarget.json()).error === "STAFF_ACCOUNT",
      staffTarget.status
    );

    // ── 4. Moderator cannot mutate users at all ─────────────────────────────
    const modWrite = await PATCH(
      fakeReq({ role: "client" }, modSession.token),
      { params: Promise.resolve({ id: targetId }) }
    );
    check("moderator PATCH is refused (403)", modWrite.status === 403, modWrite.status);
    check("target role still client after moderator attempt", (await roleOf(targetId)) === "client");

    // ── 5. Self-lockout protection ──────────────────────────────────────────
    const selfDeactivate = await PATCH(
      fakeReq({ isActive: false }, adminSession.token),
      { params: Promise.resolve({ id: adminId }) }
    );
    check("admin deactivating themselves is refused (403)", selfDeactivate.status === 403, selfDeactivate.status);
    check("admin is still active after self-lockout attempt", (await isActiveOf(adminId)) === true);

    // ── 6. Forged cross-site origin is refused before any DB work ───────────
    const forgedOrigin = await PATCH(
      fakeReq({ role: "client" }, adminSession.token, {
        sec_fetch_site: "", // header name must be sec-fetch-site lowercased
        "sec-fetch-site": "cross-site",
        origin: "https://evil.example",
      }),
      { params: Promise.resolve({ id: targetId }) }
    );
    check("cross-site browser origin is refused (403 ORIGIN_FORBIDDEN)", forgedOrigin.status === 403, forgedOrigin.status);
    check("target role still client after forged-origin attempt", (await roleOf(targetId)) === "client");

    // ── 7. Session cookie with an injected/evile role is not trusted ────────
    const forgedToken = await createSession({ userId: adminId });
    const oldRole = await roleOf(adminId);
    await db.update(users).set({ role: "client" }).where(eq(users.id, adminId));
    const sameSessionAfterRoleChange = await PATCH(
      fakeReq({ isVerified: true }, forgedToken.token),
      { params: Promise.resolve({ id: adminId }) }
    );
    // The session is still valid as a session, but the caller is now a CLIENT —
    // platform-admin access must be refused (403), never silently granted.
    check(
      "role change mid-session invalidates platform-admin access (403)",
      sameSessionAfterRoleChange.status === 403,
      sameSessionAfterRoleChange.status
    );
    await db.update(users).set({ role: (oldRole ?? "admin") as never }).where(eq(users.id, adminId));

    // ── 8. No session at all ────────────────────────────────────────────────
    const noSession = await PATCH(
      fakeReq({ role: "client" }),
      { params: Promise.resolve({ id: targetId }) }
    );
    check("PATCH without a session is refused (401)", noSession.status === 401, noSession.status);
  } finally {
    for (const id of [adminId, superAdminId, targetId, modId]) {
      await db.delete(authStepUps).where(eq(authStepUps.userId, id)).catch(() => {});
      await db.delete(sessions).where(eq(sessions.userId, id)).catch(() => {});
      await db.delete(users).where(eq(users.id, id)).catch(() => {});
    }
  }

  console.log(`\nRBAC tamper suite: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error("❌ RBAC tamper suite crashed:", err);
  process.exit(1);
});
