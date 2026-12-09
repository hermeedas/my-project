#!/usr/bin/env node
// ─── SERVICE WORKFLOW MIRROR — HOSTED (pure node) ───────────────────────────
// `scripts/sync-service-workflow.mjs` derives the booking workflow from
// `src/db/service-workflow.ts`, but it reads that module through `tsx`, which a
// production image (`npm ci --omit=dev`) does not have. This is the same
// reconciliation, driven by the workflow table that
// `scripts/build-reference-data.mjs` compiles from that very module — so there
// is still exactly ONE derivation (the TypeScript source), and a hosted
// deployment runs the identical rules as a local one.
//
// The table comes from `reference-data.cjs --workflow-table`, generated at
// build time from the same commit. Nothing here re-implements the classifier.
//
// What it writes, and what it deliberately does NOT touch:
//   • service_category  — always set. Purely derived; no override concept.
//   • booking_mode      — set ONLY when the stored value is not in the
//                         risk-derived allow-list. A specialist's valid choice
//                         is never clobbered.
//   • booking_type      — re-derived from the final mode, so the two columns
//                         can never contradict each other.
//   • is_deposit_required / deposit_percentage — from the taxonomy deposit
//                         policy, and ONLY when currently false/0. An existing
//                         specialist-chosen deposit is never removed.
//   • A claimed service with no config row is created from the derivation
//     (`--apply`); an existing row is never overwritten by that path.
//
// Modes:
//   (default)  read-only drift report; exit 3 when the database disagrees with
//              the derivation (same contract as `db:sync-reference --check`)
//   --apply    reconcile, then re-read to PROVE convergence; exit 3 if anything
//              is still wrong after the write
//
// Authorization: like every other write path to a hosted database in this
// repository, `--apply` requires `DATABASE_SSL=verify-full` (CA-verified TLS)
// or an explicit `DATABASE_SSL=disable` for a private-network PostgreSQL
// without server TLS; the URL must then agree (sslmode=disable or absent).

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import pg from "pg";
import { runtimePgConfig } from "./managed-postgres.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const apply = args.length === 1 && args[0] === "--apply";
if (args.length && !apply) {
  console.error(JSON.stringify({ component: "workflow_mirror", event: "rejected", reason: "unrecognized_arguments" }));
  process.exit(2);
}

const log = (event, extra = {}) => console.log(JSON.stringify({ component: "workflow_mirror", event, ...extra }));

const databaseUrl = process.env.DATABASE_URL?.trim();
if (!databaseUrl) {
  log("blocked", { reason: "database_url_missing" });
  process.exit(2);
}

const databaseSsl = (process.env.DATABASE_SSL ?? "").trim().toLowerCase();
if (apply && !["verify-full", "disable"].includes(databaseSsl)) {
  log("blocked", { reason: "database_tls_must_be_verify_full" });
  process.exit(2);
}

const bundlePath = join(root, "scripts", ".build", "reference-data.cjs");
if (!existsSync(bundlePath)) {
  log("blocked", { reason: "reference_bundle_missing", hint: "run `npm run build:reference` first" });
  process.exit(2);
}

/**
 * The table comes from the bundle in a child process (`--workflow-table`), so
 * this script never loads the sync entrypoint's database modules and the
 * derivation always runs in the environment the bundle was built for. Only PATH
 * is inherited — no DSN, no provider keys.
 */
function loadProfiles() {
  const probe = spawnSync(process.execPath, [bundlePath, "--workflow-table"], {
    cwd: root,
    env: { PATH: process.env.PATH },
    encoding: "utf8",
    timeout: 30_000,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (probe.status !== 0) throw new Error("the workflow table could not be generated");
  const line = probe.stdout.trim().split("\n").pop();
  const profiles = JSON.parse(line);
  if (!Array.isArray(profiles) || profiles.length === 0) throw new Error("WORKFLOW_MIRROR_PROFILES is empty");
  if (new Set(profiles.map((p) => p.slug)).size !== profiles.length) throw new Error("duplicate slugs in the mirror table");
  for (const p of profiles) {
    if (!p.slug || !p.serviceCategory || !p.bookingMode || !p.bookingType || !Array.isArray(p.allowedBookingModes)) {
      throw new Error("mirror table has an incomplete profile");
    }
  }
  return profiles;
}

let profiles;
try {
  profiles = loadProfiles();
} catch (error) {
  log("blocked", { reason: "workflow_table_invalid", detail: String(error?.message ?? "").slice(0, 120) });
  process.exit(2);
}
const bySlug = new Map(profiles.map((p) => [p.slug, p]));

let client;
try {
  client = new pg.Client(runtimePgConfig(databaseUrl));
} catch {
  log("blocked", { reason: "database_url_rejected" });
  process.exit(2);
}

/**
 * One full pass over the mirror. `write: false` only counts; `write: true`
 * issues the same UPDATE/INSERT the local reconciliation does. Running the pass
 * again after writing is how this proves convergence instead of claiming it.
 */
async function analyze(write) {
  const configs = await client.query(`
    SELECT c.id, s.slug, c.booking_mode, c.booking_type,
           c.service_category, c.is_deposit_required, c.deposit_percentage
      FROM service_booking_configs c
      JOIN services s ON s.id = c.service_id
  `);

  const counts = { category: 0, bookingMode: 0, bookingType: 0, deposit: 0, missingRows: 0 };
  let unclassified = 0;
  let created = 0;

  for (const row of configs.rows) {
    const profile = bySlug.get(row.slug);
    if (!profile) {
      // A service the canonical taxonomy does not know. Report it; never guess.
      unclassified++;
      continue;
    }
    const modeIsValid = profile.allowedBookingModes.includes(row.booking_mode);
    const nextMode = modeIsValid ? row.booking_mode : profile.bookingMode;
    // booking_type must always agree with the final mode.
    const finalType =
      nextMode === "direct_booking" ? "direct" : nextMode === "disabled" ? "no_booking" : "approval_required";

    const setClauses = [];
    const params = [row.id];
    if (row.service_category !== profile.serviceCategory) {
      params.push(profile.serviceCategory);
      setClauses.push(`service_category = $${params.length}`);
      counts.category++;
    }
    if (!modeIsValid) {
      params.push(nextMode);
      setClauses.push(`booking_mode = $${params.length}`);
      counts.bookingMode++;
    }
    if (row.booking_type !== finalType) {
      params.push(finalType);
      setClauses.push(`booking_type = $${params.length}`);
      counts.bookingType++;
    }
    if (!row.is_deposit_required && profile.supportsDeposit) {
      params.push(true);
      setClauses.push(`is_deposit_required = $${params.length}`);
      counts.deposit++;
    }
    if (Number(row.deposit_percentage) === 0 && profile.supportsDeposit) {
      params.push(30);
      setClauses.push(`deposit_percentage = $${params.length}`);
      counts.deposit++;
    }
    if (setClauses.length === 0) continue;

    if (write) {
      await client.query(
        `UPDATE service_booking_configs SET ${[...setClauses, "updated_at = now()"].join(", ")} WHERE id = $1`,
        params
      );
    }
  }

  // A claimed service with no config row is invisible to the capability
  // resolver. It is created from the same derivation; an existing row is never
  // touched (unique index on specialist_id + service_id).
  const unconfigured = await client.query(`
    SELECT ss.specialist_id, ss.service_id, s.slug
      FROM specialist_services ss
      JOIN services s ON s.id = ss.service_id
      LEFT JOIN service_booking_configs c
             ON c.specialist_id = ss.specialist_id AND c.service_id = ss.service_id
     WHERE c.id IS NULL
  `);

  for (const row of unconfigured.rows) {
    const profile = bySlug.get(row.slug);
    if (!profile) {
      unclassified++;
      continue;
    }
    counts.missingRows++;
    if (!write) continue;
    await client.query(
      `INSERT INTO service_booking_configs
         (specialist_id, service_id, service_category, booking_mode, booking_type,
          is_deposit_required, deposit_percentage)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (specialist_id, service_id) DO NOTHING`,
      [
        row.specialist_id,
        row.service_id,
        profile.serviceCategory,
        profile.bookingMode,
        profile.bookingType,
        profile.supportsDeposit,
        profile.supportsDeposit ? 30 : 0,
      ]
    );
    created++;
  }

  const driftTotal = counts.category + counts.bookingMode + counts.bookingType + counts.deposit + counts.missingRows;
  return { rows: configs.rowCount, drift: counts, driftTotal, unclassified, created };
}

try {
  await client.connect();

  // The schema must exist first. A missing table is a schema problem, not a
  // reconciliation problem, and must never be "fixed" by creating rows.
  const schema = await client.query(`
    SELECT
      to_regclass('public.service_booking_configs') IS NOT NULL AS configs,
      to_regclass('public.specialist_services')     IS NOT NULL AS claims,
      EXISTS (
        SELECT 1 FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid
         WHERE t.typname = 'booking_service_category' AND e.enumlabel = 'project'
      ) AS enum_ok
  `);
  const state = schema.rows[0];
  if (!state.configs || !state.claims || !state.enum_ok) {
    log("blocked", { reason: "schema_not_migrated" });
    process.exit(3);
  }

  if (apply) {
    // Writes commit as they go: a config row is independent of the next one and
    // the platform serves traffic from this table, so holding one long
    // transaction here would block booking writes for the duration.
    const before = await analyze(true);
    const after = await analyze(false);
    const clean = after.driftTotal === 0 && after.unclassified === 0;
    const payload = {
      mode: "apply",
      profiles: profiles.length,
      rows: after.rows,
      repaired: before.drift,
      created: before.created,
      remaining: after.drift,
      unclassified: after.unclassified,
      consistent: clean,
    };
    if (!clean) {
      // A row that is still wrong after being written is a real bug, not a
      // deployment nuisance: fail the release instead of reporting success.
      log("apply_incomplete", payload);
      process.exit(3);
    }
    log("applied", payload);
    process.exit(0);
  }

  const result = await analyze(false);
  const clean = result.driftTotal === 0 && result.unclassified === 0;
  log(clean ? "consistent" : "incomplete", {
    mode: "check",
    profiles: profiles.length,
    rows: result.rows,
    drift: result.drift,
    unclassified: result.unclassified,
    consistent: clean,
  });
  // Same contract as `db:sync-reference --check`: a non-zero exit lets a
  // release rehearsal fail instead of deploying an inconsistent catalog.
  process.exit(clean ? 0 : 3);
} catch (error) {
  log("failed", { reason: "database_error", code: String(error?.code ?? "unavailable").slice(0, 24) });
  process.exit(1);
} finally {
  await client.end().catch(() => {});
}
