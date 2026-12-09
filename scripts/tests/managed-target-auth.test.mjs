import assert from "node:assert/strict";
import test from "node:test";
import { managedTargetProof, managedTargetQuery, matchesManagedEndpoint, parseManagedTargetId } from "../managed-target.mjs";
import { checkManagedAuth } from "../check-managed-auth.mjs";
import { enrollmentSettings } from "../enroll-managed-target.mjs";

const valid = {
  NODE_ENV: "production",
  AUTH_PASSWORD_PEPPER: "P".repeat(16),
  OTP_HMAC_SECRET: "H".repeat(32),
  NEXT_PUBLIC_SITE_URL: "https://app.invalid/",
  WEB_AUTHN_ORIGIN: "https://app.invalid",
  WEB_AUTHN_RP_ID: "app.invalid",
};
const managedId = "00000000-0000-4000-8000-000000000001";

test("managed Web/Worker target proof is mandatory and fails closed on missing or mismatched configuration", () => {
  const config = { host: "db.invalid", port: 5432, database: "karixo", user: "karixo_runtime" };
  assert.deepEqual(managedTargetProof({ KARIXO_MANAGED_TARGET_ID: managedId,
    KARIXO_MANAGED_TARGET_ENDPOINT: "db.invalid:5432" }, config)?.values, [managedId, "karixo", "karixo_runtime"]);
  assert.throws(() => managedTargetProof({}, config), /MANAGED_TARGET_CONFIG_REQUIRED/);
  assert.throws(() => managedTargetProof({ KARIXO_MANAGED_TARGET_ID: managedId,
    KARIXO_MANAGED_TARGET_ENDPOINT: "other.invalid:5432" }, config), /MANAGED_TARGET_CONFIG_REQUIRED/);
});

test("target identity is explicit UUID v4 and database query binds scope", () => {
  const fixture = managedId;
  assert.equal(parseManagedTargetId(fixture), fixture);
  for (const value of [undefined, "", "synthetic", `${fixture}\n`, "00000000-0000-0000-0000-000000000000"]) {
    assert.equal(parseManagedTargetId(value), null);
  }
  const query = managedTargetQuery(fixture, "dummy-db", "dummy-role");
  assert.deepEqual(query.values, [fixture, "dummy-db", "dummy-role"]);
  assert.ok(query.values.every((value) => !query.text.includes(value)));
});

test("the approved endpoint is independent from the URL and includes the port", () => {
  assert.equal(matchesManagedEndpoint({ host: "db.invalid", port: 5432 }, "db.invalid:5432"), true);
  assert.equal(matchesManagedEndpoint({ host: "::1", port: 5432 }, "[::1]:5432"), true);
  assert.equal(matchesManagedEndpoint({ host: "clone.invalid", port: 5432 }, "db.invalid:5432"), false);
  assert.equal(matchesManagedEndpoint({ host: "db.invalid", port: 6432 }, "db.invalid:5432"), false);
  for (const endpoint of [undefined, "db.invalid", "postgresql://db.invalid:5432"]) {
    assert.equal(matchesManagedEndpoint({ host: "db.invalid", port: 5432 }, endpoint), false);
  }
});

test("valid auth settings do not imply continuity and do not expose any values", () => {
  const result = checkManagedAuth(valid);
  assert.deepEqual(result, { status: "configuration_ok", issues: [], credentialContinuity: "not_verified" });
  assert.ok(Object.values(valid).every((value) => !JSON.stringify(result).includes(value)));
});

test("rejects the isolated-harness flags even in an otherwise valid production config", () => {
  for (const patch of [
    { KARIXO_E2E_ISOLATED: "1" },
    { KARIXO_E2E_ISOLATED: "true" },
    { OTP_PROVIDER: "mock" },
    { OTP_PROVIDER: "Mock " },
    { ALLOW_TEST_SEED: "true" },
    { E2E_ALLOW_TEST_AUTH: "1" },
    { NEXT_PUBLIC_USE_MOCK_API: "true" },
  ]) {
    const result = checkManagedAuth({ ...valid, ...patch });
    assert.equal(result.status, "blocked", JSON.stringify(patch));
    assert.ok(result.issues.includes("TEST_AUTH_OR_MOCK_FLAG_ENABLED"), JSON.stringify(patch));
  }
});

test("rejects a process-local rate limiter in production", () => {
  for (const value of ["memory", " Memory "]) {
    const result = checkManagedAuth({ ...valid, RATE_LIMIT_BACKEND: value });
    assert.equal(result.status, "blocked", value);
    assert.ok(result.issues.includes("MEMORY_RATE_LIMIT_IN_PRODUCTION"), value);
  }
  for (const value of ["postgres", "redis", undefined]) {
    const result = checkManagedAuth({ ...valid, RATE_LIMIT_BACKEND: value });
    assert.equal(result.status, "configuration_ok", String(value));
    assert.ok(!result.issues.includes("MEMORY_RATE_LIMIT_IN_PRODUCTION"));
  }
});

test("isolated-harness flags do not mask a genuine production block", () => {
  const result = checkManagedAuth({ ...valid, KARIXO_E2E_ISOLATED: "1", NODE_ENV: "test" });
  assert.ok(result.issues.includes("PRODUCTION_RUNTIME_REQUIRED"));
  assert.ok(result.issues.includes("TEST_AUTH_OR_MOCK_FLAG_ENABLED"));
});

test("blocks old fallback inputs, malformed/mismatched origins and test auth", () => {
  const blocked = checkManagedAuth({ ...valid, OTP_HMAC_SECRET: " ", AUTH_PASSWORD_PEPPER: "short",
    WEB_AUTHN_ORIGIN: "https://other.invalid", ALLOW_TEST_AUTH: "1" });
  assert.equal(blocked.status, "blocked");
  for (const code of ["OTP_USES_FALLBACK", "STAFF_PEPPER_UNCONFIGURED", "WEBAUTHN_ORIGIN_MISMATCH",
    "WEBAUTHN_RP_ID_MISMATCH", "TEST_AUTH_OR_MOCK_FLAG_ENABLED"]) assert.ok(blocked.issues.includes(code));
  for (const url of ["http://app.invalid", "https://app.invalid/admin", "https://fixture@app.invalid", "https://app.invalid?query"]) {
    assert.ok(checkManagedAuth({ ...valid, NEXT_PUBLIC_SITE_URL: url }).issues.includes("WEBAUTHN_ORIGIN_MISMATCH"));
  }
});

test("managed target enrollment requires explicit production, endpoint and operator confirmation", () => {
  const env = {
    NODE_ENV: "production", CONTEXT: "production", KARIXO_MANAGED_RUNTIME: "true",
    MIGRATION_DATABASE_URL: "postgresql://karixo_migrator:secret@db.invalid:5432/karixo?sslmode=verify-full",
    KARIXO_MANAGED_TARGET_ID: managedId,
    KARIXO_MANAGED_TARGET_ENDPOINT: "db.invalid:5432",
    KARIXO_MANAGED_TARGET_ENROLL_CONFIRM: `ENROLL:${managedId}`,
    DATABASE_SSL: "verify-full",
  };
  const { config, targetId } = enrollmentSettings(env);
  assert.equal(targetId, managedId);
  assert.equal(config.user, "karixo_migrator");
  assert.equal(config.host, "db.invalid");
  assert.equal(config.port, 5432);
  assert.equal(config.ssl.rejectUnauthorized, true);
  for (const patch of [
    { CONTEXT: "deploy-preview" },
    { KARIXO_MANAGED_RUNTIME: "false" },
    { KARIXO_MANAGED_TARGET_ENDPOINT: "clone.invalid:5432" },
    { KARIXO_MANAGED_TARGET_ENROLL_CONFIRM: "" },
    { MIGRATION_DATABASE_URL: "postgresql://karixo_runtime@db.invalid/karixo?sslmode=verify-full" },
  ]) assert.throws(() => enrollmentSettings({ ...env, ...patch }));
});
