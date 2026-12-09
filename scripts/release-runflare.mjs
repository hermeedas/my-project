#!/usr/bin/env node
// ─── KARIXO RELEASE COMMAND (Runflare Docker service) ───────────────────────
// The Runflare "deploy command" runs ONCE per deployment, before the new
// container takes traffic — exactly the window in which schema and reference
// data may change. It is not part of the container's start path, so a slow or
// failing migration can never turn into a crash loop.
//
// Two steps, both idempotent, both safe to re-run on every deploy:
//
//   1. `node scripts/migrate.mjs --remote`  schema (drizzle journal, in order,
//                                           statement by statement, over the
//                                           same CA-verified TLS connection)
//   2. `node scripts/.build/reference-data.cjs`  reference data (geography,
//                                      taxonomy, RBAC catalog, feature-flag
//                                      registry)
//   3. `node scripts/sync-workflow-mirror.mjs --apply`  derived booking-config
//                                      mirror
//                                      (the same TypeScript source that seeds
//                                      them locally, so a hosted target is not
//                                      left with defaults that differ from a
//                                      local one)
//
// Deliberate constraints:
//   • Refuses to run without DATABASE_URL (runtime) and
//     MIGRATION_DATABASE_URL (DDL authority) — missing either is fail-closed.
//   • Refuses to run in a PREVIEW context (deploy-preview/branch-deploy): a
//     pull-request preview must never write to a shared database.
//   • Runs steps through child processes with an inherited environment:
//     migrations consume MIGRATION_DATABASE_URL, app/reference sync consumes
//     DATABASE_URL, and TLS is verified by the shared PostgreSQL config.
//   • Prints the step, its exit code and nothing else — never a DSN.
//
// Usage:
//   npm run release            # migrate + reference data
//   npm run release -- --check # read-only: report pending migrations and gaps
//
// This is NOT the retired four-role managed release contract: that one
// requires an enrolled target marker, a private migration role and an explicit
// approval flag. Runflare single-service deployments do not have that topology.

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const checkOnly = args.length === 1 && args[0] === "--check";
if (args.length && !checkOnly) {
  console.error("[release] unrecognized arguments (only --check is accepted)");
  process.exit(2);
}

const log = (event, extra = {}) => console.log(JSON.stringify({ component: "release", event, ...extra }));

if (!process.env.DATABASE_URL?.trim() || (!checkOnly && !process.env.MIGRATION_DATABASE_URL?.trim())) {
  console.error(JSON.stringify({
    component: "release",
    event: "blocked",
    reason: !process.env.DATABASE_URL?.trim() ? "runtime_database_url_missing" : "migration_database_url_missing",
    hint: checkOnly
      ? "set DATABASE_URL for the least-privilege runtime role (verified TLS)"
      : "set DATABASE_URL for the least-privilege runtime role and MIGRATION_DATABASE_URL for the migration-only role (both with verified TLS)",
  }));
  process.exit(2);
}

const context = (process.env.CONTEXT ?? "").trim();
if (["deploy-preview", "branch-deploy"].includes(context)) {
  console.error(JSON.stringify({ component: "release", event: "blocked", reason: "preview_context_must_not_migrate", context }));
  process.exit(2);
}

const bundle = join(root, "scripts", ".build", "reference-data.cjs");
if (!existsSync(bundle)) {
  // Fail closed: skipping the reference step would deploy an empty catalog
  // while the build itself looked successful.
  console.error(JSON.stringify({
    component: "release",
    event: "blocked",
    reason: "reference_bundle_missing",
    hint: "run `npm run build:reference` in the build step",
  }));
  process.exit(2);
}

function run(label, command, commandArgs, env = process.env) {
  log("step", { step: label });
  const result = spawnSync(command, commandArgs, { cwd: root, stdio: "inherit", env });
  if (result.error) {
    console.error(JSON.stringify({ component: "release", event: "step_error", step: label, code: result.error.code ?? "unavailable" }));
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(JSON.stringify({ component: "release", event: "step_failed", step: label, status: result.status }));
    process.exit(result.status ?? 1);
  }
  log("step_ok", { step: label });
}

const runtimeEnv = { ...process.env };
delete runtimeEnv.MIGRATION_DATABASE_URL;

if (checkOnly) {
  // Read-only rehearsal: reference data reports gaps and writes nothing; the
  // migration runner has no dry-run, so it is reported rather than executed.
  run("reference_data_check", process.execPath, [bundle, "--check"], runtimeEnv);
  run("workflow_mirror_check", process.execPath, [join(root, "scripts", "sync-workflow-mirror.mjs")], runtimeEnv);
  log("done", { mode: "check" });
  process.exit(0);
}

run("migrate", process.execPath, [join(root, "scripts", "migrate.mjs"), "--remote"]);
run("reference_data", process.execPath, [bundle], runtimeEnv);
// The mirror is reconciled from the code in this image, so a hosted deployment
// gets exactly the booking modes a local one does. It reads the derivation from
// the same build-time bundle (no tsx in a production image). `--apply` must be
// explicit: without it the script only reports drift.
run("workflow_mirror", process.execPath, [join(root, "scripts", "sync-workflow-mirror.mjs"), "--apply"], runtimeEnv);
log("done", { mode: "apply" });
