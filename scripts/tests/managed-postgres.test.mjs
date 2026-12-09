import assert from "node:assert/strict";
import test from "node:test";
import pg from "pg";
import { managedPgConfig, privateNetworkPgConfig, runtimePgConfig, safePgCode } from "../managed-postgres.mjs";

test("pg uses the reviewed target, application name and verified TLS", () => {
  const config = managedPgConfig(
    "postgresql://migrator@db.invalid:5433/karixo?sslmode=verify-full&application_name=migrate",
  );
  const { connectionParameters: effective } = new pg.Client(config); // no socket opened
  assert.equal(effective.host, "db.invalid");
  assert.equal(effective.port, 5433);
  assert.equal(effective.database, "karixo");
  assert.equal(effective.user, "migrator");
  assert.equal(effective.application_name, "migrate");
  assert.equal(effective.ssl.rejectUnauthorized, true);
  assert.equal(config.connectionTimeoutMillis, 10_000);
  assert.equal(managedPgConfig("postgres://migrator@[::1]/karixo").host, "::1");
});

test("rejects unsupported target overrides and TLS options before any connection", () => {
  const base = "postgresql://migrator@db.invalid/karixo";
  for (const url of [
    "not a URL", "https://migrator@db.invalid/karixo", "postgresql://migrator@db.invalid/",
    "postgresql://db.invalid/karixo", "postgresql://migrator@%2Ftmp/karixo",
    "postgresql://migrator@db.invalid/karixo%2Fother", `${base}#fragment`,
    ...[
      "sslmode=disable", "sslmode=require", "sslmode=verify-full&sslmode=disable",
      "ssl=false", "sslrootcert=custom", "host=other.invalid", "%68ost=other.invalid",
      "port=6432", "user=other", "database=other", "options=-csearch_path%3Dother",
      "connectionString=other", "application_name=a&application_name=b",
    ].map((query) => `${base}?${query}`),
  ]) assert.throws(() => managedPgConfig(url));
});

test("logging never forwards the connection error message", () => {
  assert.equal(safePgCode({ code: "28P01", message: "sensitive details" }), "28P01");
  assert.equal(safePgCode({ code: "unexpected long value", message: "sensitive details" }), "unavailable");
});

test("the private-network config is explicit, discrete and never fakes TLS", () => {
  const config = privateNetworkPgConfig(
    "postgresql://karixo_runtime@db.invalid:5433/karixo?sslmode=disable&application_name=web",
  );
  const { connectionParameters: effective } = new pg.Client(config); // no socket opened
  assert.equal(effective.ssl, false);
  assert.equal(effective.host, "db.invalid");
  assert.equal(effective.port, 5433);
  assert.equal(effective.database, "karixo");
  assert.equal(effective.user, "karixo_runtime");
  assert.equal(effective.application_name, "web");
  assert.equal(config.connectionTimeoutMillis, 10_000);
  // sslmode may be absent: the DATABASE_SSL gate carries the explicit choice.
  const absent = new pg.Client(privateNetworkPgConfig("postgres://karixo_runtime@db.invalid/karixo"));
  assert.equal(absent.connectionParameters.ssl, false);
  assert.equal(absent.connectionParameters.port, 5432);
});

test("the private-network config refuses TLS modes, overrides and malformed targets", () => {
  const base = "postgresql://karixo_runtime@db.invalid/karixo";
  for (const url of [
    "not a URL", `${base}?sslmode=verify-full`, `${base}?sslmode=require`, `${base}?sslmode=verify-ca`,
    `${base}?sslmode=`, `${base}?sslmode=disable&sslmode=disable`, `${base}?ssl=false`,
    `${base}?host=other.invalid`, `${base}#fragment`, "postgresql://db.invalid/karixo",
    `${base}%2Fother`, "postgresql://karixo_runtime@db.invalid/karixo?user=other",
  ]) assert.throws(() => privateNetworkPgConfig(url));
});

test("runtimePgConfig honors the explicit disable opt-in and refuses contradictions", () => {
  const plain = "postgresql://karixo_runtime@db.invalid/karixo";
  const disable = `${plain}?sslmode=disable`;
  const tls = `${plain}?sslmode=verify-full`;
  const sslOf = (config) => new pg.Client(config).connectionParameters.ssl;
  // Explicit opt-in: plaintext only when the gate itself says disable.
  assert.equal(sslOf(runtimePgConfig(disable, { DATABASE_SSL: "disable" })), false);
  assert.equal(sslOf(runtimePgConfig(plain, { DATABASE_SSL: "disable" })), false);
  // A URL demanding TLS under the disable gate is a contradiction: refuse.
  assert.throws(() => runtimePgConfig(tls, { DATABASE_SSL: "disable" }), /must specify/);
  assert.throws(() => runtimePgConfig(`${plain}?sslmode=require`, { DATABASE_SSL: "disable" }), /must specify/);
  // The managed gate never accepts plaintext, and neither can the URL alone.
  assert.throws(() => runtimePgConfig(disable, { DATABASE_SSL: "verify-full" }), /require sslmode/);
  assert.throws(() => runtimePgConfig(disable, {}), /require sslmode/);
  // With no gate the default stays the verified managed policy.
  assert.equal(sslOf(runtimePgConfig(plain, {})).rejectUnauthorized, true);
  assert.equal(sslOf(runtimePgConfig(tls, {})).rejectUnauthorized, true);
  // DATABASE_SSL=false remains a local-fixture-only value.
  assert.throws(() => runtimePgConfig(plain, { DATABASE_SSL: "false" }), /VERIFIED_DATABASE_TLS_REQUIRED/);
  // NODE_TLS_REJECT_UNAUTHORIZED=0 stays refused even under the opt-in.
  assert.throws(
    () => runtimePgConfig(disable, { DATABASE_SSL: "disable", NODE_TLS_REJECT_UNAUTHORIZED: "0" }),
    /VERIFIED_DATABASE_TLS_REQUIRED/,
  );
  // The loopback fixture path is unchanged: local fixtures may opt out.
  const fixture = "postgresql://karixo_runtime@127.0.0.1:5432/karixo?sslmode=disable";
  assert.equal(sslOf(runtimePgConfig(fixture, { DATABASE_SSL: "disable" })), false);
  assert.equal(sslOf(runtimePgConfig(fixture, {})), false);
});
