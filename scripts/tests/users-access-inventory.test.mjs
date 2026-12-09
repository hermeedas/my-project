import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const result = spawnSync(process.execPath, ["scripts/audit-users-access.mjs", "--json"], {
  cwd: process.cwd(), encoding: "utf8", timeout: 30_000,
});
assert.equal(result.status, 0, result.stderr);
const inventory = JSON.parse(result.stdout);

// This snapshot is deliberately explicit: an access-site change requires an
// inventory/authorization review, rather than silently widening direct access.
test("users Drizzle access-site snapshot stays reviewed", () => {
  assert.deepEqual(inventory.counts.drizzleProduct, {
    // innerJoin 9: the 0107 public-marketplace pass moved seventeen public
    // `users` joins onto the karixo_marketplace_specialist_accounts view —
    // ten in the directory/search/profile paths plus seven in the agent
    // matchmaker, the AI search tool and the SEO supply queries — so the
    // unauthenticated directory no longer touches an identity-bound table.
    // from 46 / insert 3: the 0103 pre-auth pass moved five direct `users`
    // reads (otp/request, otp/verify, recovery/verify, webauthn/login/verify)
    // and one pending-account insert behind signature-bound definer RPCs, and
    // the report-target existence check became karixo_rls_report_target_visible.
    // Every change here narrows direct access; nothing may be raised again
    // without a fresh authorization review.
    from: 46, innerJoin: 9, leftJoin: 23, rightJoin: 0, fullJoin: 0,
    insert: 3, update: 17, delete: 0,
  });
  assert.equal(inventory.drizzle.filter(entry => entry.category !== "test-only" && entry.operation === "delete").length, 0,
    "no production/service file may issue direct DELETE users");
});

test("product queries never return complete user rows", () => {
  const wildcard = inventory.drizzle.filter(entry => entry.category !== "test-only" && entry.wildcardProjection)
    .map(entry => `${entry.file}:${entry.line}`);
  assert.deepEqual(wildcard, [], "use reviewed column projections, especially before authentication");
});

test("pre-auth and privileged bootstrap user reads expose only their reviewed fields", () => {
  const product = inventory.drizzle.filter(entry => entry.category !== "test-only" && entry.operation === "from");
  const preAuthPaths = [
    "src/app/api/auth/otp/request/route.ts",
    "src/app/api/auth/otp/verify/route.ts",
    "src/app/api/auth/recovery/verify/route.ts",
    "src/app/api/auth/webauthn/login/verify/route.ts",
    "src/services/auth/staff-provisioning.ts",
    "src/services/auth/super-admin-bootstrap.ts",
  ];
  const reads = product.filter(entry => preAuthPaths.includes(entry.file));
  assert.ok(reads.length >= preAuthPaths.length, "each reviewed authentication/bootstrap path remains inventoried");
  for (const entry of reads) {
    assert.equal(entry.wildcardProjection, false, `${entry.file}:${entry.line}`);
    assert.ok(!entry.referencedColumns.some(column => ["avatarUrl", "lastLoginAt", "otpCode", "refreshToken"].includes(column)),
      `${entry.file}:${entry.line} must not select unrelated contact, profile or credential fields`);
  }
});

test("the checked-in JSON inventory matches the current source scan", () => {
  const checkedIn = JSON.parse(readFileSync("docs/users-access-inventory-2026-11.json", "utf8"));
  assert.deepEqual(checkedIn, inventory, "refresh and review the committed inventory when access sites change");
});

test("the identity role epoch is represented in Drizzle and its database migration", () => {
  const schema = readFileSync("src/db/schema.ts", "utf8");
  const migration = readFileSync("drizzle/0060_identity_dispatch_fence.sql", "utf8");
  assert.match(schema, /identityRoleEpoch: integer\("identity_role_epoch"\)\.notNull\(\)\.default\(0\)/);
  assert.match(migration, /ALTER TABLE users ADD COLUMN identity_role_epoch integer NOT NULL DEFAULT 0/);
});

test("raw SQL discovery includes identity and ticket workflows, with heuristic caveat", () => {
  assert.match(inventory.caveat, /heuristics/);
  const rawFiles = new Set(inventory.rawSql.filter(entry => entry.category !== "test-only").map(entry => entry.file));
  for (const file of [
    "src/services/identity/assurance.ts",
    "src/services/identity/billing.ts",
    "src/services/identity/changes.ts",
    "src/services/auth/step-up-service.ts",
    "src/services/tickets/ticket-routing.ts",
  ]) assert.ok(rawFiles.has(file), `raw SQL access must remain tracked for ${file}`);
});
