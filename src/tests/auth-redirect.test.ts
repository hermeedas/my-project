// ─── KARIXO AUTHORITATIVE REDIRECT + SERVER PAGE GUARD (PHASE 1) ───────────
// Verifies the security slice before WebAuthn/step-up:
//   * pure destination resolver (role homes, role-safe `next`, onboarding)
//   * OTP verify returns an authoritative server-side `redirectPath`
//   * recovery verify returns an authoritative `redirectPath`
//   * the dev-login route is removed outright
//   * the legacy Bearer/localStorage token channel is removed server-side
//   * authHeaders() no longer reads/produces a token
//   * /api/admin/verification/review uses the permission matrix (not inline role)
//
// Requires DATABASE_URL (local PostgreSQL used by the other suites).

import { NextRequest } from "next/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { db } from "@/db";
import { users, sessions, specialistProfiles } from "@/db/schema";
import { otpChallenges } from "@/db/otp-schema";
import { eq, inArray } from "drizzle-orm";
import { resolvePostAuthDestination, canRoleAccessPath, homeForRole } from "@/core/auth/destination";
import { resolveAuthRedirectPath } from "@/app/api/_lib/auth-redirect";
import { createSession, getSessionToken } from "@/app/api/_lib/session-manager";
import { authHeaders, getStoredToken } from "@/components/auth/session";
import { existsSync } from "node:fs";
import { CURRENT_TERMS_VERSION } from "@/core/legal/terms";
import { POST as otpVerify } from "@/app/api/auth/otp/verify/route";
import { POST as otpRequest } from "@/app/api/auth/otp/request/route";
import { POST as recoveryVerify } from "@/app/api/auth/recovery/verify/route";
import { POST as verificationReview } from "@/app/api/admin/verification/review/route";
import { injectSyntheticOtp, restoreSyntheticOtp, syntheticPhone } from "./helpers/synthetic-otp";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, extra?: unknown) {
  if (ok) {
    passed++;
    console.log(`✅ ${name}`);
  } else {
    failed++;
    console.log(`❌ ${name}`, extra ?? "");
  }
}

function fakeReq(body: unknown, headers: Record<string, string> = {}, token?: string): any {
  return {
    json: async () => body,
    headers: {
      get: (name: string) => headers[name.toLowerCase()] ?? null,
    },
    cookies: {
      get: (name: string) =>
        name === "karixo_session" && token ? { value: token } : undefined,
    },
    nextUrl: new URL("http://localhost/api"),
  };
}

function phoneFromRole(role: string, seed: string): string {
  let hash = 0;
  for (const ch of `${role}:${seed}:${Date.now().toString(36)}`) {
    hash = (hash * 31 + ch.charCodeAt(0)) % 900_000_000;
  }
  return `09${String(100_000_000 + (hash % 900_000_000)).padStart(9, "0")}`;
}

async function main() {
  console.log("\n🔑 Karixo Authoritative Redirect & Server Guard (Phase 1)");
  console.log("==============================================================");

  if (!process.env.DATABASE_URL) {
    console.error("❌ DATABASE_URL is not set — this suite requires a real database.");
    process.exit(1);
  }

  // IDs created by THIS run only — recorded as they are inserted so the
  // cleanup in `finally` can target exactly the rows this run created and
  // nothing else (seeded dev accounts / curated rows are never touched).
  const createdUserIds: string[] = [];
  const createdPhones: string[] = [];
  let crashed = false;

  const { mock: otpMock, getCode } = injectSyntheticOtp();

  try {
    // ── 1. Pure destination resolver ───────────────────────────────────────
    check("client home", resolvePostAuthDestination({ role: "client" }) === "/client/dashboard");
    check("specialist home", resolvePostAuthDestination({ role: "specialist" }) === "/specialist/dashboard");
    check("client can resume public support after login", resolvePostAuthDestination({ role: "client", requestedPath: "/support" }) === "/support");
    check("support return path does not grant access to the desk", !canRoleAccessPath("client", "/support/desk/tickets"));
    check("public support does not allow arbitrary child redirects", !canRoleAccessPath("client", "/support/unknown"));
    check("support home", resolvePostAuthDestination({ role: "support_agent" }) === "/support/desk");
    check("finance home", resolvePostAuthDestination({ role: "financial_manager" }) === "/finance");
    check("moderator home", resolvePostAuthDestination({ role: "moderator" }) === "/moderator");
    check("admin home", resolvePostAuthDestination({ role: "admin" }) === "/admin/dashboard");
    check("super_admin home", resolvePostAuthDestination({ role: "super_admin" }) === "/super-admin");

    check(
      "registration specialist → services onboarding",
      resolvePostAuthDestination({ role: "specialist", isRegistration: true }) === "/specialist/services?onboarding=1"
    );
    check(
      "incomplete specialist → services onboarding",
      resolvePostAuthDestination({ role: "specialist", specialistOnboardingComplete: false }) === "/specialist/services?onboarding=1"
    );
    check(
      "complete specialist → dashboard",
      resolvePostAuthDestination({ role: "specialist", specialistOnboardingComplete: true }) === "/specialist/dashboard"
    );

    check("client CAN enter client path", canRoleAccessPath("client", "/client/dashboard"));
    check("client CANNOT enter admin path", !canRoleAccessPath("client", "/admin/dashboard"));
    check("support CANNOT enter finance path", !canRoleAccessPath("support_agent", "/finance"));
    check("financial_manager CAN enter finance path", canRoleAccessPath("financial_manager", "/finance"));
    check("super_admin CAN enter super-admin path", canRoleAccessPath("super_admin", "/super-admin"));
    check("admin CAN enter support desk path", canRoleAccessPath("admin", "/support/desk"));
    check("admin CANNOT enter super-admin path", !canRoleAccessPath("admin", "/super-admin"));

    check(
      "role-safe next is honoured, unsafe out-of-role next is not",
      resolveAuthRedirectPath({ role: "client", requestedPath: "/client/dashboard" }) === "/client/dashboard" &&
        resolveAuthRedirectPath({ role: "client", requestedPath: "/admin/dashboard" }) === "/client/dashboard"
    );
    check("role home table is total", typeof homeForRole("specialist") === "string");

    // ── 2. Legacy token channel removed server-side ────────────────────────
    const bearerReq = fakeReq({}, { authorization: "Bearer some-old-token" });
    check("getSessionToken ignores Authorization Bearer", getSessionToken(bearerReq) === null);
    const cookieReq = fakeReq({}, {}, "abc123");
    check("getSessionToken still reads the cookie", getSessionToken(cookieReq) === "abc123");
    check("authHeaders() returns no legacy token header", Object.keys(authHeaders()).length === 0);
    check("getStoredToken() never exposes a token", getStoredToken() === null);

    // ── 3. OTP verify returns authoritative redirectPath + role homes ───────
    // Each role authenticates through ITS OWN entry (see `@/core/auth/entries`);
    // the public entry accepts client + specialist only.
    // The PUBLIC entry keeps phone + OTP for the public audience only.
    // A freshly-isolated client goes straight to its dashboard; a freshly-
    // isolated specialist with no profile yet is sent to onboarding (never a
    // fabricated "dashboard" — onboarding state is resolved server-side).
    const rolesCases = [
      { role: "client", expected: "/client/dashboard", entry: "public" },
      { role: "specialist", expected: "/specialist/services?onboarding=1", entry: "public" },
    ];

    for (const tc of rolesCases) {
      const phone = syntheticPhone();
      const userId = `usr_role_${tc.role}_${Date.now()}`;
      createdUserIds.push(userId);
      createdPhones.push(phone);
      await db.insert(users).values({
        id: userId,
        phone,
        role: tc.role as never,
        isActive: true,
        isVerified: true,
      }).onConflictDoNothing();

      const req = await otpRequest(fakeReq({ phone, register: false }));
      check(`otp/request ok for ${tc.role}`, req.status === 200, req.status);
      const reqBody = await req.json().catch(() => ({}));
      check("otp request does not echo the code", (reqBody as { _dev_otp?: string })._dev_otp === undefined);
      const code = getCode(phone);

      const res = await otpVerify(fakeReq({ phone, code, entry: tc.entry }, {}, undefined));
      const body = await res.json().catch(() => ({}));
      check(`otp/verify ok for ${tc.role}`, res.status === 200, { status: res.status, body });
      check(
        `otp/verify redirectPath for ${tc.role}`,
        (body as { data?: { redirectPath?: string } }).data?.redirectPath === tc.expected,
        (body as { data?: { redirectPath?: string } }).data?.redirectPath
      );
      check(`otp/verify sets session cookie for ${tc.role}`, res.cookies?.get?.("karixo_session")?.value?.length === 64);
    }

    // Organizational entries no longer accept a phone code AT ALL — not even
    // for an account that legitimately belongs there. The password is the only
    // primary credential for staff, and this refusal happens before the
    // challenge is consumed, so no SMS can ever become a staff session.
    for (const [role, entry, homePath] of [
      ["support_agent", "support", "/support/desk/login"],
      ["super_admin", "super-admin", "/super-admin/login"],
      ["moderator", "moderator", "/moderator/login"],
      ["admin", "admin", "/admin/login"],
    ] as const) {
      const refused = await otpVerify(fakeReq({ phone: syntheticPhone(), code: "000000", entry }));
      const refusedBody = await refused.json().catch(() => ({}));
      check(
        `otp/verify refuses the ${entry} entry (${role} audience)`,
        refused.status === 403 && (refusedBody as { error?: string }).error === "PASSWORD_LOGIN_REQUIRED",
        { status: refused.status, body: refusedBody }
      );
      check(
        `the ${entry} entry never mints a session from a phone code`,
        !refused.cookies?.get?.("karixo_session")?.value
      );
      check(
        `the ${entry} entry points at its own password screen`,
        (refusedBody as { loginPath?: string }).loginPath === homePath,
        (refusedBody as { loginPath?: string }).loginPath
      );
    }

    // Direct `/admin/dashboard` for client must be resolved to client home, not
    // honored as next.
    const nextPhone = syntheticPhone();
    const nextUserId = `usr_next_${Date.now()}`;
    createdUserIds.push(nextUserId);
    createdPhones.push(nextPhone);
    await db.insert(users).values({
      id: nextUserId,
      phone: nextPhone,
      role: "client" as never,
      isActive: true,
      isVerified: true,
    }).onConflictDoNothing();
    await otpRequest(fakeReq({ phone: nextPhone, register: false }));
    const nextCode = getCode(nextPhone);
    const clientRes = await otpVerify(fakeReq({
      phone: nextPhone,
      code: nextCode,
      next: "/admin/dashboard",
    }));
    const clientBody = await clientRes.json();
    check(
      "client is never redirected into /admin via next",
      (clientBody as { data?: { redirectPath?: string } }).data?.redirectPath === "/client/dashboard",
      (clientBody as { data?: { redirectPath?: string } }).data?.redirectPath
    );

    // ── 3b. Fresh REGISTRATION (login + register pages both send `next`) ────
    // The register page must preserve the deep link it was launched on and the
    // server must resolve it after the session exists. A brand-new specialist
    // registering from a `?next=/specialist/services?onboarding=1` deep link
    // keeps that destination; an out-of-role next is ignored.
    const regPhone = syntheticPhone();
    const regReq = await otpRequest(fakeReq({ phone: regPhone, register: true }, { "x-forwarded-for": "5.5.5.5" }));
    const regCode = getCode(regPhone);
    const regRes = await otpVerify(fakeReq({
      phone: regPhone,
      code: regCode,
      register: true,
      firstName: "ثبت",
      lastName: "دسترسی",
      role: "specialist",
      acceptedTerms: true,
      termsVersion: CURRENT_TERMS_VERSION,
      next: "/specialist/services?onboarding=1",
    }, { "x-forwarded-for": "5.5.5.5" }));
    const regOut = await regRes.json();
    check(
      "fresh specialist registration honours a role-safe next deep link",
      (regOut as { data?: { redirectPath?: string } }).data?.redirectPath === "/specialist/services?onboarding=1",
      (regOut as { data?: { redirectPath?: string } }).data?.redirectPath
    );
    check("fresh specialist registration sets a session cookie", regRes.cookies?.get?.("karixo_session")?.value?.length === 64);
    const [regUser] = await db.select({ id: users.id, role: users.role }).from(users).where(eq(users.phone, regPhone)).limit(1);
    check("fresh registration persisted a real specialist row", regUser?.role === "specialist", regUser);
    if (regUser?.id) createdUserIds.push(regUser.id);
    createdPhones.push(regPhone);

    // The client contract behind that server behaviour: both auth pages must
    // preserve `?next=` so a deep-linked guest returns to the page they
    // actually tried to open. No setTimeout / blind window.location / local
    // role guess; only the server's redirectPath is consumed.
    const registerSrc = readFileSync(join(process.cwd(), "src", "app", "register", "page.tsx"), "utf8");
    const loginSrc = readFileSync(join(process.cwd(), "src", "app", "login", "page.tsx"), "utf8");
    check(
      "register page sanitizes and forwards ?next= to the server",
      registerSrc.includes("sanitizeRedirectUrl") && registerSrc.includes("next: nextUrl")
    );
    check(
      "register page consumes the SERVER redirectPath (no setTimeout/location)",
      registerSrc.includes("data.data.redirectPath") && !registerSrc.includes("setTimeout(") && !registerSrc.includes("window.location")
    );
    check(
      "login REGISTRATION_REQUIRED carries ?next= to register",
      loginSrc.includes("&next=") && loginSrc.includes("register?phone=")
    );
    check(
      "login page consumes the SERVER redirectPath (no setTimeout/location)",
      loginSrc.includes("data.data.redirectPath") && !loginSrc.includes("setTimeout(") && !loginSrc.includes("window.location")
    );

    // ── 4. Recovery verify returns authoritative redirectPath ───────────────
    // Generate fresh recovery codes for an isolated staff account, then consume one.
    const { POST: recoveryGenerate } = await import("@/app/api/auth/recovery/generate/route");

    const supPhone = syntheticPhone();
    const supUserId = `usr_recovery_support_${Date.now()}`;
    createdUserIds.push(supUserId);
    createdPhones.push(supPhone);
    await db.insert(users).values({
      id: supUserId,
      phone: supPhone,
      role: "support_agent" as never,
      isActive: true,
      isVerified: true,
    }).onConflictDoNothing();
    const supSession = await createSession({ userId: supUserId });
    check("isolated staff account can be sessioned (same row a password login would create)", !!supSession?.token);

    const genRes = await recoveryGenerate(fakeReq({}, {}, supSession?.token));
    const genBody = await genRes.json().catch(() => ({}));
    const codes = (genBody as { data?: { codes?: string[] } }).data?.codes;
    check("recovery codes generated for support", Array.isArray(codes) && codes.length > 0);

    if (codes && codes.length > 0) {
      // A recovery code is a phone-based fallback credential: it must NOT be a
      // way into an organizational account, otherwise it would bypass the
      // password entirely. Staff recovery is the panel's "reset password".
      const recoveryReq = await recoveryVerify(fakeReq({
        phone: supPhone,
        code: codes[0],
      }));
      const recoveryBody = await recoveryReq.json().catch(() => ({}));
      check(
        "recovery/verify refuses a staff account (no password bypass)",
        recoveryReq.status === 403,
        { status: recoveryReq.status, body: recoveryBody }
      );
      check(
        "the refused recovery attempt mints no staff session",
        !recoveryReq.cookies?.get?.("karixo_session")?.value
      );

      // The same code on the organizational entry is refused outright.
      const onStaffEntry = await recoveryVerify(fakeReq({
        phone: supPhone,
        code: codes[1] ?? codes[0],
        entry: "support",
      }));
      const onStaffBody = await onStaffEntry.json().catch(() => ({}));
      check(
        "recovery/verify refuses an organizational entry",
        onStaffEntry.status === 403 && (onStaffBody as { error?: string }).error === "PASSWORD_LOGIN_REQUIRED",
        { status: onStaffEntry.status, body: onStaffBody }
      );
    }

    // ── 5. Dev-login route removed outright ────────────────────────────────
    check("dev-login route file is gone", !existsSync(join(process.cwd(), "src", "app", "api", "auth", "dev-login", "route.ts")));
    check("dev-login helper module is gone", !existsSync(join(process.cwd(), "e2e", "helpers", "dev-login.ts")));

    // ── 5b. Entries are separate: a session is only issued by an entry that
    //        lists the account's role. Both checks run AFTER a valid OTP, so
    //        they can never act as an account-existence oracle.
    {
      const requestCode = async (phone: string) => {
        await otpRequest(fakeReq({ phone, register: false }));
        return getCode(phone);
      };

      // A normal customer posting to the administrative entry.
      const clientPhone = phoneFromRole("client", "wrong-entry");
      const clientUserId = `usr_entry_client_${Date.now()}`;
      createdUserIds.push(clientUserId);
      createdPhones.push(clientPhone);
      await db.insert(users).values({
        id: clientUserId,
        phone: clientPhone,
        role: "client" as never,
        isActive: true,
        isVerified: true,
      }).onConflictDoNothing();
      const clientCode = await requestCode(clientPhone);
      const clientEntryRes = await otpVerify(
        fakeReq({ phone: clientPhone, code: clientCode, entry: "admin" })
      );
      const clientEntryBody = await clientEntryRes.json();
      check(
        "client CANNOT log in through the admin entry",
        clientEntryRes.status === 403,
        { status: clientEntryRes.status, body: clientEntryBody }
      );
      check(
        "the admin entry answers with PASSWORD_LOGIN_REQUIRED (its own credential)",
        (clientEntryBody as { error?: string }).error === "PASSWORD_LOGIN_REQUIRED",
        clientEntryBody
      );
      check(
        "a phone code is never even requested for a staff entry",
        (await otpRequest(fakeReq({ phone: clientPhone, register: false, entry: "admin" }))).status === 403
      );
      check(
        "no session cookie is issued on a wrong entry",
        !clientEntryRes.cookies?.get?.("karixo_session")?.value
      );

      // A staff account posting to the public entry.
      const staffPhone = phoneFromRole("super_admin", "wrong-entry");
      const staffUserId = `usr_entry_staff_${Date.now()}`;
      createdUserIds.push(staffUserId);
      createdPhones.push(staffPhone);
      await db.insert(users).values({
        id: staffUserId,
        phone: staffPhone,
        role: "super_admin" as never,
        isActive: true,
        isVerified: true,
      }).onConflictDoNothing();
      const staffCode = await requestCode(staffPhone);
      const staffEntryRes = await otpVerify(
        fakeReq({ phone: staffPhone, code: staffCode, entry: "public" })
      );
      const staffEntryBody = await staffEntryRes.json();
      check(
        "staff CANNOT log in through the public entry (403 WRONG_ENTRY)",
        staffEntryRes.status === 403 && staffEntryBody.error === "WRONG_ENTRY",
        { status: staffEntryRes.status, body: staffEntryBody }
      );
      check(
        "wrong-entry response sends staff to their own organizational entry",
        staffEntryBody.loginPath === "/super-admin/login",
        staffEntryBody.loginPath
      );
      check(
        "no session cookie is issued for a staff account on the public entry",
        !staffEntryRes.cookies?.get?.("karixo_session")?.value
      );

      // A staff entry can never mint a new account.
      const regOnStaffRes = await otpVerify(
        fakeReq({ phone: staffPhone, code: staffCode, entry: "admin", register: true, firstName: "x", lastName: "y", acceptedTerms: true, termsVersion: CURRENT_TERMS_VERSION })
      );
      check(
        "registration is rejected on an organizational entry",
        regOnStaffRes.status === 403,
        regOnStaffRes.status
      );
    }

    // ── 6. `/api/admin/verification/review` uses the permission matrix ─────
    const entryForRoleKey: Record<string, string> = {
      client: "public",
      specialist: "public",
      support_agent: "support",
      moderator: "moderator",
      financial_manager: "finance",
      admin: "admin",
      super_admin: "super-admin",
    };
    const createUser = async (role: string) => {
      const phone = phoneFromRole(role, "review");
      const userId = `usr_phase1_${role}_${Date.now()}`;
      createdUserIds.push(userId);
      createdPhones.push(phone);
      await db.insert(users).values({
        id: userId,
        phone,
        role: role as never,
        isActive: true,
        isVerified: true,
      }).onConflictDoNothing();
      // Staff roles no longer obtain a session from a phone code: the password
      // endpoint is the only door. These tests are about the route's RBAC, so
      // they mint the session directly (the same row the password login would
      // create) instead of going through a credential that is now refused.
      if (role !== "client" && role !== "specialist") {
        const [row] = await db
          .select({ id: users.id })
          .from(users)
          .where(eq(users.phone, phone))
          .limit(1);
        const session = await createSession({ userId: row.id });
        return { phone, cookie: session.token };
      }

      await otpRequest(fakeReq({ phone, register: false }));
      const code = getCode(phone);
      const res = await otpVerify(fakeReq({ phone, code, entry: entryForRoleKey[role] ?? "public" }));
      const cookie = res.cookies?.get?.("karixo_session")?.value;
      return { phone, cookie };
    };

    const clientAuth = await createUser("client");
    const supportAuth = await createUser("support_agent");
    const adminAuth = await createUser("admin");
    const superAuth = await createUser("super_admin");

    const reviewBody = { documentId: "doc_missing", action: "approve" };
    const clientReview = await verificationReview(fakeReq(reviewBody, {}, clientAuth.cookie));
    const supportReview = await verificationReview(fakeReq(reviewBody, {}, supportAuth.cookie));
    const adminReview = await verificationReview(fakeReq(reviewBody, {}, adminAuth.cookie));
    const superReview = await verificationReview(fakeReq(reviewBody, {}, superAuth.cookie));

    check("verification/review denies client (403)", clientReview.status === 403, clientReview.status);
    check("verification/review denies support_agent (403)", supportReview.status === 403, supportReview.status);
    // Authorized staff pass RBAC and reach a clean 404 for a nonexistent doc;
    // a malformed UUID must never become a Postgres 500.
    check("verification/review admits admin (clean 404 for missing doc)", adminReview.status === 404, adminReview.status);
    check("verification/review admits super_admin (clean 404 for missing doc)", superReview.status === 404, superReview.status);

    console.log(`\nAuthoritative redirect & server guard suite: ${passed} passed, ${failed} failed`);
  } catch (err) {
    crashed = true;
    console.error("❌ authoritative redirect suite crashed:", err);
  } finally {
    restoreSyntheticOtp(otpMock);
    // Best-effort cleanup of EXACTLY the records this run created — the
    // seeded dev accounts (TEST_USERS) and every curated/pre-existing row are
    // never touched. Sessions / specialist profiles must go before users for
    // the FK chain; the phone lookup covers the pending row that the OTP
    // request creates for the fresh registration (its id is unpredictable).
    try {
      if (createdPhones.length > 0) {
        try {
          await db.delete(otpChallenges).where(inArray(otpChallenges.phone, createdPhones));
        } catch { /* ignore */ }
      }
      const phoneRows = createdPhones.length === 0 ? [] : (
        await db.select({ id: users.id }).from(users).where(inArray(users.phone, createdPhones))
      ).map((r) => r.id);
      const ids = [...new Set([...createdUserIds, ...phoneRows])];
      for (const uid of ids) {
        try { await db.delete(sessions).where(eq(sessions.userId, uid)); } catch { /* ignore */ }
        try { await db.delete(specialistProfiles).where(eq(specialistProfiles.userId, uid)); } catch { /* ignore */ }
        try { await db.delete(users).where(eq(users.id, uid)); } catch { /* ignore */ }
      }
    } catch {
      /* cleanup must never fail the suite */
    }
  }
  if (crashed) process.exit(1);
  process.exit(failed > 0 ? 1 : 0);
}

main();
