import { generate } from "otplib";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { runBillingFixtures } from "./identity-billing-pg";
import { runAssuranceFixtures } from "./identity-assurance-pg";
import { test } from "node:test";
import { IDENTITY_POLICY, type IdentityClaim } from "@/core/identity/domain";
import { syntheticApiIr } from "@/services/identity/apiir";
import { IdentityPilot, PilotError } from "@/services/identity/pilot";
import { identityFingerprint, recordPilotOtpProof } from "@/services/identity/otp-proof";
import { hashToken, SESSION_COOKIE } from "@/app/api/_lib/session-manager";
import { NextRequest } from "next/server";
import { freshSessionStepUp, passkeyStepUpBinding, recordBoundStepUp, reviewIntentHash } from "@/services/auth/step-up-service";

const socket = process.env.IDENTITY_FIXTURE_SOCKET;
if (!socket || !/^\/tmp\/karixo-identity-fixture\.[a-z0-9]+\/sock$/i.test(socket) ||
  process.env.DATABASE_URL !== `postgresql://identity_test@localhost/postgres?host=${socket}` || process.env.NODE_ENV !== "test") throw new Error("ISOLATED_IDENTITY_FIXTURE_REQUIRED");
const pool = new Pool({ host: socket, user: "identity_test", database: "postgres", max: 6 });
const claim: IdentityClaim = { nationalCode: "0012345679", birthDate: "1370/1/1", firstName: "علی", lastName: "نوری", fatherName: "حسن" };
const key = Buffer.alloc(32, 9);
const actors = ["race", "change-phone", "change-national", "legacy-phone", "staff", "no-proof", "deleted", "synthetic-positive", "allowlisted-customer"].map((id, i) => {
  const token = `fixture-session-token-${id}-${randomUUID()}`;
  return { id, token, tokenHash: hashToken(token), phone: `0900000060${i}` };
});
const [race, changePhone, changeNational, legacyPhone, staff, noProof, deleted, syntheticPositive, customer] = actors;
const up = readFileSync("drizzle/pending/0053_identity_pilot.sql", "utf8");
const down = readFileSync("drizzle/pending/0053_identity_pilot.down.sql", "utf8");
const count = async (sql: string, params: string[] = []) => Number((await pool.query(sql, params)).rows[0].n);
const seed = async (actor: typeof race, national: string) => pool.query(`INSERT INTO identity_profiles(user_id,version,state,national_fingerprint,phone_fingerprint,claim_fingerprint,policy_version,verified_at,expires_at)
  VALUES($1,1,'VERIFIED',$2,$3,$4,$5,now(),now()+interval '1 day')`, [actor.id, identityFingerprint(key, "national", national),
  identityFingerprint(key, "phone", actor.phone), identityFingerprint(key, "claim", "fixture-only"), IDENTITY_POLICY]);

test("Identity pilot on real isolated PostgreSQL after standard app migrations", async (t) => {
  let started!: () => void, release!: () => void, dispatched = 0;
  const inFlight = new Promise<void>((resolve) => { started = resolve; });
  const response = new Promise<void>((resolve) => { release = resolve; });
  const provider = syntheticApiIr(async () => { dispatched++; started(); await response; return Response.json({ success: true, data: false }); });
  const pilot = new IdentityPilot(pool, key, provider);
  try {
    for (const actor of actors) {
      await pool.query("INSERT INTO users(id,phone,role,is_verified,phone_verified_at) VALUES($1,$2,$3,true,now())", [actor.id, actor.phone, actor === staff ? "admin" : actor === customer ? "client" : "specialist"]);
      await pool.query("INSERT INTO sessions(id,user_id,token_hash,expires_at) VALUES($1,$1,$2,now()+interval '1 day')", [actor.id, actor.tokenHash]);
    }
    const baseline = (await pool.query("SELECT id,phone,role,phone_verified_at FROM users ORDER BY id")).rows;
    await t.test("0053 is additive; existing users/OTP and sessions are not rewritten", async () => {
      await pool.query(up);
      await pool.query(readFileSync("drizzle/pending/0054_identity_assurance.sql", "utf8"));
      assert.deepEqual((await pool.query("SELECT id,phone,role,phone_verified_at FROM users ORDER BY id")).rows, baseline);
      assert.equal(await count("SELECT count(*) n FROM identity_profiles"), 0);
      assert.equal(await count("SELECT count(*) n FROM sessions"), actors.length);
    });
    Object.assign(process.env, { CONTEXT: "deploy-preview", WEB_AUTHN_ORIGIN: "https://example.invalid", KARIXO_IDENTITY_PILOT: "isolated-staging", IDENTITY_STAGING_USER_IDS: actors.map((a) => a.id).join(","), IDENTITY_HMAC_KEY: key.toString("hex") });
    for (const actor of actors.filter((a) => a !== noProof)) await recordPilotOtpProof({ userId: actor.id, token: actor.token, phone: actor.phone, role: actor === staff ? "admin" : actor === customer ? "client" : "specialist" });
    await t.test("Allowlisted customer can use normal OTP and profile without entering KYC", async () => {
      const otpRequest = (await import("@/app/api/auth/otp/request/route")).POST;
      const otpVerify = (await import("@/app/api/auth/otp/verify/route")).POST;
      const { otpService } = await import("@/services/otp/otp-service");
      const identity = await import("@/app/api/identity/me/route");
      const profile = await import("@/app/api/users/profile/route");
      const body = (path: string, data: object, method = "POST", token?: string) => new NextRequest(`https://example.invalid${path}`, {
        method, headers: { origin: "https://example.invalid", "Content-Type": "application/json", ...(token ? { cookie: `${SESSION_COOKIE}=${token}` } : {}) }, body: JSON.stringify(data),
      });
      let deliveryCode: string | undefined;
      const original = otpService.sendOTP;
      otpService.sendOTP = async (phone, code) => { assert.equal(phone, customer.phone); deliveryCode = code; return { success: true, message: "fixture-only" }; };
      try {
        assert.equal((await otpRequest(body("/api/auth/otp/request", { phone: customer.phone }))).status, 200);
      } finally { otpService.sendOTP = original; }
      assert.ok(deliveryCode, "customer OTP was sent through ordinary delivery, not the pilot lane");
      const login = await otpVerify(body("/api/auth/otp/verify", { phone: customer.phone, code: deliveryCode }));
      assert.equal(login.status, 200);
      assert.ok(login.cookies.get(SESSION_COOKIE)?.value);
      assert.equal(await count("SELECT count(*) n FROM identity_otp_session_proofs p JOIN sessions s ON s.id=p.session_id WHERE s.user_id=$1", [customer.id]), 0);
      await assert.rejects(() => pilot.status(customer), { code: "ACCOUNT_REQUIRED" });
      await assert.rejects(() => pilot.verify(customer, claim, randomUUID()), { code: "ACCOUNT_REQUIRED" });
      const path = "https://example.invalid/api/identity/me";
      const token = login.cookies.get(SESSION_COOKIE)!.value;
      const headers = { cookie: `${SESSION_COOKIE}=${token}` };
      assert.equal((await identity.GET(new NextRequest(path, { headers }))).status, 404);
      assert.equal((await identity.POST(body("/api/identity/me", { action: "verify", ...claim }, "POST", token))).status, 404);
      await pool.query("INSERT INTO client_profiles(id,user_id,national_code) VALUES($1,$1,$2)", [customer.id, "0000000001"]);
      const read = await profile.GET(new NextRequest(`https://example.invalid/api/users/profile?userId=${race.id}`, { headers }));
      assert.equal(read.status, 200);
      const readJson = await read.json();
      assert.equal(readJson.data.id, customer.id, "profile lookup is always bound to the authenticated session, never a query parameter");
      assert.equal(readJson.data.phone, customer.phone);
      assert.equal(Object.hasOwn(readJson.data, "nationalCode"), false);
      for (const forbidden of ["passwordHash", "password_hash", "otp", "refreshToken", "sessionToken", "recoveryCodes", "secretEncrypted"]) {
        assert.equal(Object.hasOwn(readJson.data, forbidden), false, `profile snapshot does not disclose ${forbidden}`);
      }
      const update = await profile.PATCH(body("/api/users/profile", { address: "Fixture address" }, "PATCH", token));
      assert.equal(update.status, 200);
      assert.equal(Object.hasOwn((await update.json()).data, "nationalCode"), false);
      for (const protectedPayload of [
        { userId: race.id, firstName: "Attacker" }, { role: "admin" }, { isActive: false },
        { isVerified: true }, { phone: "09000000000" }, { nationalCode: "0000000002" },
        { passwordHash: "stolen" }, { recoveryCodes: ["stolen"] },
      ]) {
        const refused = await profile.PATCH(body("/api/users/profile", protectedPayload, "PATCH", token));
        assert.equal(refused.status, 400, `mass-assignment field rejected: ${Object.keys(protectedPayload).join()}`);
      }
      assert.deepEqual((await pool.query("SELECT address,national_code FROM client_profiles WHERE user_id=$1", [customer.id])).rows[0], { address: "Fixture address", national_code: "0000000001" });
      const [concurrentA, concurrentB] = await Promise.all([
        profile.PATCH(body("/api/users/profile", { firstName: "Concurrent first" }, "PATCH", token)),
        profile.PATCH(body("/api/users/profile", { lastName: "Concurrent last" }, "PATCH", token)),
      ]);
      assert.equal(concurrentA.status, 200);
      assert.equal(concurrentB.status, 200);
      const afterConcurrent = await profile.GET(new NextRequest("https://example.invalid/api/users/profile", { headers }));
      const afterConcurrentJson = await afterConcurrent.json();
      assert.equal(afterConcurrentJson.data.firstName, "Concurrent first");
      assert.equal(afterConcurrentJson.data.lastName, "Concurrent last", "concurrent partial writes preserve both independently modified fields");
      assert.equal(dispatched, 0);
    });
    await t.test("Staff session is refused and legacy OTP timestamp without scoped proof is insufficient", async () => {
      await assert.rejects(() => pilot.status(staff), (e) => e instanceof PilotError && e.code === "ACCOUNT_REQUIRED");
      await assert.rejects(() => pilot.verify(noProof, claim, randomUUID()), (e) => e instanceof PilotError && e.code === "FRESH_OTP_REQUIRED");
      assert.equal((await pilot.status(race)).freshOtp, true);
    });
    await t.test("Concurrent different keys and same-key replay issue at most one request; status resumes on a new service instance", async () => {
      const idem = randomUUID();
      const current = pilot.verify(race, claim, idem);
      try {
        await Promise.race([inFlight, current.then(() => { throw new Error("No provider dispatch"); })]);
        assert.equal((await new IdentityPilot(pool, key, provider).status(race)).status, "PENDING");
        const also = await Promise.all([pilot.verify(race, claim, idem), pilot.verify(race, claim, randomUUID())]);
        assert.deepEqual(also, ["PENDING", "PENDING"]);
      } finally { release(); }
      assert.equal(await current, "MISMATCH");
      assert.equal(await pilot.verify(race, claim, idem), "MISMATCH");
      assert.equal(dispatched, 1);
      const resumed = await new IdentityPilot(pool, key, provider).status(race);
      assert.equal(resumed.level, 0);
      assert.equal(resumed.status, "MISMATCH");
      assert.deepEqual(resumed.steps.map((step) => step.step).sort(), ["otp", "shahkar"]);
      assert.equal(await count("SELECT count(*) n FROM identity_provider_requests"), 1);
      assert.equal(await count("SELECT count(*) n FROM identity_provider_results"), 1);
      await assert.rejects(() => pilot.verify(race, { ...claim, fatherName: "حمید" }, idem), (e) => e instanceof PilotError && e.code === "REQUEST_KEY_REUSED");
    });
    await t.test("A positive synthetic result cannot write a Verified profile", async () => {
      const mock = syntheticApiIr(async () => Response.json({ success: true, data: true }));
      const p = new IdentityPilot(pool, key, mock);
      assert.equal(await p.verify(syntheticPositive, claim, randomUUID()), "INCOMPLETE");
      assert.equal((await p.status(syntheticPositive)).level, 0);
    });
    await t.test("Verified national fingerprint has a database unique constraint", async () => {
      // Direct SQL sets up state-transition fixtures; this is not an adapter or application grant.
      await seed(changePhone, "fixture-A");
      await assert.rejects(() => seed(changeNational, "fixture-A"), { code: "23505" });
      await seed(changeNational, "fixture-B");
      await seed(legacyPhone, "fixture-C");
      await seed(deleted, "fixture-D");
    });
    for (const [actor, kind] of [[changePhone, "PHONE"], [changeNational, "NATIONAL_CODE"]] as const) {
      await t.test(`Formal ${kind} request invalidates the pilot level without mutating account fields`, async () => {
        await pilot.requestChange(actor, kind);
        assert.equal((await pilot.status(actor)).status, "MANUAL_REVIEW");
        assert.equal((await pilot.status(actor)).level, 0);
        assert.equal((await pool.query("SELECT phone FROM users WHERE id=$1", [actor.id])).rows[0].phone, actor.phone);
        assert.equal((await pool.query("SELECT state,version FROM identity_profiles WHERE user_id=$1", [actor.id])).rows[0].version, 2);
        await assert.rejects(() => pilot.verify(actor, claim, randomUUID()), (e) => e instanceof PilotError && e.code === "CHANGE_REVIEW");
      });
    }
    await t.test("Out-of-band phone change then reversal cannot restore old proof", async () => {
      await pool.query("UPDATE users SET phone=$2 WHERE id=$1", [legacyPhone.id, "09000000799"]);
      await pool.query("UPDATE users SET phone=$2 WHERE id=$1", [legacyPhone.id, legacyPhone.phone]);
      const after = await pilot.status(legacyPhone);
      assert.equal(after.level, 0);
      assert.equal(after.freshOtp, false);
    });
    await t.test("Direct HTTP handlers deny strangers, CSRF, field/level injection, and unapproved provider calls", async () => {
      const handler = await import("@/app/api/identity/me/route");
      const url = "https://example.invalid/api/identity/me";
      const cookie = `${SESSION_COOKIE}=${race.token}`;
      const send = (body: object, origin = "https://example.invalid") => handler.POST(new NextRequest(url, { method: "POST", headers: { cookie, origin, "Content-Type": "application/json" }, body: JSON.stringify(body) }));
      assert.equal((await handler.GET(new NextRequest(url))).status, 404);
      const status = await handler.GET(new NextRequest(url, { headers: { cookie } }));
      assert.equal(status.headers.get("cache-control"), "private, no-store");
      assert.equal((await status.json()).canVerify, false);
      assert.equal((await send({ action: "change", kind: "NATIONAL_CODE" }, "https://another.invalid")).status, 403);
      assert.equal((await send({ action: "change", kind: "NATIONAL_CODE", level: 3 })).status, 400);
      const attempt = await send({ action: "verify", idempotencyKey: randomUUID(), consent: "identity-basic-purpose-v1", ...claim });
      assert.equal(attempt.status, 503);
      assert.equal((await attempt.json()).error, "PROVIDER_UNAVAILABLE");
    });
    await t.test("Reviewer queue requires staff permission, pilot enrollment and step-up; safe results are audited", async () => {
      const handler = await import("@/app/api/identity/admin/route");
      const call = (actor: typeof race, suffix = "") => handler.GET(new NextRequest(`https://example.invalid/api/identity/admin${suffix}`, { headers: { cookie: `${SESSION_COOKIE}=${actor.token}` } }));
      Object.assign(process.env, { IDENTITY_STAGING_REVIEWER_IDS: `${staff.id},${race.id}` });
      assert.equal((await call(race)).status, 403);
      assert.equal((await (await call(staff)).json()).error, "STEP_UP_REQUIRED");
      assert.equal(await recordBoundStepUp({...staff,role:"admin"},"totp"),true);
      const response = await call(staff, "?status=MISMATCH");
      assert.equal(response.status, 200);
      const { cases } = await response.json();
      assert.equal(cases.length, 1);
      assert.equal(cases[0].user_id, undefined);
      assert.equal(cases[0].claim_fingerprint, undefined);
      assert.equal((await call(staff, `?case=${cases[0].id}`)).status,400);
      const intent={type:"case-read",id:cases[0].id} as const;
      assert.equal(await recordBoundStepUp({...staff,role:"admin"},"totp",reviewIntentHash(intent)),true);
      const detail = await handler.POST(new NextRequest("https://example.invalid/api/identity/admin",{method:"POST",headers:{origin:"https://example.invalid",cookie:`${SESSION_COOKIE}=${staff.token}`,"Content-Type":"application/json"},body:JSON.stringify(intent)}));
      assert.equal(detail.status, 200);
      assert.equal((await detail.json()).steps.length, 2);
      assert.equal(await count("SELECT count(*) n FROM identity_staff_access_logs"), 2);
      await pool.query("UPDATE users SET role='client' WHERE id=$1", [race.id]);
      try {
        assert.deepEqual((await (await call(staff, "?status=MISMATCH")).json()).cases, []);
        assert.equal(await recordBoundStepUp({...staff,role:"admin"},"totp",reviewIntentHash(intent)),true);
        const hidden=await handler.POST(new NextRequest("https://example.invalid/api/identity/admin",{method:"POST",headers:{origin:"https://example.invalid",cookie:`${SESSION_COOKIE}=${staff.token}`,"Content-Type":"application/json"},body:JSON.stringify(intent)}));
        assert.equal(hidden.status,404);
      } finally { await pool.query("UPDATE users SET role='specialist' WHERE id=$1", [race.id]); }

    });
    await t.test("MFA proofs reject legacy rows, revoked and cross-session use, role drift, expiry and TOTP replay",async()=>{
      const { enrollTotp, verifyTotpCode }=await import("@/services/otp/totp");
      const totp=await import("@/app/api/auth/stepup/totp/verify/route");
      const status=await import("@/app/api/auth/stepup/status/route");
      const verifier=await import("@/services/webauthn/webauthn-service");
      process.env.OTP_HMAC_SECRET="isolated-identity-step-up-fixture-key-not-live";
      const actor={id:staff.id,role:"admin",tokenHash:staff.tokenHash};
      const tokenB=randomUUID(),hashB=hashToken(tokenB);
      await pool.query("DELETE FROM auth_step_ups WHERE user_id=$1",[actor.id]);
      await pool.query("INSERT INTO sessions(id,user_id,token_hash,expires_at) VALUES('staff-b',$1,$2,now()+interval '1 hour')",[staff.id,hashB]);
      await pool.query("INSERT INTO auth_step_ups(id,user_id,method,assurance,expires_at) VALUES('legacy-unbound',$1,'totp','totp',now()+interval '1 hour')",[actor.id]);
      const cookie=(token:string)=>`${SESSION_COOKIE}=${token}`;
      const fresh=async (token:string)=>(await (await status.GET(new NextRequest("https://example.invalid/api/auth/stepup/status",{headers:{cookie:cookie(token)}}))).json()).data?.fresh;
      const verify=(session:string,body:object,origin="https://example.invalid")=>totp.POST(new NextRequest("https://example.invalid/api/auth/stepup/totp/verify",{method:"POST",headers:{cookie:cookie(session),origin,"Content-Type":"application/json"},body:JSON.stringify(body)}));
      try {
        assert.equal(await fresh(staff.token),false);
        const {secret}=await enrollTotp(staff.id,"fixture");
        const code=await generate({secret});
        assert.equal(await verifyTotpCode(staff.id,code),true);
        // TOTP is single-use per time step: the login check above consumed this
        // step, so the step-up proof must come from the following step.
        const stepUpCode=await generate({secret,epoch:Math.floor(Date.now()/30_000)*30+30});
        assert.equal((await verify(staff.token,{token:stepUpCode},"https://other.invalid")).status,403);
        assert.equal((await verify(staff.token,{token:stepUpCode})).status,200);
        assert.equal(await fresh(staff.token),true);
        assert.equal(await fresh(tokenB),false);
        assert.equal((await verify(tokenB,{token:code,intent:{type:"case-read",id:randomUUID()}})).status,400);
        await pool.query("UPDATE users SET role='moderator' WHERE id=$1",[staff.id]);
        assert.equal(await freshSessionStepUp(staff.id,staff.tokenHash),null);
        assert.equal(await recordBoundStepUp(actor,"totp"),false);
        await pool.query("UPDATE users SET role='admin' WHERE id=$1",[staff.id]);
        await pool.query("UPDATE auth_step_ups SET expires_at=now()-interval '1 sec' WHERE session_id=$1",[staff.id]);
        assert.equal(await fresh(staff.token),false);
        assert.equal(await recordBoundStepUp({...actor,tokenHash:hashB},"totp"),true);
        await pool.query("UPDATE sessions SET revoked_at=now() WHERE id='staff-b'");
        assert.equal(await freshSessionStepUp(staff.id,hashB),null);
        assert.equal(await recordBoundStepUp({...actor,tokenHash:hashB},"totp"),false);
        const target={type:"case-read",id:randomUUID()} as const;
        const targetHash=reviewIntentHash(target), binding=passkeyStepUpBinding(staff.tokenHash,actor.role,targetHash);
        const challenge=await verifier.createWebAuthnChallenge({purpose:"stepup",userId:staff.id,stepUpBinding:binding});
        const claim=(stepUpBinding:string)=>verifier.consumeWebAuthnChallenge({challenge,purpose:"stepup",userId:staff.id,stepUpBinding});
        assert.equal(await claim(passkeyStepUpBinding(hashB,actor.role,targetHash)),null);
        assert.equal(await claim(passkeyStepUpBinding(staff.tokenHash,"moderator",targetHash)),null);
        assert.equal(await claim(passkeyStepUpBinding(staff.tokenHash,actor.role,null)),null);
        const claims=await Promise.all([claim(binding),claim(binding)]);
        assert.equal(claims.filter(Boolean).length,1);
      } finally {
        await pool.query("UPDATE users SET role='admin' WHERE id=$1",[staff.id]);
        await pool.query("DELETE FROM sessions WHERE id='staff-b'");
        await pool.query("DELETE FROM auth_step_ups WHERE user_id=$1",[actor.id]);
        await pool.query("DELETE FROM totp_secrets WHERE user_id=$1",[actor.id]);
      }
    });
    await runAssuranceFixtures(t,pool,drizzle(pool),key,claim,staff);
    await runBillingFixtures(t,pool,key,claim);
    await t.test("Existing soft delete erases pilot proof/cases by cascade; down preserves app rows", async () => {
      await pool.query("UPDATE users SET deleted_at=now() WHERE id=$1", [deleted.id]);
      assert.equal(await count("SELECT count(*) n FROM identity_profiles WHERE user_id=$1", [deleted.id]), 0);
      assert.equal(await count("SELECT count(*) n FROM identity_otp_session_proofs WHERE session_id=$1", [deleted.id]), 0);
      const baseSessions = () => count("SELECT count(*) n FROM sessions WHERE user_id=ANY($1::text[])", ["{"+actors.map((a)=>a.id).join(",")+"}"]);
      const sessionsBeforeDown = await baseSessions();
      const beforeDown = (await pool.query("SELECT id,phone,role,deleted_at FROM users ORDER BY id")).rows;
      await pool.query(readFileSync("drizzle/pending/0054_identity_assurance.down.sql", "utf8"));
      assert.equal(await count("SELECT count(*) n FROM identity_verification_cases WHERE status='MISMATCH'"), 1);
      await pool.query(down);
      assert.deepEqual((await pool.query("SELECT id,phone,role,deleted_at FROM users ORDER BY id")).rows, beforeDown);
      assert.equal((await pool.query("SELECT to_regclass('identity_profiles') a")).rows[0].a, null);
      assert.equal(sessionsBeforeDown, actors.length + 1);
      assert.equal(await baseSessions(), sessionsBeforeDown);
    });
  } finally {
    await pool.end();
    const db = await import("@/db");
    await db.pool.end();
  }
});
