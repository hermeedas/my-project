// ─── KARIXO SENSITIVE-ACTION STEP-UP SUITE (PHASE 7) ───────────────────────
// Verifies server-enforced freshness/assurance — never a client timestamp:
//   * migration 0035 auth_step_ups exists
//   * recordBoundStepUp + freshSessionStepUp lifecycle
//   * the guard denies a sensitive write without a fresh record (403)
//   * TOTP step-up creates a server record, status reflects it
//   * after step-up, a sensitive route passes the guard and reaches its own
//     validation (proving the enforcement is in the request path, not UI)

import { and, eq } from "drizzle-orm";
import { generate } from "otplib";
import { db } from "@/db";
import { sessions, users } from "@/db/schema";
import { authStepUps } from "@/db/stepup-schema";
import { totpSecrets } from "@/db/otp-schema";
import { POST as totpStepUp } from "@/app/api/auth/stepup/totp/verify/route";
import { GET as stepUpStatus } from "@/app/api/auth/stepup/status/route";
import { POST as createSystemUser } from "@/app/api/admin/system-users/route";
import { enrollTotp, verifyTotpCode } from "@/services/otp/totp";
import { recordBoundStepUp, freshSessionStepUp } from "@/services/auth/step-up-service";
import { createSession, hashToken } from "@/app/api/_lib/session-manager";
import { requireRecentStepUp } from "@/app/api/_lib/step-up";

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
      get: (name: string) => headers[name.toLowerCase()] ?? (name === "origin" ? "http://localhost" : null),
    },
    cookies: {
      get: (name: string) =>
        name === "karixo_session" && token ? { value: token } : undefined,
    },
    nextUrl: new URL("http://localhost/api"),
  };
}

async function loginCookie(userId: string): Promise<string> {
  const session = await createSession({ userId });
  return session.token;
}

async function main() {
  console.log("\n🔒 Karixo Sensitive-Action Step-Up (Phase 7)");
  console.log("==================================================");

  if (!process.env.DATABASE_URL) {
    console.error("❌ DATABASE_URL is required for the step-up suite");
    process.exit(1);
  }

  const stamp = Date.now().toString(36);
  const adminId = `usr_stepup_${stamp}`;
  const adminPhone = `0930${String((Date.now() % 10_000_000)).padStart(7, "0")}`;
  const ip = `10.20.${Date.now() % 200}.${Math.floor(Math.random() * 200)}`;
  const testPhone = `0931${String((Date.now() % 10_000_000)).padStart(7, "0")}`;
  let enrolled = false;

  try {
    // Isolated fixtures — never touch seeded/curated/dev-account rows.
    await db.insert(users).values({
      id: adminId,
      phone: adminPhone,
      role: "admin" as never,
      isActive: true,
      isVerified: true,
    }).onConflictDoNothing();

    // ── 1. Migration ──────────────────────────────────────────────────────
    const tbl = await db.execute(`SELECT 1 AS x FROM information_schema.tables
      WHERE table_schema='public' AND table_name='auth_step_ups'`);
    check("migration 0035 applied: auth_step_ups table exists", tbl.rows.length === 1);

    // ── 3. Guard denies before any fresh record for another user ────────────
    const [client] = await db.select({ id: users.id }).from(users).where(eq(users.phone, adminPhone)).limit(1);
    const denied = await requireRecentStepUp(fakeReq({}, {}, undefined), client?.id ?? "missing");
    check("guard denies a user with no fresh record", !denied.ok && denied.res?.status === 403);

    // ── 4. Cookie + status (before) ────────────────────────────────────────
    const adminToken = await loginCookie(adminId);
    check("admin cookie available (server-side session, same row a password login would create)", !!adminToken);

    const actor={id:adminId,tokenHash:hashToken(adminToken),role:"admin"};
    const { token:secondToken }=await createSession({userId:adminId});
    check("a verified server record can be created for the actual session",await recordBoundStepUp(actor,"totp"));
    check("same-session service reads its fresh record",(await freshSessionStepUp(adminId,actor.tokenHash))?.method==="totp");
    check("separate session cannot borrow freshness",await freshSessionStepUp(adminId,hashToken(secondToken))===null);
    const beforeStatus = await stepUpStatus(fakeReq({}, {}, adminToken));
    const beforeBody = await beforeStatus.json().catch(() => ({}));
    check("step-up status returns server truth", beforeStatus.status === 200, beforeStatus.status);

    // ── 5. Sensitive write denied WITHOUT fresh step-up ────────────────────
    // Clear the record created by the service-test above; the admin below must
    // be genuinely not fresh for the negative case to be meaningful.
    await db.delete(authStepUps).where(eq(authStepUps.userId, adminId)).catch(() => {});
    const freshlessId = `${adminId}_freshless_${stamp}`;
    await db.insert(users).values({
      id: freshlessId,
      phone: `0921${String((Date.now() % 10_000_000)).padStart(7, "0")}`,
      role: "admin",
      isActive: true,
      isVerified: true,
    }).onConflictDoNothing();
    const deniedWrite = (await createSystemUser(
      fakeReq({ phone: testPhone, firstName: "تست", lastName: "احراز", roleId: "" }, { "x-forwarded-for": ip }, adminToken)
    )) as any;
    const deniedWriteBody = await deniedWrite.json().catch(() => ({}));
    check(
      "sensitive admin write WITHOUT fresh step-up is denied (403 STEP_UP_REQUIRED)",
      deniedWrite.status === 403 && deniedWriteBody.error === "STEP_UP_REQUIRED",
      { status: deniedWrite.status, body: deniedWriteBody }
    );

    // ── 6. TOTP step-up creates fresh assurance ─────────────────────────────
    const { secret } = await enrollTotp(adminId, "stepup-test");
    enrolled = true;
    const token = await generate({ secret });
    // Activate the pending TOTP enrollment exactly like /api/auth/totp/verify
    // does before using it for step-up.
    check("TOTP enrollment activates with a valid code", await verifyTotpCode(adminId, token));
    const nextStepToken = await generate({ secret, epoch: Math.floor(Date.now() / 30_000) * 30 + 30 });
    const tokRes = await totpStepUp(fakeReq({ token: nextStepToken }, { "x-forwarded-for": ip }, adminToken));
    const tokBody = await tokRes.json().catch(() => ({}));
    check("TOTP step-up succeeds", tokRes.status === 200 && tokBody.success === true, tokBody);

    const afterStatus = await stepUpStatus(fakeReq({}, {}, adminToken));
    const afterBody = await afterStatus.json().catch(() => ({}));
    check("step-up status reports fresh=true after verify", afterBody.data?.fresh === true, afterBody);
    check("step-up status reports the method used", afterBody.data?.method === "totp", afterBody.data?.method);

    // ── 7. Sensitive write now reaches its own validation ──────────────────
    const afterWrite = (await createSystemUser(
      fakeReq({}, { "x-forwarded-for": ip }, adminToken)
    )) as any;
    const afterWriteBody = await afterWrite.json().catch(() => ({}));
    check(
      "sensitive write passes the step-up guard after fresh assurance (reaches VALIDATION_ERROR)",
      afterWrite.status === 400 && afterWriteBody.error === "VALIDATION_ERROR",
      { status: afterWrite.status, body: afterWriteBody }
    );

    // ── 8. Expiry honesty ──────────────────────────────────────────────────
    await db.delete(authStepUps).where(eq(authStepUps.userId,adminId));
    const expId = `stp_exp_${stamp}`;
    await db.insert(authStepUps).values({
      id: expId,
      userId: adminId,
      sessionId: (await db.select({id:sessions.id}).from(sessions).where(and(eq(sessions.userId,adminId),eq(sessions.tokenHash,actor.tokenHash))))[0].id,
      roleAtVerification: "admin",
      method: "totp",
      assurance: "totp",
      expiresAt: new Date(Date.now() - 1000),
    });
    check("expired step-up is NOT considered fresh", !(await freshSessionStepUp(adminId,actor.tokenHash)));

    console.log(`\nStep-up suite: ${passed} passed, ${failed} failed`);
  } catch (err) {
    console.error("❌ Step-up suite crashed:", err);
    failed++;
  } finally {
    await db.delete(authStepUps).where(eq(authStepUps.userId, adminId)).catch(() => {});
    await db.delete(authStepUps).where(eq(authStepUps.userId, `${adminId}_freshless_${stamp}`)).catch(() => {});
    if (enrolled) await db.delete(totpSecrets).where(eq(totpSecrets.userId, adminId)).catch(() => {});
    await db.delete(users).where(eq(users.id, `${adminId}_freshless_${stamp}`)).catch(() => {});
    await db.delete(users).where(eq(users.id, adminId)).catch(() => {});
    await db.delete(sessions).where(eq(sessions.userId, adminId)).catch(() => {});
    process.exit(failed > 0 ? 1 : 0);
  }
}

main();
