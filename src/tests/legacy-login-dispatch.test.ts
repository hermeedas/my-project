import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolveLegacyLoginTarget } from "@/core/auth/legacy-login-dispatch";

test("legacy login adapter selects only the current guarded auth handlers", () => {
  assert.equal(resolveLegacyLoginTarget({ phone: "09120000000" }), "otp-request");
  assert.equal(resolveLegacyLoginTarget({ phone: "09120000000", code: "123456" }), "otp-verify");
  assert.equal(resolveLegacyLoginTarget({ username: "operator", password: "secret", entry: "admin" }), "staff-password");
  assert.equal(resolveLegacyLoginTarget({ phone: "09120000000", username: "operator", password: "secret" }), null);
  assert.equal(resolveLegacyLoginTarget({ password: "secret" }), "staff-password");
  assert.equal(resolveLegacyLoginTarget({ code: "123456" }), "otp-verify");
  assert.equal(resolveLegacyLoginTarget({}), null);
  assert.equal(resolveLegacyLoginTarget(null), null);
  assert.equal(resolveLegacyLoginTarget([]), null);
});

test("legacy route delegates to guarded handlers and bounds its compatibility body", () => {
  const source = readFileSync("src/app/api/auth/login/route.ts", "utf8");
  assert.match(source, /staffLogin\(req\)/);
  assert.match(source, /otpRequest\(req\)/);
  assert.match(source, /otpVerify\(req\)/);
  assert.match(source, /MAX_BODY_BYTES/);
  assert.match(source, /readBoundedBody\(req\.clone\(\)\)/);
  assert.match(source, /getReader\(\)/);
  assert.match(source, /totalBytes > MAX_BODY_BYTES/);
  assert.match(source, /TextDecoder\("utf-8", \{ fatal: true \}\)/);
  assert.doesNotMatch(source, /createSession\(|users\.insert|sessionCookieOptions/);
});
