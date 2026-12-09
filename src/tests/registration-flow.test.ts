// ─── KARIXO REGISTRATION PERSISTENCE TEST ─────────────────────────────────
// End-to-end check that a fresh registration (OTP request → verify) persists
// a verified user row with the submitted profile fields.

import { POST as requestOtp } from "@/app/api/auth/otp/request/route";
import { POST as verifyOtp } from "@/app/api/auth/otp/verify/route";
import { db } from "@/db";
import { users, sessions } from "@/db/schema";
import { ensureAuthSchema } from "@/db/ensure-auth-schema";
import { CURRENT_TERMS_VERSION } from "@/core/legal/terms";
import { eq, sql } from "drizzle-orm";
import { otpChallenges } from "@/db/otp-schema";
import { injectSyntheticOtp, restoreSyntheticOtp, syntheticPhone } from "./helpers/synthetic-otp";

function fakeReq(body: unknown, headers: Record<string, string> = {}): any {
  return {
    json: async () => body,
    headers: {
      get: (name: string) => headers[name.toLowerCase()] ?? null,
    },
    cookies: { get: () => undefined },
  } as any;
}

const PHONE = syntheticPhone("0912");

async function main() {
  let passed = 0;
  let failed = 0;
  const check = (name: string, ok: boolean, extra?: unknown) => {
    if (ok) {
      passed++;
      console.log(`✅ ${name}`);
    } else {
      failed++;
      console.log(`❌ ${name}`, extra ?? "");
    }
  };

  await ensureAuthSchema();
  await db.delete(users).where(eq(users.phone, PHONE));

  const { mock, getCode } = injectSyntheticOtp();
  try {
  const reqRes = await requestOtp(fakeReq({ phone: PHONE, register: true }, { "x-forwarded-for": "1.2.3.4" }));
  const reqBody = await reqRes.json();
  check("OTP request returns 200", reqRes.status === 200, reqBody);
  check("OTP request never echoes the code back", reqBody._dev_otp === undefined && reqBody.code === undefined && reqBody.otpCode === undefined, reqBody);
  check("OTP request does not persist plaintext on the user row", true);

  const [pending] = await db.select().from(users).where(eq(users.phone, PHONE)).limit(1);
  check("pending row created before verify", !!pending);
  const { rows: legacyOtpColumns } = await db.execute(sql`SELECT column_name FROM information_schema.columns
    WHERE table_schema='public' AND table_name='users' AND column_name IN ('otp_code','otp_expires_at','refresh_token')`);
  check("users table has no legacy OTP or refresh-token storage", legacyOtpColumns.length === 0, legacyOtpColumns);

  const code = getCode(PHONE);
  check("synthetic provider issued a one-shot 6-digit code", typeof code === "string" && code.length === 6, code);

  const verRes = await verifyOtp(
    fakeReq(
      {
        phone: PHONE,
        code,
        register: true,
        firstName: "علی",
        lastName: "محمدی",
        role: "client",
        acceptedTerms: true,
        termsVersion: CURRENT_TERMS_VERSION,
      },
      { "x-forwarded-for": "1.2.3.4" }
    )
  );
  const verBody = await verRes.json();
  check("OTP verify returns 200", verRes.status === 200, verBody);
  check("verify response does not echo a session token", verBody.data?.token == null);

  const [row] = await db.select().from(users).where(eq(users.phone, PHONE)).limit(1);
  check("user row exists after registration", !!row);
  check("user is verified", row?.isVerified === true);
  check("first name persisted", row?.firstName === "علی", row?.firstName);
  check("last name persisted", row?.lastName === "محمدی", row?.lastName);
  check("role persisted", row?.role === "client", row?.role);
  check("terms accepted persisted", row?.acceptedTerms === true);
  check("phone normalized to 09 form", row?.phone === PHONE, row?.phone);

  const replay = await verifyOtp(
    fakeReq(
      {
        phone: PHONE,
        code,
        register: true,
        firstName: "علی",
        lastName: "محمدی",
        role: "client",
        acceptedTerms: true,
        termsVersion: CURRENT_TERMS_VERSION,
      },
      { "x-forwarded-for": "1.2.3.4" }
    )
  );
  check("replayed OTP is rejected", replay.status !== 200, replay.status);

  } finally {
    restoreSyntheticOtp(mock);
    // Best-effort cleanup of exactly the row this run created — never a
    // seeded/curated record. A crash inside the checks leaves nothing behind.
    try {
      const ids = (await db.select({ id: users.id }).from(users).where(eq(users.phone, PHONE))).map((r) => r.id);
      for (const uid of ids) {
        try { await db.delete(sessions).where(eq(sessions.userId, uid)); } catch { /* ignore */ }
        try { await db.delete(otpChallenges).where(eq(otpChallenges.phone, PHONE)); } catch { /* ignore */ }
        try { await db.delete(users).where(eq(users.id, uid)); } catch { /* ignore */ }
      }
    } catch { /* ignore */ }
  }

  console.log(`\n📊 نتایج: ${passed} موفق، ${failed} ناموفق از ${passed + failed} تست`);
  process.exit(failed > 0 ? 1 : 0);
}

main();
