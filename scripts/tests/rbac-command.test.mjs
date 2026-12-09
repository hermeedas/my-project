import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const invoke = (args, env) => spawnSync(process.execPath, ["--import", "tsx", "scripts/sync-rbac.mjs", ...args], { env, encoding: "utf8", timeout: 5000 });

test("RBAC CLI refuses implicit mode and unmanaged, mismatched or insecure database targets", () => {
  const secretSentinel = "synthetic-redaction-sentinel";
  const url = `postgresql://fixture:${secretSentinel}@target.invalid/fixture`;
  for (const [args, env] of [
    [[], { DATABASE_URL: url }],
    [["--apply", "--local-test"], { DATABASE_URL: url, KARIXO_RBAC_TEST_SOCKET: "/tmp/other/sock" }],
    [["--apply", "--managed"], { DATABASE_URL: url }],
    [["--check", "--managed"], { DATABASE_URL: url, KARIXO_MANAGED_TARGET_ENDPOINT: "other.invalid:5432", KARIXO_MANAGED_TARGET_ID: "b110400f-326f-4061-bc54-0372d10a833d" }],
    [["--apply", "--managed"], { DATABASE_URL: `${url}?sslmode=require`, KARIXO_MANAGED_TARGET_ENDPOINT: "target.invalid:5432", KARIXO_MANAGED_TARGET_ID: "b110400f-326f-4061-bc54-0372d10a833d" }],
  ]) {
    const result = invoke(args, env);
    assert.equal(result.status, 2, result.error?.message || result.stderr);
    assert.doesNotMatch(result.stdout + result.stderr, new RegExp(secretSentinel));
  }
});
