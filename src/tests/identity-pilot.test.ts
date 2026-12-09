import assert from "node:assert/strict";
import { test } from "node:test";
import { achievedLevel, authorityDecision, canonicalBirthDate, canonicalClaim, canonicalIban, canonicalName, canonicalNationalCode, companyDecision,
  licenseDecision, personDecision, requiredLevel, result, videoDecision, type IdentitySubject } from "@/core/identity/domain";
import { apiIrFixtureFingerprint, apiIrForStaging, apiIrGrant, syntheticApiIr, videoRequest } from "@/services/identity/apiir";
import { pilotUser } from "@/services/identity/pilot-config";
import { freshOtp } from "@/services/identity/pilot";
import { identityFingerprint } from "@/services/identity/otp-proof";
import { shouldDropKivEvent } from "@/core/observability/scrub";
if (!process.env.NODE_ENV) Object.assign(process.env, { NODE_ENV: "test" });
const nationalCode = "0012345679";
const subject: IdentitySubject = { nationalCode, birthDate: "1370/1/1", firstName: "علی", lastName: "نوری", fatherName: "حسن", mobile: "09000000000" };
const identity = { firstName: "علي", lastName: "نوری", fatherName: "حسن", nationalCode, alive: true, gender: 1 };
const video = { isPassed: true, isMatch: true, isLiveness: true, isSpeechMatched: true, matchingScore: 90, livenessScore: 85, speechScore: 75 };
const envelope = (data: unknown, success = true) => Response.json({ success, data, message: "synthetic response only" });
const mocked = (response: () => Response) => syntheticApiIr(async () => response());

test("Shahkar positive envelope and boolean never grant a synthetic Basic", async () => {
  const api = syntheticApiIr(async (url, options) => {
    assert.equal(url, "https://s.api.ir/api/sw1/Shahkar");
    assert.equal(options?.redirect, "error");
    assert.deepEqual(JSON.parse(String(options?.body)), { nationalCode, mobile: subject.mobile, isCompany: false });
    return envelope(true);
  });
  const shahkar = await api.verifyMobileOwnership(subject);
  assert.equal(shahkar.status, "VERIFIED");
  assert.equal(shahkar.source, "synthetic");
  assert.equal(achievedLevel({ otp: result("VERIFIED", "TEST", "karixo-otp"), shahkar }, true), 0);
});
test("Shahkar success false with positive data is rejection, no raw message", async () => {
  const e = await mocked(() => envelope(true, false)).verifyMobileOwnership(subject);
  assert.equal(e.status, "PROVIDER_REJECTED");
  assert.doesNotMatch(JSON.stringify(e), /synthetic response only/);
});
test("Shahkar false is phone mismatch only under a successful envelope", async () => {
  assert.equal((await mocked(() => envelope(false)).verifyMobileOwnership(subject)).status, "MISMATCH");
  assert.equal((await mocked(() => envelope("true")).verifyMobileOwnership(subject)).status, "INCOMPLETE");
});
test("PersonInfo compares authoritative name, father's name and national code", async () => {
  assert.equal((await mocked(() => envelope(identity)).fetchIdentityInformation(subject)).status, "VERIFIED");
  assert.equal(personDecision(subject, { ...identity, fatherName: "حامد" }, [1]).status, "MISMATCH");
  assert.equal(personDecision(subject, { ...identity, nationalCode: "0034567899" }, [1]).status !== "VERIFIED", true);
});
test("Deceased never passes", () => assert.equal(personDecision(subject, { ...identity, alive: false }, [1]).status, "MISMATCH"));
test("Missing PersonInfo fields, missing vital status or unknown gender stay incomplete", () => {
  for (const v of [{ ...identity, fatherName: null }, { ...identity, alive: null }, { ...identity, gender: "0" }]) {
    assert.equal(personDecision(subject, v, [1, 2]).status, "INCOMPLETE");
  }
});
test("Transient HTTP failures and denied entitlement do not become mismatch or retry", async () => {
  for (const code of [401, 403, 429, 503]) {
    let called = 0;
    const r = await mocked(() => { called++; return new Response(null, { status: code }); }).verifyMobileOwnership(subject);
    assert.equal(r.status, "PROVIDER_UNAVAILABLE");
    assert.equal(r.httpStatus, code);
    assert.equal(called, 1);
  }
});
test("Provider timeout is unavailable, no retry", async () => {
  let called = 0;
  const api = syntheticApiIr(async (_url, options) => {
    called++;
    return new Promise((_resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("guard")), 1000);
      options?.signal?.addEventListener("abort", () => { clearTimeout(timer); reject(options.signal!.reason); }, { once: true });
    });
  }, 5);
  assert.equal((await api.verifyMobileOwnership(subject)).reason, "TIMEOUT");
  assert.equal(called, 1);
});
test("Disconnect while reading cannot grant an identity", async () => {
  const api = mocked(() => new Response(new ReadableStream({ start(c) { c.error(new Error("disconnected")); } }), { headers: { "content-type": "application/json" } }));
  assert.equal((await api.verifyMobileOwnership(subject)).status, "PROVIDER_UNAVAILABLE");
});
test("Unexpected response shape or oversized response is incomplete", async () => {
  for (const response of [Response.json({ data: true }), envelope("x".repeat(66000)), new Response("invalid", { headers: { "Content-Type": "application/json" } })]) {
    assert.equal((await mocked(() => response).verifyMobileOwnership(subject)).status, "INCOMPLETE");
  }
});
test("Video with all verdicts and adequate scores decodes positively; operation remains disabled", async () => {
  assert.equal(videoDecision(video).status, "VERIFIED");
  assert.equal((await mocked(() => envelope(video)).verifyVideoIdentity()).status, "PROVIDER_UNAVAILABLE");
  assert.equal(videoDecision({ ...video, speechScore: 20 }).status, "INCOMPLETE");
});
for (const [key, reason] of [["isLiveness", "LIVENESS_FAILED"], ["isMatch", "FACE_FAILED"], ["isSpeechMatched", "SPEECH_FAILED"]] as const) {
  test(`Video ${key} failure is fail-closed`, () => assert.equal(videoDecision({ ...video, [key]: false }).reason, reason));
}
test("Video request refuses oversize", () => {
  const basic = { nationalCode, birthDate: subject.birthDate, serialNumber: "fixture5", speechText: "این جملهٔ آزمایشی است" };
  assert.equal(videoRequest({ ...basic, videoBase64: "A".repeat(5000004) }), null);
  assert.equal(videoRequest({ ...basic, videoBase64: "YWJj" })?.livenessThreshold, 80);
});
test("Expired and wrong-holder licenses never pass", () => {
  const license = { trackingCode: "TEST", nationalCode, fullName: "علی نوری", issueDate: "1389/1/1", isuuer: "fixture", title: "fixture", expireDate: "1390/12/1" };
  assert.equal(licenseDecision(subject, "TEST", license).status, "EXPIRED");
  assert.equal(licenseDecision(subject, "TEST", { ...license, fullName: "رضا نوری" }).reason, "LICENSE_HOLDER_DIFFERS");
  assert.equal(licenseDecision(subject, "TEST", { ...license, expireDate: "1490/1/1" }).status, "MANUAL_REVIEW");
});
test("Inactive company is mismatch; active company still needs representation", () => {
  assert.equal(companyDecision("14000567670", { nationalID: 14000567670, active: false }).status, "MISMATCH");
  assert.equal(companyDecision("14000567670", { nationalID: 14000567670, active: true }).status, "MANUAL_REVIEW");
});
test("Membership cannot authorize a signature; presence alone also cannot", () => {
  const signholders = { obligatoryAndNormalSignature: [], obligatorySignature: [], normalSignature: [] };
  assert.equal(authorityDecision(nationalCode, { boardMembers: [{ nationalCode }], signholders }).status, "MISMATCH");
  assert.equal(authorityDecision(nationalCode, { signholders: { ...signholders, normalSignature: [{ personID: nationalCode }] } }).status, "MANUAL_REVIEW");
});
test("Settlement checksum and wrong-holder checks are separate", async () => {
  const candidate = Array.from({ length: 98 }, (_, i) => `IR${String(i).padStart(2, "0")}${"0".repeat(19)}001`).find(canonicalIban)!;
  let count = 0;
  const api = mocked(() => { count++; return envelope(false); });
  assert.equal((await api.verifySettlementAccount(subject, `IR00${candidate.slice(4)}`)).reason, "INVALID_IBAN");
  assert.equal((await api.verifySettlementAccount(subject, candidate)).status, "MISMATCH");
  assert.equal(count, 1);
});
test("Pilot is deny-by-default, staff excluded and production/test-auth never enable live requests", () => {
  const configured = { NODE_ENV: "production", KARIXO_IDENTITY_PILOT: "isolated-staging", CONTEXT: "deploy-preview", IDENTITY_STAGING_USER_IDS: "fixture", OTP_PROVIDER: "melipayamak",
    APIIR_LIVE_CONFIRMATION: "owner-approved-staging-only", APIIR_STAGING_SERVICES: "Shahkar,PersonInfo", APIIR_TOKEN: "synthetic-not-a-real-token" };
  assert.equal(apiIrGrant({}, "Shahkar"), null);
  assert.equal(apiIrGrant(configured, "Shahkar"), configured.APIIR_TOKEN);
  assert.equal(apiIrGrant({ ...configured, APIIR_PERSONINFO_GENDER_CODES: "1,2" }, "PersonInfo"), configured.APIIR_TOKEN);
  assert.equal(apiIrGrant({ ...configured, APIIR_STAGING_SERVICES: "IbanMatch" }, "IbanMatch"), null);
  assert.equal(apiIrGrant({ ...configured, ALLOW_TEST_AUTH: "true" }, "Shahkar"), null);
  assert.equal(apiIrGrant(configured, "PersonInfo"), null);
  assert.equal(apiIrGrant(configured, "IbanMatch"), null);
  assert.equal(apiIrGrant({ ...configured, CONTEXT: "production" }, "Shahkar"), null);
  assert.equal(apiIrGrant({ ...configured, NODE_TLS_REJECT_UNAUTHORIZED: "0" }, "Shahkar"), null);
  assert.equal(apiIrGrant({ ...configured, E2E_ALLOW_TEST_AUTH: "true" }, "Shahkar"), null);
  assert.equal(pilotUser(configured, "fixture", "admin"), false);
  assert.equal(pilotUser(configured, "other", "client"), false);
  assert.equal(pilotUser(configured, "fixture", "client"), false);
  assert.equal(pilotUser(configured, "fixture", "specialist"), true);
});
test("Configured legacy Basic lanes never reach API.ir attestation or transport", async (t) => {
  const key = Buffer.alloc(32, 2);
  const env = { NODE_ENV: "production", KARIXO_IDENTITY_PILOT: "isolated-staging", CONTEXT: "deploy-preview", OTP_PROVIDER: "melipayamak",
    APIIR_LIVE_CONFIRMATION: "owner-approved-staging-only", APIIR_STAGING_SERVICES: "Shahkar,PersonInfo", APIIR_TOKEN: "fixture-token-not-live",
    APIIR_PERSONINFO_GENDER_CODES: "1,2", IDENTITY_HMAC_KEY: key.toString("hex"), KARIXO_MANAGED_RUNTIME: "false", NODE_TLS_REJECT_UNAUTHORIZED: "1",
    NEXT_PUBLIC_USE_MOCK_API: "false", E2E_ALLOW_TEST_AUTH: "false", ALLOW_TEST_AUTH: "false", IDENTITY_BILLING_MODE: "off",
    APIIR_STAGING_FIXTURE_HMACS: [apiIrFixtureFingerprint(key,"Shahkar",subject), apiIrFixtureFingerprint(key,"PersonInfo",subject)].join(",") };
  const previous = new Map(Object.keys(env).map((name) => [name, process.env[name]]));
  t.after(() => { for (const [name, value] of previous) if (value === undefined) delete process.env[name]; else process.env[name] = value; });
  Object.assign(process.env, env);
  let attestations = 0;
  const boundary = async () => null;
  const attest = async () => { attestations++; return false; }; // no network, even on regression
  assert.ok(apiIrGrant(process.env,"Shahkar"));
  assert.ok(apiIrGrant(process.env,"PersonInfo"));
  const unpaid = apiIrForStaging(attest);
  assert.equal((await unpaid.verifyMobileOwnership(subject)).status,"PROVIDER_UNAVAILABLE");
  assert.equal((await unpaid.fetchIdentityInformation(subject)).status,"PROVIDER_UNAVAILABLE");
  assert.equal((await apiIrForStaging(attest,true).verifyMobileOwnership(subject,boundary)).status,"PROVIDER_UNAVAILABLE");
  assert.equal(attestations,0);
  process.env.IDENTITY_BILLING_MODE="approved-staging";
  assert.equal((await unpaid.verifyMobileOwnership(subject)).status,"PROVIDER_UNAVAILABLE");
  assert.equal(attestations,0);
  assert.equal((await apiIrForStaging(attest,true).verifyMobileOwnership(subject,boundary)).status,"PROVIDER_UNAVAILABLE");
  assert.equal(attestations,1,"only the paid worker reaches the staging target attestation");
});
test("No level bypass without all earlier evidence, current bindings and trusted provenance", () => {
  const live = result("VERIFIED", "TEST", "apiir-live"), otp = result("VERIFIED", "TEST", "karixo-otp");
  assert.equal(achievedLevel({ video: live, professional: live }, true), 0);
  assert.equal(achievedLevel({ otp, shahkar: live, person: live, professional: live }, true), 1);
  assert.equal(achievedLevel({ otp, shahkar: live, person: live, video: live, professional: live }, false), 0);
  assert.equal(requiredLevel({ services: [{ risk: "MEDIUM", requiresLicense: false }] }), 2);
  assert.equal(requiredLevel({ services: [{ risk: "LOW", requiresLicense: true }] }), 3);
});
test("OTP proof is bound to current phone and expires", () => {
  const key = Buffer.alloc(32, 1), now = Date.now();
  const proof = { phone: subject.mobile, phone_fingerprint: identityFingerprint(key, "phone", subject.mobile), issued_at: new Date(now - 2000) };
  assert.equal(freshOtp(proof, now, key), true);
  assert.equal(freshOtp({ ...proof, phone: "09000000001" }, now, key), false);
  assert.equal(freshOtp(proof, now + 600_000, key), false);
});
test("Conservative text/date normalization and telemetry suppression", () => {
  assert.equal(canonicalNationalCode(`x${nationalCode}`), null);
  assert.equal(canonicalBirthDate("۱۳۷۰/۰۱/۰۱"), subject.birthDate);
  assert.equal(canonicalBirthDate("1402/12/30"), null);
  assert.equal(canonicalName("علي‍"), null);
  assert.deepEqual(canonicalClaim(subject), { nationalCode, birthDate: subject.birthDate, firstName: "علی", lastName: "نوری", fatherName: "حسن" });
  assert.equal(shouldDropKivEvent({ transaction: "POST /api/identity/me" }), true);
});
