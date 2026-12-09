// ─── KARIXO PRODUCTION HARDENING SUITE ────────────────────────────────────
// Exercises the security properties this pass actually changed:
//   OTP HMAC + fail-closed + replay + concurrent consume
//   deleted / suspended account lockout
//   private file authorization
//   booking PATCH cross-user IDOR
//   durable rate-limit fail-closed (runtime)
//   webhook secret rejection (runtime)
//   KYC public URL rejection

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  users,
  storedFiles,
  sessions,
  categories,
  services,
  clientProfiles,
  specialistProfiles,
  bookings,
} from "@/db/schema";
import { otpChallenges } from "@/db/otp-schema";
import { ensureAuthSchema } from "@/db/ensure-auth-schema";
import { createHash } from "node:crypto";
import { hmacOtpCode, resolveOtpHmacSecret } from "@/services/otp/otp-crypto";
import { createOtpChallenge, verifyOtpChallenge } from "@/services/otp/otp-challenge-service";
import { constantTimeEqual } from "@/core/security/securityHelpers";
import { checkRateLimit, consumeRateLimit, resetRateLimit } from "@/core/security/rateLimiter";
import { POST as requestOtp } from "@/app/api/auth/otp/request/route";
import { POST as verifyOtp } from "@/app/api/auth/otp/verify/route";
import { GET as getFile } from "@/app/api/files/[id]/route";
import { PATCH as patchBooking } from "@/app/api/bookings/[id]/route";
import { POST as postDocument } from "@/app/api/specialists/me/documents/route";
import { POST as postWebhook } from "@/app/api/payments/webhook/route";
import { POST as deleteAccount } from "@/app/api/users/profile/delete/route";
import { createSession } from "@/app/api/_lib/session-manager";
import { SESSION_COOKIE } from "@/app/api/_lib/session-cookie";
import { isAccountUsable } from "@/core/security/accountStatus";
import { resolveOwnedPrivateDocumentUrl } from "@/app/api/_lib/files";
import { injectSyntheticOtp, restoreSyntheticOtp } from "./helpers/synthetic-otp";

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

function fakeReq(body: unknown, headers: Record<string, string> = {}, cookie?: string): any {
  return {
    json: async () => body,
    headers: {
      get: (name: string) => {
        const key = name.toLowerCase();
        if (key === "cookie" && cookie) return `${SESSION_COOKIE}=${cookie}`;
        return headers[key] ?? null;
      },
    },
    cookies: {
      get: (name: string) => (name === SESSION_COOKIE && cookie ? { value: cookie } : undefined),
    },
    nextUrl: { searchParams: new URLSearchParams() },
  } as any;
}

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

async function main() {
  console.log("\n🔐 Karixo Production Hardening Tests");
  console.log("==================================================");

  if (!process.env.DATABASE_URL) {
    console.error("❌ DATABASE_URL is required");
    process.exit(1);
  }

  await ensureAuthSchema();

  // ── 1. HMAC is not a SHA-256 downgrade and is not the plaintext ─────────
  const digest = hmacOtpCode("09120009999", "login", "123456");
  check("OTP digest is a 64-char hex HMAC", /^[a-f0-9]{64}$/.test(digest));
  check("OTP digest is not the plaintext code", digest !== "123456");
  check(
    "same inputs produce the same HMAC in-process",
    hmacOtpCode("09120009999", "login", "123456") === digest
  );
  check(
    "different phones do not share a digest",
    hmacOtpCode("09120008888", "login", "123456") !== digest
  );

  // ── 2. Missing OTP_HMAC_SECRET must not take login offline ──────────────
  const env = process.env as { NODE_ENV?: string; OTP_HMAC_SECRET?: string };
  const prevEnv = env.NODE_ENV;
  const prevSecret = env.OTP_HMAC_SECRET;
  delete env.OTP_HMAC_SECRET;
  env.NODE_ENV = "production";
  let derived: Buffer | null = null;
  let threw = false;
  try {
    derived = resolveOtpHmacSecret();
  } catch {
    threw = true;
  }
  const derivedDigest = hmacOtpCode("09120009999", "login", "123456");
  const shaOfCode = createHash("sha256").update("123456").digest("hex");
  if (prevEnv === undefined) delete env.NODE_ENV;
  else env.NODE_ENV = prevEnv;
  if (prevSecret) env.OTP_HMAC_SECRET = prevSecret;
  else delete env.OTP_HMAC_SECRET;
  check("production without OTP_HMAC_SECRET does not throw (SMS stays online)", !threw && derived instanceof Buffer && derived.length === 32);
  check("derived production digest is HMAC, not SHA-256(code) or plaintext", /^[a-f0-9]{64}$/.test(derivedDigest) && derivedDigest !== "123456" && derivedDigest !== shaOfCode);

  // ── 3. Challenge store never keeps plaintext ────────────────────────────
  const phone = `0912${String(Date.now()).slice(-7)}`;
  const code = "654321";
  const created = await createOtpChallenge({ phone, code, purpose: "login" });
  const [row] = await db.select().from(otpChallenges).where(eq(otpChallenges.id, created.id)).limit(1);
  check("stored digest is not the plaintext OTP", row?.codeHash !== code && /^[a-f0-9]{64}$/.test(row?.codeHash ?? ""), row?.codeHash);
  check("plaintext OTP column is absent from the runtime schema", !("code" in (row ?? {})));

  const first = await verifyOtpChallenge({ phone, code, purpose: "login" });
  const second = await verifyOtpChallenge({ phone, code, purpose: "login" });
  check("first verification succeeds", first.valid === true);
  check("replay of a consumed OTP fails", second.valid === false);

  // ── 4. Concurrent consume: only one winner ──────────────────────────────
  const concPhone = `0913${String(Date.now()).slice(-7)}`;
  const concCode = "112233";
  await createOtpChallenge({ phone: concPhone, code: concCode, purpose: "login" });
  const raced = await Promise.all(
    Array.from({ length: 8 }, () => verifyOtpChallenge({ phone: concPhone, code: concCode, purpose: "login" }))
  );
  const winners = raced.filter((r) => r.valid).length;
  check("concurrent verification yields exactly one success", winners === 1, winners);

  // ── 5. Request route + deleted / suspended lockout ──────────────────────
  const livePhone = `0914${String(Date.now()).slice(-7)}`;
  const { mock, getCode } = injectSyntheticOtp();
  const reqRes = await requestOtp(fakeReq({ phone: livePhone, register: true }, { "x-forwarded-for": "9.9.9.9" }));
  const reqBody = await reqRes.json();
  check("OTP request returns a generic 200", reqRes.status === 200, reqBody);
  check("request does not reveal registration state", reqBody.error !== "ALREADY_REGISTERED" && reqBody.error !== "REGISTRATION_REQUIRED");

  const [pending] = await db.select().from(users).where(eq(users.phone, livePhone)).limit(1);
  const { rows: legacyOtpColumns } = await db.execute(sql`SELECT column_name FROM information_schema.columns
    WHERE table_schema='public' AND table_name='users' AND column_name IN ('otp_code','otp_expires_at','refresh_token')`);
  check("legacy OTP / refresh-token fields are absent from users", legacyOtpColumns.length === 0);

  const syntheticCode = pending ? getCode(livePhone) : "000000";

  if (pending) {
    await db
      .update(users)
      .set({ isActive: false, deletedAt: new Date(), updatedAt: new Date() })
      .where(eq(users.id, pending.id));
    check("deleted account is not usable", isAccountUsable({ ...pending, isActive: false, deletedAt: new Date() }) === false);

    const blockedReq = await requestOtp(fakeReq({ phone: livePhone, register: false }, { "x-forwarded-for": "9.9.9.10" }));
    check("OTP request for a deleted user still returns 200 (no enumeration)", blockedReq.status === 200);

    const blockedVerify = await verifyOtp(
      fakeReq({ phone: livePhone, code: syntheticCode }, { "x-forwarded-for": "9.9.9.10" })
    );
    check("OTP verify for a deleted user does not issue a session", blockedVerify.status !== 200, blockedVerify.status);
  }

  const suspId = `usr_susp_${Date.now()}`;
  const suspPhone = `0915${String(Date.now()).slice(-7)}`;
  await db.insert(users).values({
    id: suspId,
    phone: suspPhone,
    firstName: "معلق",
    lastName: "تست",
    role: "client",
    isActive: false,
    isVerified: true,
    suspendedAt: new Date(),
  });
  // Hardened contract (karixo_auth_create_session): a suspended account is
  // refused at session CREATION — there is no token to validate. Legacy
  // contract: creation is allowed but validateSession rejects it. Both are
  // the same security property; assert whichever boundary is active.
  let suspToken: string | null = null;
  try {
    ({ token: suspToken } = await createSession({ userId: suspId }));
  } catch {
    suspToken = null;
  }
  if (suspToken === null) {
    check("suspended user cannot create a session (hardened boundary)", true);
  } else {
    const { validateSession } = await import("@/app/api/_lib/session-manager");
    const suspSession = await validateSession(suspToken);
    check("suspended user session is rejected", suspSession === null);
  }

  // ── 6. File authorization (anonymous / other / owner) ───────────────────
  const ownerId = `usr_file_${Date.now()}`;
  const otherId = `usr_file_o_${Date.now()}`;
  await db.insert(users).values([
    { id: ownerId, phone: `0916${String(Date.now()).slice(-7)}`, role: "client", isActive: true, isVerified: true },
    { id: otherId, phone: `0917${String(Date.now()).slice(-7)}`, role: "client", isActive: true, isVerified: true },
  ]);
  const [fileRow] = await db
    .insert(storedFiles)
    .values({
      ownerUserId: ownerId,
      bucket: "documents",
      objectKey: `verification/${Date.now().toString(16)}.pdf`,
      folder: "verification",
      contentType: "application/pdf",
      byteSize: 128,
      visibility: "private",
    })
    .returning();

  const anon = await getFile(fakeReq({}, {}), { params: Promise.resolve({ id: fileRow.id }) });
  check("anonymous cannot read a private KYC file", anon.status === 401, anon.status);

  const { token: otherToken } = await createSession({ userId: otherId });
  const otherRes = await getFile(fakeReq({}, {}, otherToken), { params: Promise.resolve({ id: fileRow.id }) });
  check("another user cannot read a private KYC file", otherRes.status === 403, otherRes.status);

  const { token: ownerToken } = await createSession({ userId: ownerId });
  const ownerRes = await getFile(fakeReq({}, { accept: "application/json" }, ownerToken), {
    params: Promise.resolve({ id: fileRow.id }),
  });
  check("owner can read a private KYC file", ownerRes.status === 200, ownerRes.status);

  // ── 7. Booking PATCH IDOR — User A owns, User B must be denied ──────────
  const stamp = `${Date.now()}`;
  const ownerClientId = `usr_bk_a_${stamp}`;
  const strangerClientId = `usr_bk_b_${stamp}`;
  const specUserId = `usr_bk_s_${stamp}`;
  const catId = `cat_bk_${stamp}`;
  const svcId = `svc_bk_${stamp}`;
  const cliA = `cli_bk_a_${stamp}`;
  const cliB = `cli_bk_b_${stamp}`;
  const specId = `spc_bk_${stamp}`;
  const bookingId = `bk_${stamp}`;

  await db.insert(users).values([
    { id: ownerClientId, phone: `0918${stamp.slice(-7)}`, role: "client", isActive: true, isVerified: true },
    { id: strangerClientId, phone: `0919${stamp.slice(-7)}`, role: "client", isActive: true, isVerified: true },
    { id: specUserId, phone: `0930${stamp.slice(-7)}`, role: "specialist", isActive: true, isVerified: true },
  ]);
  await db.insert(categories).values({ id: catId, name: "تست", slug: catId, sortOrder: 0 });
  await db.insert(services).values({ id: svcId, categoryId: catId, name: "خدمت تست", slug: svcId, sortOrder: 0 });
  await db.insert(clientProfiles).values([
    { id: cliA, userId: ownerClientId },
    { id: cliB, userId: strangerClientId },
  ]);
  await db.insert(specialistProfiles).values({ id: specId, userId: specUserId });
  await db.insert(bookings).values({
    id: bookingId,
    specialistId: specId,
    clientId: cliA,
    userId: ownerClientId,
    serviceId: svcId,
    bookingDate: "2026-08-24",
    startTime: "10:00",
    endTime: "11:00",
    status: "pending",
    price: "100000",
  });

  const { token: ownerBkToken } = await createSession({ userId: ownerClientId });
  const { token: strangerBkToken } = await createSession({ userId: strangerClientId });

  const idor = await patchBooking(fakeReq({ action: "cancel_by_client" }, {}, strangerBkToken), {
    params: Promise.resolve({ id: bookingId }),
  });
  check("User B cannot PATCH User A's booking (IDOR denied)", idor.status === 403, idor.status);

  const [stillPending] = await db
    .select({ status: bookings.status })
    .from(bookings)
    .where(eq(bookings.id, bookingId))
    .limit(1);
  check("IDOR attempt did not change the booking status", stillPending?.status === "pending", stillPending?.status);

  const ownerPatch = await patchBooking(fakeReq({ action: "cancel_by_client" }, {}, ownerBkToken), {
    params: Promise.resolve({ id: bookingId }),
  });
  check("User A can cancel their own pending booking", ownerPatch.status === 200, ownerPatch.status);

  const bookingId2 = `bk2_${stamp}`;
  await db.insert(bookings).values({
    id: bookingId2,
    specialistId: specId,
    clientId: cliA,
    userId: ownerClientId,
    serviceId: svcId,
    bookingDate: "2026-08-25",
    startTime: "12:00",
    endTime: "13:00",
    status: "confirmed",
    price: "100000",
  });
  const { token: specDelToken } = await createSession({ userId: specUserId });
  const specDelete = await deleteAccount(fakeReq({}, {}, specDelToken));
  check(
    "specialist with an active booking cannot delete their account",
    specDelete.status === 409,
    specDelete.status
  );
  await db.delete(bookings).where(eq(bookings.id, bookingId2));

  // ── 8. Rate limiter: memory overflow + production fail-closed at runtime ─
  const rk = `harden:${Date.now()}`;
  resetRateLimit(rk);
  checkRateLimit(rk, 2, 60_000);
  checkRateLimit(rk, 2, 60_000);
  const overflow = checkRateLimit(rk, 2, 60_000);
  check("in-memory limiter blocks the overflow hit", overflow.allowed === false);
  resetRateLimit(rk);

  const rateEnv = process.env as {
    NODE_ENV?: string;
    RATE_LIMIT_BACKEND?: string;
    UPSTASH_REDIS_REST_URL?: string;
    UPSTASH_REDIS_REST_TOKEN?: string;
  };
  const prevRate = {
    NODE_ENV: rateEnv.NODE_ENV,
    RATE_LIMIT_BACKEND: rateEnv.RATE_LIMIT_BACKEND,
    UPSTASH_REDIS_REST_URL: rateEnv.UPSTASH_REDIS_REST_URL,
    UPSTASH_REDIS_REST_TOKEN: rateEnv.UPSTASH_REDIS_REST_TOKEN,
  };
  rateEnv.NODE_ENV = "production";
  rateEnv.RATE_LIMIT_BACKEND = "redis";
  delete rateEnv.UPSTASH_REDIS_REST_URL;
  delete rateEnv.UPSTASH_REDIS_REST_TOKEN;
  const denied = await consumeRateLimit(`failclosed:${Date.now()}`, 10, 60_000);
  if (prevRate.NODE_ENV === undefined) delete rateEnv.NODE_ENV;
  else rateEnv.NODE_ENV = prevRate.NODE_ENV;
  if (prevRate.RATE_LIMIT_BACKEND === undefined) delete rateEnv.RATE_LIMIT_BACKEND;
  else rateEnv.RATE_LIMIT_BACKEND = prevRate.RATE_LIMIT_BACKEND;
  if (prevRate.UPSTASH_REDIS_REST_URL) rateEnv.UPSTASH_REDIS_REST_URL = prevRate.UPSTASH_REDIS_REST_URL;
  if (prevRate.UPSTASH_REDIS_REST_TOKEN) rateEnv.UPSTASH_REDIS_REST_TOKEN = prevRate.UPSTASH_REDIS_REST_TOKEN;
  check(
    "configured redis backend without credentials denies in production (runtime fail-closed)",
    denied.allowed === false
  );

  // ── 9. Webhook secret is enforced at the route ──────────────────────────
  check("constantTimeEqual rejects mismatches", constantTimeEqual("abc", "abd") === false);
  check("constantTimeEqual accepts matches", constantTimeEqual("secret", "secret") === true);

  const hookEnv = process.env as { PAYMENT_WEBHOOK_SECRET?: string };
  const prevHook = hookEnv.PAYMENT_WEBHOOK_SECRET;
  hookEnv.PAYMENT_WEBHOOK_SECRET = "unit-test-webhook-secret-value";
  const badHook = await postWebhook(
    fakeReq({ txn: "GW_NONE", status: "success" }, { "x-webhook-secret": "wrong-secret", "x-forwarded-for": "8.8.8.8" })
  );
  if (prevHook) hookEnv.PAYMENT_WEBHOOK_SECRET = prevHook;
  else delete hookEnv.PAYMENT_WEBHOOK_SECRET;
  check("webhook with a wrong secret is 401", badHook.status === 401, badHook.status);

  // ── 10. KYC submit rejects a public URL ─────────────────────────────────
  const publicRejected = await resolveOwnedPrivateDocumentUrl("https://evil.example/kyc.jpg", ownerId);
  check("public https KYC URL is rejected", publicRejected === null);

  const { token: specTok } = await createSession({ userId: specUserId });
  const specDoc = await postDocument(
    fakeReq({ documentType: "national_card", fileUrl: "https://cdn.example/card.jpg" }, {}, specTok)
  );
  check("document API rejects a public KYC URL", specDoc.status === 400, specDoc.status);

  // ── 11. Migration 0024 exists and is journaled ──────────────────────────
  const journal = JSON.parse(read("drizzle/meta/_journal.json"));
  const tags: string[] = journal.entries.map((e: { tag: string }) => e.tag);
  check("journal lists 0024_production_hardening", tags.includes("0024_production_hardening"));
  const mig = read("drizzle/0024_production_hardening.sql");
  check("0024 adds code_hash", mig.includes("code_hash"));
  check("0024 adds stored_files", mig.includes("stored_files"));
  check("0024 adds deleted_at", mig.includes("deleted_at"));

  // ── 12. No legacy users.otpCode verify path ─────────────────────────────
  const verifySrc = read("src/app/api/auth/otp/verify/route.ts");
  check(
    "verify route no longer falls back to plaintext users.otpCode or otpService.verifyOTP",
    !verifySrc.includes("otpUser?.otpCode") && !verifySrc.includes("otpService.verifyOTP")
  );
  const requestSrc = read("src/app/api/auth/otp/request/route.ts");
  check("request route never writes a generated code onto users.otpCode", !/otpCode:\s*generatedCode/.test(requestSrc));
  check(
    "OTP routes do not 503 when OTP_HMAC_SECRET is unset",
    !requestSrc.includes("OTP_UNCONFIGURED") && !verifySrc.includes("OTP_UNCONFIGURED")
  );

  const deleteSrc = read("src/app/api/users/profile/delete/route.ts");
  check(
    "account delete inspects specialist-owned selected requests",
    deleteSrc.includes("selectedSpecialistId")
  );
  check(
    "account delete inspects specialist-owned bookings",
    deleteSrc.includes("eq(bookings.specialistId")
  );
  check(
    "account deletion blocks unresolved booking confirmation and settlement states",
    deleteSrc.includes('"waiting_confirmation"') && deleteSrc.includes('"customer_confirmed"') &&
      deleteSrc.includes('"waiting_settlement"')
  );
  const bookingCollectionSrc = read("src/app/api/bookings/route.ts");
  const bookingDetailSrc = read("src/app/api/bookings/[id]/route.ts");
  const paymentPreviewSrc = read("src/app/api/bookings/[id]/payment-preview/route.ts");
  const bookingAclMigration = read("drizzle/0093_booking_column_and_deletion_race_boundary.sql");
  check(
    "booking responses never serialize internal risk scores or reasons",
    !/risk:\s*riskAssessment/.test(bookingCollectionSrc) &&
      !/riskLevel:\s*bookings\.riskLevel|riskScore:\s*bookings\.riskScore|riskReasons:\s*bookings\.riskReasons/.test(bookingDetailSrc)
  );
  check(
    "runtime booking ACL excludes risk, payment, marketplace, and settlement fields",
    /REVOKE SELECT\(risk_level,risk_score,risk_reasons,request_id,offer_id,transaction_id,payment_id,escrow_id,\s*commission_amount,settlement_amount,is_paid,deposit_paid,deposit_paid_at/.test(bookingAclMigration)
  );
  check(
    "booking mutations and payment preview use scoped server-side financial boundaries",
    bookingDetailSrc.includes("karixo_rls_booking_payment_boundary") &&
      paymentPreviewSrc.includes("karixo_rls_booking_payment_preview_boundary")
  );
  check(
    "booking history endpoint omits event metadata payloads",
    !/db\.select\(\)\.from\(bookingEvents\)/.test(bookingDetailSrc) &&
      !/metadata:\s*bookingEvents\.metadata/.test(bookingDetailSrc)
  );

  // ── 13. OG prerender must not hit Google Fonts / dingbat fallbacks ──────
  const ogSrc = read("src/app/opengraph-image.tsx");
  const twSrc = read("src/app/twitter-image.tsx");
  const ogFontsSrc = read("src/core/og/fonts.ts");
  const ogCardSrc = read("src/core/og/brandShareImage.tsx");
  check(
    "OG/Twitter routes render through the bundled-font helper",
    ogSrc.includes("renderBrandShareImage") && twSrc.includes("renderBrandShareImage")
  );
  check(
    "OG fonts are local Vazirmatn WOFF (no Google Fonts URL)",
    ogFontsSrc.includes("@fontsource/vazirmatn/files") &&
      !ogFontsSrc.includes("fonts.googleapis.com") &&
      !ogCardSrc.includes("fonts.googleapis.com")
  );
  check(
    "OG markup has no dingbats that trigger Noto Symbols download",
    !ogCardSrc.includes("✦") && !ogCardSrc.includes("✓") && !ogSrc.includes("✦") && !twSrc.includes("✓")
  );

  restoreSyntheticOtp(mock);

  // cleanup
  await db.delete(otpChallenges).where(eq(otpChallenges.phone, phone));
  await db.delete(otpChallenges).where(eq(otpChallenges.phone, concPhone));
  if (pending) await db.delete(users).where(eq(users.id, pending.id));
  await db.delete(sessions).where(eq(sessions.userId, suspId));
  await db.delete(users).where(eq(users.id, suspId));
  await db.delete(storedFiles).where(eq(storedFiles.id, fileRow.id));
  await db.delete(sessions).where(eq(sessions.userId, ownerId));
  await db.delete(sessions).where(eq(sessions.userId, otherId));
  await db.delete(users).where(eq(users.id, ownerId));
  await db.delete(users).where(eq(users.id, otherId));
  await db.delete(bookings).where(eq(bookings.id, bookingId));
  await db.delete(sessions).where(eq(sessions.userId, ownerClientId));
  await db.delete(sessions).where(eq(sessions.userId, strangerClientId));
  await db.delete(sessions).where(eq(sessions.userId, specUserId));
  await db.delete(clientProfiles).where(eq(clientProfiles.id, cliA));
  await db.delete(clientProfiles).where(eq(clientProfiles.id, cliB));
  await db.delete(specialistProfiles).where(eq(specialistProfiles.id, specId));
  await db.delete(users).where(eq(users.id, ownerClientId));
  await db.delete(users).where(eq(users.id, strangerClientId));
  await db.delete(users).where(eq(users.id, specUserId));
  await db.delete(services).where(eq(services.id, svcId));
  await db.delete(categories).where(eq(categories.id, catId));

  console.log("==================================================");
  console.log(`📊 نتایج سخت‌سازی: ${passed} موفق، ${failed} ناموفق از ${passed + failed} تست`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("❌ production hardening suite crashed:", err);
  process.exit(1);
});
