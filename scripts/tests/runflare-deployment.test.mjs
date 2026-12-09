// ─── RUNFLARE DEPLOYMENT SURFACE — CONTRACT TESTS ───────────────────────────
// These guard the deployment pieces that only fail on a real first deploy:
// a release step that silently does nothing, a start path that mutates a
// database, or a bundle that is not in the image. Each assertion corresponds to
// a failure that was actually observed while building the Runflare kit.
//
// Run with the rest of the native suites:
//   node --import tsx --test scripts/tests/*.test.mjs

import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (path) => readFileSync(join(root, path), "utf8");

/** Shell text without comment lines — assertions must target behaviour, not prose. */
const shellCode = (text) => text.split("\n").filter((line) => !/^\s*#/.test(line)).join("\n");

const runNode = (args, env = {}) =>
  spawnSync(process.execPath, args, {
    cwd: root,
    encoding: "utf8",
    env: { PATH: process.env.PATH, ...env },
    timeout: 120_000,
  });

test("the release command refuses to run without separate runtime and migration DSNs", () => {
  const result = runNode(["scripts/release-runflare.mjs"]);
  assert.equal(result.status, 2, "a release without database credentials must fail, never no-op");
  assert.match(result.stderr, /runtime_database_url_missing/);
  const missingMigrator = runNode(["scripts/release-runflare.mjs"], {
    DATABASE_URL: "postgresql://karixo_runtime:fixture@db.invalid/karixo",
  });
  assert.equal(missingMigrator.status, 2);
  assert.match(missingMigrator.stderr, /migration_database_url_missing/);
});

test("the release command never migrates from a preview context", () => {
  const result = runNode(["scripts/release-runflare.mjs"], {
    DATABASE_URL: "postgresql://karixo_runtime:fixture@db.invalid/karixo",
    MIGRATION_DATABASE_URL: "postgresql://karixo_migrator:fixture@db.invalid/karixo",
    DATABASE_SSL: "verify-full",
    CONTEXT: "deploy-preview",
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /preview_context_must_not_migrate/);
});

test("the release command fails closed when the reference bundle is absent", () => {
  const result = runNode(["scripts/release-runflare.mjs"], {
    DATABASE_URL: "postgresql://karixo_runtime:fixture@db.invalid/karixo",
    MIGRATION_DATABASE_URL: "postgresql://karixo_migrator:fixture@db.invalid/karixo",
    DATABASE_SSL: "verify-full",
    CONTEXT: "runflare",
    KARIXO_BUNDLE_PROBE: "1",
  });
  // The bundle is git-ignored: on a clean checkout it does not exist, and the
  // release must say so rather than deploy an empty catalog.
  if (existsSync(join(root, "scripts", ".build", "reference-data.cjs"))) return;
  assert.equal(result.status, 2);
  assert.match(result.stderr, /reference_bundle_missing/);
});

test("a release step chain is ordered migrate → reference data → workflow mirror", () => {
  const source = read("scripts/release-runflare.mjs");
  const order = ["run(\"migrate\"", "run(\"reference_data\"", "run(\"workflow_mirror\""].map((needle) => source.indexOf(needle));
  assert.ok(order.every((index) => index > 0), "every step must be invoked");
  assert.deepEqual([...order].sort((a, b) => a - b), order, "the steps must appear in dependency order");
  // A hosted migration is only ever reached with --remote (verified TLS).
  assert.match(source, /"scripts", "migrate\.mjs"\), "--remote"/);
  assert.ok(source.includes("delete runtimeEnv.MIGRATION_DATABASE_URL"));
  assert.ok(source.includes('run("reference_data", process.execPath, [bundle], runtimeEnv)'));
  assert.ok(source.includes('), "--apply"], runtimeEnv)'));
});

test("the container start path never migrates or seeds", () => {
  const entrypoint = shellCode(read("deploy/runflare/web-start.sh"));
  assert.doesNotMatch(entrypoint, /migrate|db:sync-reference|release-runflare/, "starting a container must not mutate the database");
  assert.match(entrypoint, /unset MIGRATION_DATABASE_URL/, "the deploy-only DSN must not reach the web process");
  assert.match(entrypoint, /node scripts\/startup-check\.mjs/, "preflight must run before Next");
  assert.match(entrypoint, /exec node node_modules\/next\/dist\/bin\/next start --hostname "\$KARIXO_WEB_HOST" --port "\$PORT"/);
  // 0.0.0.0 is what makes the platform's proxy reachable; Docker injects
  // HOSTNAME=<container id>, which must never become the bind address.
  assert.match(entrypoint, /KARIXO_WEB_HOST="\$\{KARIXO_WEB_HOST:-0\.0\.0\.0\}"/);
  assert.doesNotMatch(entrypoint, /HOSTNAME="\$\{HOSTNAME/, "the docker-injected HOSTNAME must not choose the bind address");
});

test("the web image contains everything the release command needs", () => {
  const dockerfile = read("Dockerfile");
  const runtime = dockerfile.slice(dockerfile.indexOf("AS runtime"), dockerfile.indexOf("FROM runtime AS worker"));
  for (const path of [
    "scripts/release-runflare.mjs",
    "scripts/migrate.mjs",
    "scripts/sync-workflow-mirror.mjs",
    "scripts/sql-statements.mjs",
    "scripts/managed-migration-state.mjs",
    "scripts/workflow-profile-source.mjs",
  ]) {
    assert.ok(runtime.includes(path), `${path} must be copied into the runtime layer`);
  }
  assert.match(runtime, /COPY drizzle \.\/drizzle/, "the migration SQL must be in the image");
  assert.match(runtime, /COPY --from=build --chown=node:node \/app\/scripts\/\.build/, "the build-time bundle must be copied, not rebuilt at start");
  // The bundle is generated in the build stage from this exact commit.
  assert.match(dockerfile, /RUN npm run build:reference/);
  // It must never be possible to ship a hand-edited bundle from a workstation.
  assert.match(read(".dockerignore"), /^scripts\/\.build$/m);
  assert.match(read(".gitignore"), /^\/scripts\/\.build\/$/m);
});

test("managed target enrollment is mandatory for managed Web/Worker readiness and fails closed", () => {
  const journal = JSON.parse(read("drizzle/meta/_journal.json"));
  assert.equal(journal.entries.at(-1).tag, "0110_signed_rpc_one_use_nonce");
  const migration = read("drizzle/0108_managed_target_enrollment.sql");
  assert.match(migration, /CREATE SCHEMA IF NOT EXISTS karixo_ops AUTHORIZATION CURRENT_USER/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS karixo_ops\.managed_target/);
  assert.match(migration, /MANAGED_TARGET_SCHEMA_OWNER_MISMATCH/);
  assert.match(migration, /MANAGED_TARGET_TABLE_CONTRACT_MISMATCH/);
  assert.match(migration, /GRANT SELECT \(singleton, target_id, database_oid\).*TO karixo_runtime/s);
  assert.doesNotMatch(migration, /INSERT INTO|GRANT .*INSERT|GRANT ALL/i);
  const enrollment = read("scripts/enroll-managed-target.mjs");
  assert.match(enrollment, /KARIXO_MANAGED_TARGET_ENROLL_CONFIRM/);
  assert.match(enrollment, /MIGRATOR_IDENTITY_NOT_APPROVED/);
  assert.match(enrollment, /TARGET_MARKER_ALREADY_ENROLLED/);
  assert.match(enrollment, /pg_is_in_recovery/);
  assert.ok(read("package.json").includes('"managed-target:enroll": "node scripts/enroll-managed-target.mjs"'));
  const health = read("src/app/api/health/route.ts");
  const worker = read("scripts/run-worker.mjs");
  assert.match(health, /runtimePgConfig\(env\.DATABASE_URL \?\? "", env\)/);
  assert.match(worker, /runtimePgConfig\(process\.env\.DATABASE_URL \?\? '', process\.env\)/);
  assert.match(health, /if \(managedRuntime\)/);
  assert.match(health, /managedTargetProof\(env, config\)/);
  assert.match(worker, /managedTargetProof\(process\.env, config\)/);
  assert.match(worker, /if \(!\(await pool\.query\(proof\.text, proof\.values\)\)/);
  assert.match(worker, /rolcreatedb OR r\.rolreplication/);
  assert.match(read("deploy/runflare/worker-grants.sql"), /rolcreatedb OR rolreplication/);
  for (const grants of ["deploy/runflare/worker-grants.sql", "deploy/runflare/identity-billing-grants.sql"]) {
    assert.match(read(grants), /GRANT SELECT \(singleton,target_id,database_oid\) ON karixo_ops\.managed_target/);
    assert.doesNotMatch(read(grants), /GRANT SELECT ON karixo_ops\.managed_target/);
  }
  const guide = read("docs/RUNFLARE-DEPLOY-FA.md");
  assert.match(guide, /Health با حذف این کنترل سبز نمی‌شود/);
  assert.match(guide, /برای Runflare Web و Worker الزامی/);
});

test("isolated container fixture supplies the required signed RLS context to production Web", () => {
  const fixture = read("scripts/tests/run-container-fixture.sh");
  assert.match(fixture, /DATABASE_RLS_CONTEXT_ENABLED=true/);
  assert.match(fixture, /DATABASE_RLS_CONTEXT_SECRET=\$rls_secret/);
  assert.match(fixture, /karixo_private\.rls_signing_key\(singleton,secret\)/);
  assert.match(fixture, /FIXTURE_RLS_SECRET=\"\$rls_secret\"/);
  assert.match(fixture, /ALTER ROLE karixo_runtime LOGIN PASSWORD/);
  assert.match(fixture, /DATABASE_URL=postgresql:\/\/karixo_runtime:/);
  assert.doesNotMatch(fixture, /fixture_web/);
});

test("forward-only 0109 hardens signed RPCs, runtime role checks, and managed-target ACLs", () => {
  const journal = JSON.parse(read("drizzle/meta/_journal.json"));
  assert.equal(journal.entries.at(-1).tag, "0110_signed_rpc_one_use_nonce");
  const migration = read("drizzle/0109_signed_rpc_role_and_managed_target_hardening.sql");
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.karixo_rls_verify_signature/);
  assert.match(migration, /p_payload IS NULL OR p_signature IS NULL/);
  assert.match(migration, /octet_length\(secret_value\) <> 32/);
  assert.match(migration, /FOR position IN 0\.\.31 LOOP/);
  assert.match(migration, /p_xid IS DISTINCT FROM txid_current\(\)/);
  assert.match(migration, /karixo_rls_verify_signature\(signed_payload, p_signature\) IS DISTINCT FROM TRUE/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.karixo_identity_job_lock_subject/);
  assert.match(migration, /REVOKE UPDATE ON TABLE public\.users FROM karixo_identity_job/);
  assert.match(migration, /REVOKE UPDATE \(%I\) ON TABLE public\.users/);
  assert.match(migration, /CREATE POLICY karixo_users_identity_job_select/);
  assert.match(migration, /REVOKE ALL PRIVILEGES ON TABLE karixo_ops\.managed_target FROM %s CASCADE/);
  assert.match(migration, /GRANT SELECT \(singleton,target_id,database_oid\).*TO karixo_runtime/);
  assert.doesNotMatch(migration, /GRANT ALL/i);
  const startup = read("scripts/startup-check.mjs");
  assert.match(startup, /production && env\("DATABASE_RLS_CONTEXT_ENABLED"\) !== "true"/);
  assert.match(startup, /verifyPrivacyRls\(client\)/);
  assert.match(startup, /role\.name !== "karixo_runtime"/);
  assert.match(startup, /owns_application_relation/);
  const health = read("src/app/api/health/route.ts");
  assert.match(health, /withRlsUserTransaction\(db/);
  assert.match(health, /runtime_role_not_approved/);
});

test("0110 consumes signed nonces once per transaction across signed RPC entry points", () => {
  const journal = JSON.parse(read("drizzle/meta/_journal.json"));
  assert.equal(journal.entries.at(-1).tag, "0110_signed_rpc_one_use_nonce");
  const migration = read("drizzle/0110_signed_rpc_one_use_nonce.sql");
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.karixo_rls_consume_signed_proof/);
  assert.match(migration, /ON COMMIT DELETE ROWS/);
  assert.match(migration, /PRIMARY KEY \(transaction_id, nonce\)/);
  assert.match(migration, /temp_owner IS DISTINCT FROM/);
  assert.match(migration, /ON CONFLICT \(transaction_id,nonce\) DO NOTHING/);
  assert.ok((migration.match(/karixo_rls_consume_signed_proof\(p_xid,p_nonce,p_signature\)/g) ?? []).length >= 40,
    "all signed RPC action definitions should enforce one-use nonce consumption");
  assert.match(migration, /karixo_auth_account_state_by_id/);
  assert.match(migration, /karixo_auth_revoke_all_user_sessions/);
  assert.doesNotMatch(migration, /GRANT EXECUTE ON FUNCTION public\.karixo_rls_consume_signed_proof/);
});

test("release reference sync mirrors the enforcement matrix without destructive RBAC writes", () => {
  const source = read("src/db/sync-reference-data.ts");
  assert.ok(source.includes('import { rolePermissions as ENFORCEMENT_MATRIX } from "@/core/auth/rbac";'));
  assert.match(source, /RBAC_MATRIX_ROLE_CONFLICT/);
  assert.match(source, /RBAC_MATRIX_LINK_CONFLICT/);
  assert.match(source, /const rbac = await inspectRbacMirror\(db\)/);
  assert.match(source, /gaps\.push\("rbac_matrix"\)/);
  assert.match(source, /insert\(rolePermissions\)\.values\(links\)\.onConflictDoNothing\(\)/);
  assert.doesNotMatch(source, /delete\(rolePermissions\)|\.delete\(\)\.from\(roles\)|\.delete\(\)\.from\(permissions\)/);
  assert.match(source, /permissions: new Set/);
  assert.match(source, /status: "ok", synced, totals/);
  assert.doesNotMatch(source, /status: "ok", created, totals/);
  assert.match(read("docs/RUNFLARE-DEPLOY-FA.md"), /۲۳ مجوز.*۳۶ مجوز.*۸ نقش/);
});

test("the isolated local acceptance runner can execute the RLS suite without skipping or remote DSNs", () => {
  const runner = read("scripts/tests/run-local-acceptance.sh");
  assert.ok(runner.includes("active|candidate|browser|disposable|rls"));
  assert.ok(runner.includes("CREATE DATABASE karixo_security_test OWNER karixo_migrator"));
  assert.ok(runner.includes("unix_socket_directories=$work/sock"));
  assert.ok(runner.includes("KARIXO_RLS_TEST_ADMIN_DATABASE_URL"));
  assert.ok(runner.includes("KARIXO_RLS_TEST_RUNTIME_DATABASE_URL"));
  assert.ok(runner.includes("node --import tsx --test scripts/tests/realtime-rbac.integration.test.mjs"));
});

test("the Runflare target exposes the app port and the Runflare entrypoint", () => {
  const dockerfile = read("Dockerfile");
  const target = dockerfile.slice(dockerfile.indexOf("AS runflare-web"));
  assert.match(target, /ENV PORT=3000/);
  assert.match(target, /CMD \["sh", "deploy\/runflare\/web-start\.sh"\]/);
  assert.match(dockerfile, /EXPOSE 8080 3000/);
  // Default target must be the public web service, never the backup job.
  assert.match(dockerfile, /FROM runflare-web AS default/);
  assert.match(dockerfile, /FROM web AS runflare-web/);
});

test("the workflow mirror does not require a dev dependency at run time", () => {
  // Comments may explain why tsx is not used; the code must not import it.
  const source = read("scripts/sync-workflow-mirror.mjs");
  const code = source.split("\n").filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line)).join("\n");
  assert.doesNotMatch(code, /from "tsx"|import\("tsx"\)|node_modules\/tsx/, "a production image has no tsx");
  assert.doesNotMatch(code, /"scripts", "sync-service-workflow\.mjs"/, "the tsx-based script is for local checkouts only");
  assert.match(source, /--workflow-table/, "the derivation comes from the build-time bundle");
  // The mirror may only write to a CA-verified TLS connection.
  assert.match(source, /database_tls_must_be_verify_full/);
  // Apply proves convergence by re-reading, and fails when it did not converge.
  assert.match(source, /const after = await analyze\(false\)/);
  assert.match(source, /apply_incomplete/);
});

test("the bundled workflow table is complete and unique when the bundle exists", () => {
  const bundle = join(root, "scripts", ".build", "reference-data.cjs");
  if (!existsSync(bundle)) return; // clean checkout: `npm run build:reference` has not run
  const result = spawnSync(process.execPath, [bundle, "--workflow-table"], { encoding: "utf8", env: { PATH: process.env.PATH }, maxBuffer: 8 * 1024 * 1024 });
  assert.equal(result.status, 0);
  const table = JSON.parse(result.stdout.trim().split("\n").pop());
  assert.equal(table.length, 901);
  assert.equal(new Set(table.map((row) => row.slug)).size, 901);
  for (const row of table) {
    assert.ok(["appointment", "consultation", "inspection", "project", "shift", "multi_day"].includes(row.serviceCategory), row.slug);
    assert.ok(["direct_booking", "approval_required", "disabled"].includes(row.bookingMode), row.slug);
    assert.ok(row.allowedBookingModes.includes(row.bookingMode), `${row.slug}: the default mode must be allowed`);
  }
});

test("the startup preflight reports configuration errors with reason codes, never secrets", () => {
  const source = read("scripts/startup-check.mjs");
  assert.match(source, /startup_blocked/);
  for (const reason of [
    "site_url_missing",
    "site_url_must_use_https",
    "database_url_missing",
    "database_tls_must_be_verify_full",
    "staff_pepper_unconfigured",
    "database_unreachable",
    "schema_not_migrated",
    "reference_data_incomplete",
    "rls_context_secret_invalid",
    "rls_requires_startup_database_check",
    "rls_context_migration_missing",
    "rls_context_key_not_provisioned",
    "rls_context_runtime_privileges_invalid",
    "rls_context_key_mismatch",
    "runtime_role_privileged",
    "runtime_role_identity_invalid",
    "runtime_role_owner_bypass",
    "privacy_rls_migration_missing",
    "runtime_role_check_disabled_in_production",
    "rls_context_required",
  ]) {
    assert.ok(source.includes(reason), `${reason} must stay a stable reason code (the release CI greps for these)`);
  }
  // The preflight must not print a DSN: no interpolation of the connection string.
  assert.doesNotMatch(source, /console\.(log|error)\([^)]*DATABASE_URL/);
});

test("every preflight reason code is documented in the operator guide", () => {
  const source = read("scripts/startup-check.mjs");
  const guide = read("docs/RUNFLARE-DEPLOY-FA.md");
  const codes = new Set([...source.matchAll(/fail\("([a-z0-9_]+)"/g)].map((match) => match[1]));
  // Reasons returned from the probe loop are not `fail(...)` calls.
  for (const reason of ["schema_not_migrated", "database_unreachable", "rls_context_migration_missing",
    "rls_context_key_not_provisioned", "rls_context_runtime_privileges_invalid", "rls_context_key_mismatch", "payment_rls_migration_missing",
    "privacy_rls_migration_missing", "runtime_role_privileged", "runtime_role_identity_invalid",
    "runtime_role_owner_bypass", "runtime_role_check_disabled_in_production"]) codes.add(reason);
  assert.ok(codes.size >= 10);
  for (const code of codes) assert.ok(guide.includes(code), `${code} must appear in docs/RUNFLARE-DEPLOY-FA.md`);
  // The guide must not invent codes the codebase does not emit.
  const documented = new Set([...guide.matchAll(/^\| `([a-z0-9_]+)`/gm)].map((match) => match[1]));
  for (const code of documented) {
    if (code === "detail") continue;
    assert.ok(codes.has(code) || ["reference_data_incomplete", "tls_verification_failed", "url_malformed", "url_policy_violation"].includes(code),
      `${code} is documented but never emitted`);
  }
});

test("the production preflight requires RLS and never lets its database proof be disabled", () => {
  const base = {
    NODE_ENV: "production",
    KARIXO_RELEASE_SHA: "a".repeat(40),
    NEXT_PUBLIC_SITE_URL: "https://karixo.example",
    AUTH_PASSWORD_PEPPER: "fixture-pepper-16ch",
    NEXT_PUBLIC_USE_MOCK_API: "false",
    KARIXO_STARTUP_DB_CHECK: "true",
    DATABASE_URL: "postgresql://karixo_runtime:fixture@127.0.0.1:65432/karixo",
    DATABASE_RLS_CONTEXT_ENABLED: "true",
    DATABASE_RLS_CONTEXT_SECRET: "a".repeat(64),
    KARIXO_STARTUP_DB_BUDGET_MS: "50",
  };
  // Explicit private-network TLS opt-in is accepted by config; the probe then
  // fails only because the fixture DB intentionally has no listener.
  const ok = runNode(["scripts/startup-check.mjs"], { ...base, DATABASE_SSL: "disable", DATABASE_URL: `${base.DATABASE_URL}?sslmode=disable` });
  assert.equal(ok.status, 3, ok.stderr);
  assert.match(ok.stdout, /"event":"config_ok"/);
  assert.match(ok.stdout, /"event":"database_tls_disabled"/);
  assert.match(ok.stderr, /database_unreachable/);
  const tlsLog = ok.stdout.split("\n").find((line) => line.includes("database_tls_disabled")) ?? "";
  assert.doesNotMatch(tlsLog, /127\.0\.0\.1|DATABASE_URL|fixture/);
  // A URL demanding TLS under the disable gate is a contradiction, rejected
  // before a socket with the documented policy label.
  const mismatch = runNode(["scripts/startup-check.mjs"], { ...base, DATABASE_SSL: "disable", DATABASE_URL: `${base.DATABASE_URL}?sslmode=verify-full` });
  assert.equal(mismatch.status, 2);
  assert.match(mismatch.stderr, /"reason":"database_url_rejected"/);
  assert.match(mismatch.stderr, /"detail":"url_policy_violation"/);
  for (const value of ["", "false", "require", "verify-ca", "true"]) {
    const refused = runNode(["scripts/startup-check.mjs"], { ...base, DATABASE_SSL: value });
    assert.equal(refused.status, 2, `DATABASE_SSL=${value || "(unset)"} must stay refused in production`);
    assert.match(refused.stderr, /database_tls_must_be_verify_full/);
  }
  const tlsOff = runNode(["scripts/startup-check.mjs"], { ...base, DATABASE_SSL: "disable", NODE_TLS_REJECT_UNAUTHORIZED: "0" });
  assert.equal(tlsOff.status, 2);
  assert.match(tlsOff.stderr, /node_tls_verification_disabled/);
  const noContext = runNode(["scripts/startup-check.mjs"], { ...base, DATABASE_RLS_CONTEXT_ENABLED: "false" });
  assert.equal(noContext.status, 2);
  assert.match(noContext.stderr, /rls_context_required/);
  const disabledProbe = runNode(["scripts/startup-check.mjs"], { ...base, KARIXO_STARTUP_DB_CHECK: "false" });
  assert.equal(disabledProbe.status, 2);
  assert.match(disabledProbe.stderr, /rls_requires_startup_database_check/);
  const wrongRole = runNode(["scripts/startup-check.mjs"], { ...base,
    DATABASE_SSL: "disable", DATABASE_URL: "postgresql://postgres:fixture@127.0.0.1:65432/karixo?sslmode=disable" });
  assert.equal(wrongRole.status, 2);
  assert.match(wrongRole.stderr, /runtime_database_role_required/);
});

test("the hosted migration gate stays closed without an explicit TLS policy", () => {
  const base = {
    DATABASE_URL: "postgresql://karixo_runtime:fixture@db.invalid/karixo",
    MIGRATION_DATABASE_URL: "postgresql://karixo_migrator:fixture@db.invalid/karixo",
  };
  const refused = runNode(["scripts/migrate.mjs", "--remote"], { ...base, DATABASE_SSL: "false" });
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /--remote requires DATABASE_SSL=verify-full/);
  // A URL demanding TLS under the disable gate is a contradiction: refuse it
  // before any socket.
  const contradiction = runNode(["scripts/migrate.mjs", "--remote"], {
    ...base,
    DATABASE_SSL: "disable",
    MIGRATION_DATABASE_URL: "postgresql://karixo_migrator:fixture@db.invalid/karixo?sslmode=verify-full",
  });
  assert.equal(contradiction.status, 2);
  assert.match(contradiction.stderr, /invalid PostgreSQL connection configuration/);
});

test("the workflow mirror apply gate accepts the explicit disable opt-in only", () => {
  const base = { DATABASE_URL: "postgresql://karixo_runtime:fixture@db.invalid/karixo" };
  // The mirror reports blocked reasons on stdout (its JSON log stream).
  const refused = runNode(["scripts/sync-workflow-mirror.mjs", "--apply"], { ...base, DATABASE_SSL: "false" });
  assert.equal(refused.status, 2);
  assert.match(refused.stdout, /database_tls_must_be_verify_full/);
  const bundleExists = existsSync(join(root, "scripts", ".build", "reference-data.cjs"));
  const passed = runNode(["scripts/sync-workflow-mirror.mjs", "--apply"], { ...base, DATABASE_SSL: "disable" });
  // The TLS gate never blocks the explicit opt-in: on a clean checkout (no
  // build bundle) it fails closed on the bundle instead, and with a bundle it
  // fails at the unreachable fixture endpoint — never with the TLS reason.
  assert.doesNotMatch(passed.stdout, /database_tls_must_be_verify_full/);
  if (!bundleExists) {
    assert.equal(passed.status, 2);
    assert.match(passed.stdout, /reference_bundle_missing/);
  }
});

test("Realtime migrations isolate lookup privileges and refuse broad authenticated grants", () => {
  const guide = read("docs/RUNFLARE-DEPLOY-FA.md");
  const baseMigration = read("drizzle/0029_realtime_rls.sql");
  const securityMigration = read("drizzle/0062_realtime_runtime_roles.sql");
  assert.match(guide, /verification blocker هنوز باز است/);
  assert.match(guide, /Realtime روی Runflare\/PostgreSQL خام را production-ready تلقی نکنید/);
  assert.match(baseMigration, /CREATE ROLE authenticated NOLOGIN/);
  assert.match(securityMigration, /required NOLOGIN role authenticated must be provisioned by DBA/);
  assert.match(securityMigration, /SECURITY DEFINER/);
  assert.match(securityMigration, /SET search_path = pg_catalog, pg_temp/);
  assert.ok(securityMigration.includes("REVOKE ALL PRIVILEGES ON TABLE public.conversations, public.specialist_profiles FROM PUBLIC, authenticated"));
  assert.ok(securityMigration.includes("GRANT SELECT ON TABLE public.messages, public.notifications TO authenticated"));
  assert.doesNotMatch(securityMigration, /GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated/);
  assert.match(securityMigration, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE/);
  const grantList = securityMigration.match(/GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE([\s\S]*?) TO karixo_runtime;/)?.[1] ?? "";
  const grantedTables = [...grantList.matchAll(/public\.([a-z_][a-z0-9_]*)/g)].map((match) => match[1]);
  assert.equal(grantedTables.length, 89);
  assert.equal(new Set(grantedTables).size, 89, "the reviewed runtime allowlist must contain 89 unique relations");
  assert.ok(securityMigration.includes("REVOKE UPDATE, DELETE ON TABLE public.ledger_entries, public.financial_audit_logs FROM karixo_runtime"));
  const usersBoundary = read("drizzle/0096_users_runtime_delete_boundary.sql");
  assert.match(usersBoundary, /REVOKE DELETE ON TABLE public\.users FROM PUBLIC,authenticated,karixo_runtime/);
  assert.match(usersBoundary, /REVOKE DELETE ON TABLE public\.users FROM karixo_backend_api/);
  assert.match(usersBoundary, /REVOKE DELETE ON TABLE public\.users FROM karixo_identity_job/);
  const adoptionSource = read("scripts/adopt-runflare-postgres.mjs");
  assert.match(adoptionSource, /REVOKE DELETE ON TABLE public\.users FROM karixo_runtime/);
  assert.match(adoptionSource, /acl\.relname !== "users"/);
  for (const protectedRelation of ["booking_stats_event_receipts", "specialist_private_profiles", "user_auth_credentials", "karixo_marketplace_requests", "karixo_marketplace_specialist_accounts"]) {
    assert.ok(adoptionSource.includes(protectedRelation), `adoption schema inventory explicitly reviews ${protectedRelation}`);
  }
  const audit = read("docs/runtime-access-audit-fa.md");
  const inventory = audit.split("### Inventory فهرست ۸۹ رابطه")[1]?.split("## جداسازی کاربر")[0] ?? "";
  const documentedTables = [...inventory.matchAll(/`([a-z][a-z0-9_]*)`/g)].map((match) => match[1]).sort();
  assert.deepEqual(documentedTables, [...grantedTables].sort(), "the human audit inventory must exactly match the SQL allowlist");
  assert.ok(securityMigration.includes("public.users"));
  const chatMigration = read("drizzle/0065_chat_runtime_rls.sql");
  const chatPolicy = read("deploy/runflare/server-rls.sql");
  assert.match(chatMigration, /karixo_chat_conversations_select/);
  assert.match(chatMigration, /karixo_chat_messages_insert/);
  assert.match(chatMigration, /GRANT UPDATE \(is_read, read_at\)/);
  assert.match(chatMigration, /DROP POLICY IF EXISTS karixo_runtime_access ON public\.messages/);
  assert.doesNotMatch(chatMigration, /CREATE POLICY karixo_chat_[^;]*?(?:USING|WITH CHECK) \(true\)/);
  assert.doesNotMatch(chatPolicy, /CREATE POLICY karixo_chat_[^;]*?(?:USING|WITH CHECK) \(true\)/);
  assert.match(chatPolicy, /karixo_rls_chat_can_read/);
  assert.ok(read("scripts/release-state.mjs").includes("coalesce(with_check,'')='true'"),
    "release readiness must detect broad INSERT WITH CHECK policies as well as USING policies");
  assert.doesNotMatch(securityMigration, /^\\s*ALTER DEFAULT PRIVILEGES/m);
  assert.doesNotMatch(securityMigration, /public\\._karixo_migrations/);
  const migrationRunner = read("scripts/migrate.mjs");
  assert.match(migrationRunner, /MIGRATION_DATABASE_URL/);
  assert.match(migrationRunner, /r\.rolname = 'karixo_migrator'/);
  assert.match(migrationRunner, /d\.datdba = r\.oid AND n\.nspowner = r\.oid/);
  assert.match(read("src/db/ensure-auth-schema.ts"), /NODE_ENV === "production"\) return/);
  assert.match(read("src/db/ensure-ticket-schema.ts"), /NODE_ENV === "production" \|\| process\.env\.DATABASE_RLS_CONTEXT_ENABLED === "true"/);
});

test("the production adoption plan is rollback-aware and explicitly gates provider-only proof", () => {
  const plan = read("docs/runflare-cutover-plan-fa.md");
  const adoption = read("scripts/adopt-runflare-postgres.mjs");
  assert.match(plan, /snapshot\/PITR/);
  assert.match(plan, /restore.*clone/i);
  assert.match(plan, /rollback عادی یعنی برگرداندن نسخه\/DSN به role قبلی روی \*\*همان دیتابیس فعلی\*\*/);
  assert.match(plan, /Restore از backup، rollback عادی نیست/);
  assert.match(plan, /بدون این شواهد و تأیید DBA، production execution blocker است/);
  assert.match(adoption, /SET lock_timeout = '250ms'/);
  assert.match(adoption, /SET statement_timeout = '10s'/);
  assert.match(adoption, /Replace runtime ACLs in one transaction/);
  assert.match(adoption, /legacyDmlBridgeRetained: true/);
});

test("the operator guide keeps the deployment contract it advertises", () => {
  const guide = read("docs/RUNFLARE-DEPLOY-FA.md");
  assert.match(guide, /node scripts\/release-runflare\.mjs/, "the deploy command must be named exactly as wired in package.json");
  assert.match(guide, /DATABASE_SSL.*verify-full/s);
  assert.match(guide, /\/api\/live/);
  assert.match(guide, /runflare-web/, "the Docker target must be named");
  // It must be honest about the one thing the operator has to check in the panel.
  assert.match(guide, /Dockerfile path|Docker target/);
  // It must never suggest disabling TLS verification.
  assert.doesNotMatch(guide, /NODE_TLS_REJECT_UNAUTHORIZED=0[^\n]*راه‌حل مجاز/);
  assert.match(read("README.md"), /RUNFLARE-DEPLOY-FA\.md/);
});

test("production TLS policy is verify-full and never silently downgraded", () => {
  const source = read("scripts/managed-postgres.mjs");
  assert.match(source, /rejectUnauthorized: true/);
  const preflight = read("scripts/startup-check.mjs");
  assert.match(preflight, /verify-full/);
  const migrate = read("scripts/migrate.mjs");
  assert.match(migrate, /--remote requires DATABASE_SSL=verify-full/, "the hosted migration path must refuse plaintext");
});
