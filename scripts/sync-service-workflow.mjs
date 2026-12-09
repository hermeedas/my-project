#!/usr/bin/env node
// ─── KARIXO SERVICE WORKFLOW SYNC (Phase 1, H-7) ───────────────────────────
// Makes `service_booking_configs.service_category` / `.booking_mode` /
// `.booking_type` a DERIVED MIRROR of `src/db/service-workflow.ts`, which stays
// the single source of truth (it derives from `src/db/taxonomy.ts` +
// `src/db/service-risk.ts`). Same shape as `scripts/sync-rbac.mjs`: TS is the
// SSOT, the DB is a generated mirror, the operation is idempotent and safe to
// re-run on every deploy.
//
// Why this is not SQL inside migration 0032: re-implementing the classification
// rules in SQL would create a second copy of the rule set — exactly the
// duplication this workstream exists to remove. The migration adds the columns
// and enum values; this script fills them from the one derivation.
//
// What it writes, and what it deliberately does NOT touch:
//   • service_category  — always set. Purely derived; no override concept.
//   • booking_mode      — set ONLY when the stored value is not in the risk-
//                         derived allow-list (stale/invalid, e.g. a MEDIUM-risk
//                         service sitting on the old `direct_booking` column
//                         default). A specialist's valid choice is never
//                         clobbered.
//   • booking_type      — re-derived from the final mode so the two columns can
//                         never contradict each other.
//   • is_deposit_required / deposit_percentage — set from the taxonomy deposit
//                         policy ONLY when currently false/0. An existing
//                         specialist-chosen deposit is never removed.
//
// Never prints credentials.

import { existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { runtimePgConfig } from "./managed-postgres.mjs";
import { readWorkflowProfiles } from "./workflow-profile-source.mjs";

if (process.argv.length > 2) {
  console.error("[sync-workflow] standalone arguments are unsupported; use the controlled migrator for managed reconciliation");
  process.exit(2);
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.warn("[sync-workflow] DATABASE_URL is not set — skipping (build-only environment).");
  process.exit(0);
}

// ── 1. Read the derivation from the TS source of truth ─────────────────────
// Uses tsx (already a devDependency, same as src/tests/run-all.ts and
// scripts/sync-rbac.mjs) so the rule set is never duplicated in this script.
const tsxCli = join(root, "node_modules", "tsx", "dist", "cli.mjs");
if (!existsSync(tsxCli)) {
  console.warn("[sync-workflow] tsx is not installed — skipping backfill (dependencies not installed).");
  process.exit(0);
}

let profiles;
try {
  profiles = readWorkflowProfiles(root);
} catch {
  console.error("[sync-workflow] cannot load the canonical workflow profiles");
  process.exit(1);
}
const bySlug = new Map(profiles.map((p) => [p.slug, p]));

// ── 2. Connect ─────────────────────────────────────────────────────────────
let client;
try {
  client = new pg.Client(runtimePgConfig(databaseUrl));
} catch {
  console.error("[sync-workflow] invalid database connection configuration");
  process.exit(2);
}

try {
  await client.connect();

  // The migration must have run first: `project` has to exist in the enum before
  // any row can hold it.
  const enumCheck = await client.query(
    `SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
      WHERE t.typname = 'booking_service_category' AND e.enumlabel = 'project'`
  );
  if (enumCheck.rowCount === 0) {
    console.error(
      "[sync-workflow] booking_service_category has no 'project' value — run `npm run migrate` first."
    );
    process.exit(1);
  }

  const configs = await client.query(`
    SELECT c.id, s.slug, c.booking_mode, c.booking_type,
           c.is_deposit_required, c.deposit_percentage
      FROM service_booking_configs c
      JOIN services s ON s.id = c.service_id
  `);

  let categories = 0;
  let modes = 0;
  let types = 0;
  let deposits = 0;
  let unclassified = 0;

  for (const row of configs.rows) {
    const profile = bySlug.get(row.slug);
    if (!profile) {
      // A service row the canonical taxonomy does not contain. Leave it alone
      // and report it — silently defaulting it would hide real drift.
      unclassified++;
      continue;
    }
    const allowed = new Set(profile.allowedBookingModes);
    const modeIsValid = allowed.has(row.booking_mode);
    const nextMode = modeIsValid ? row.booking_mode : profile.bookingMode;

    // booking_type must always agree with booking_mode, even when the mode was
    // a valid specialist choice (legacy rows predate the pairing).
    const typeForMode =
      nextMode === "direct_booking" ? "direct" : nextMode === "disabled" ? "no_booking" : "approval_required";
    const finalType = typeForMode;

    const setClauses = ["service_category = $2", "updated_at = now()"];
    const params = [row.id, profile.serviceCategory];
    if (!modeIsValid) {
      params.push(nextMode);
      setClauses.push(`booking_mode = $${params.length}`);
      modes++;
    }
    if (row.booking_type !== finalType) {
      params.push(finalType);
      setClauses.push(`booking_type = $${params.length}`);
      types++;
    }
    if (!row.is_deposit_required && profile.supportsDeposit) {
      params.push(true);
      setClauses.push(`is_deposit_required = $${params.length}`);
      deposits++;
    }
    if (Number(row.deposit_percentage) === 0 && profile.supportsDeposit) {
      params.push(30);
      setClauses.push(`deposit_percentage = $${params.length}`);
    }
    categories++;

    await client.query(
      `UPDATE service_booking_configs SET ${setClauses.join(", ")} WHERE id = $1`,
      params
    );
  }

  // A claimed service with no config row is invisible to the capability
  // resolver, so create one from the same derivation. Existing rows are never
  // touched here (the unique index is (specialist_id, service_id)).
  const unconfigured = await client.query(`
    SELECT ss.specialist_id, ss.service_id, s.slug
      FROM specialist_services ss
      JOIN services s ON s.id = ss.service_id
      LEFT JOIN service_booking_configs c
             ON c.specialist_id = ss.specialist_id AND c.service_id = ss.service_id
     WHERE c.id IS NULL
  `);

  let created = 0;
  for (const row of unconfigured.rows) {
    const profile = bySlug.get(row.slug);
    if (!profile) {
      unclassified++;
      continue;
    }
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

  console.log(
    `[sync-workflow] ${categories} config row(s) reconciled — ` +
      `${modes} invalid booking_mode reset, ${types} booking_type re-derived, ` +
      `${deposits} deposit default(s) applied, ${created} missing config row(s) created.`
  );
  if (unclassified > 0) {
    console.warn(
      `[sync-workflow] ${unclassified} config row(s) point at a service slug the canonical taxonomy does not contain — left untouched.`
    );
  }
  console.log("[sync-workflow] done — DB mirror matches src/db/service-workflow.ts.");
} catch (err) {
  console.error("[sync-workflow] FAILED:", err instanceof Error ? err.message : err);
  process.exit(1);
} finally {
  await client.end().catch(() => {});
}
