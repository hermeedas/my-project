#!/usr/bin/env node
// Local development or explicit, target-verified managed migration.
// Hosted builds use scripts/hosted-build.mjs and never invoke a migration.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { localPgConfig, managedPgConfig, privateNetworkPgConfig, safePgCode } from "./managed-postgres.mjs";
import { managedTargetQuery, matchesManagedEndpoint, parseManagedTargetId } from "./managed-target.mjs";
import { splitMigrationFile } from "./sql-statements.mjs";
import { readWorkflowProfiles } from "./workflow-profile-source.mjs";
import { inspectManagedWorkflow, reconcileManagedWorkflow } from "./managed-workflow-sync.mjs";
import {
  beginManagedMigration, ensureManagedMigrationState, finishManagedMigration, inspectMigrationState, migrationChecksum,
} from "./managed-migration-state.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const migrationsDir = join(root, "drizzle");

const args = process.argv.slice(2);

// Three modes, deliberately explicit:
//
//   (no flag)        LOCAL development — loopback PostgreSQL only. This is the
//                    default and cannot reach a remote host.
//   --remote         REMOTE — a hosted database (Runflare and equivalents),
//                    over a CA-verified TLS connection (DATABASE_SSL=verify-full),
//                    or — only for a private-network PostgreSQL whose server TLS
//                    is off — over an explicit plaintext connection
//                    (DATABASE_SSL=disable with sslmode=disable or no sslmode in
//                    MIGRATION_DATABASE_URL). Web queries continue using
//                    DATABASE_URL. No enroll marker or managed-target state;
//                    migration ledger rows are written only after every
//                    statement in that migration succeeded.
//   --managed-check  MANAGED plan  ) four-role contract: enrolled
//   --managed-apply  MANAGED apply ) target marker + checksum state + lock.
const remote = args.length === 1 && args[0] === "--remote";
const planOnly = args.length === 1 && args[0] === "--managed-check";
const managed = planOnly || (args.length === 1 && args[0] === "--managed-apply");
if (args.length && !remote && !managed) {
  console.error("[migrate] unrecognized arguments (expected none, --remote, --managed-check or --managed-apply)");
  process.exit(2);
}

const databaseUrl = remote
  ? process.env.MIGRATION_DATABASE_URL
  : process.env.DATABASE_URL;
if (!databaseUrl && (managed || remote)) {
  console.error(remote
    ? "[migrate] MIGRATION_DATABASE_URL is required in remote mode"
    : "[migrate] DATABASE_URL is required in managed mode");
  process.exit(2);
}
const targetId = managed ? parseManagedTargetId(process.env.KARIXO_MANAGED_TARGET_ID) : null;
if (managed && !targetId) {
  console.error("[migrate] KARIXO_MANAGED_TARGET_ID must identify an independently enrolled database");
  process.exit(2);
}
if (managed && !existsSync(join(root, "node_modules", "tsx", "dist", "cli.mjs"))) {
  console.error("[migrate] install dev dependencies before checking or applying the managed workflow");
  process.exit(2);
}
if (!databaseUrl) {
  console.warn(`[migrate] ${remote ? "MIGRATION_DATABASE_URL" : "DATABASE_URL"} is not set — skipping migrations (build-only environment).`);
  process.exit(0);
}

const journal = JSON.parse(readFileSync(join(migrationsDir, "meta", "_journal.json"), "utf8"));
const tags = journal.entries.map((e) => e.tag);
const sources = new Map();
let profiles;
if (managed) {
  for (const tag of tags) {
    const text = readFileSync(join(migrationsDir, `${tag}.sql`), "utf8");
    sources.set(tag, { text, sha256: migrationChecksum(text) });
  }
  try {
    profiles = readWorkflowProfiles(root);
  } catch {
    console.error("[migrate] unable to load canonical workflow profiles before opening the database");
    process.exit(2);
  }
}

// Each statement runs as its own transaction. A remote host is only ever
// reached in --remote / --managed-* mode: with CA-verified TLS, or — under an
// explicit DATABASE_SSL=disable gate — with plaintext to a private-network
// PostgreSQL that offers no TLS. The managed-target modes stay strict.
const databaseSsl = (process.env.DATABASE_SSL ?? "").trim().toLowerCase();
let client;
let managedConnection;
try {
  if (remote && databaseSsl === "disable") managedConnection = privateNetworkPgConfig(databaseUrl);
  else if (managed || remote) managedConnection = managedPgConfig(databaseUrl);
  client = new pg.Client(managedConnection ?? localPgConfig(databaseUrl));
} catch (err) {
  console.error("[migrate] invalid PostgreSQL connection configuration (loopback by default; remote requires --remote with DATABASE_SSL=verify-full, or an explicit DATABASE_SSL=disable for a private-network PostgreSQL without TLS)");
  process.exit(2);
}

if (remote) {
  if (databaseSsl !== "verify-full" && databaseSsl !== "disable") {
    console.error("[migrate] --remote requires DATABASE_SSL=verify-full for MIGRATION_DATABASE_URL (CA-verified TLS), or an explicit DATABASE_SSL=disable for a private-network PostgreSQL without TLS");
    process.exit(2);
  }
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0") {
    console.error("[migrate] --remote refuses to run with NODE_TLS_REJECT_UNAUTHORIZED=0");
    process.exit(2);
  }
}

if (managed && !matchesManagedEndpoint(managedConnection, process.env.KARIXO_MANAGED_TARGET_ENDPOINT)) {
  console.error("[migrate] DATABASE_URL does not match the independently approved endpoint");
  process.exit(2);
}

function redactedTarget(url) {
  try {
    const u = new URL(url);
    return `${u.hostname}:${u.port || 5432}/${u.pathname.replace(/^\//, "")}`;
  } catch {
    return "<unparseable url>";
  }
}

async function inspectManagedTarget() {
  let matched = false;
  try {
    const proof = await client.query(managedTargetQuery(targetId, managedConnection.database, managedConnection.user));
    matched = proof.rows[0]?.matched === true;
  } catch (err) {
    console.error(`[migrate] target identity could not be verified (code=${safePgCode(err)})`);
    return false;
  }
  if (!matched) {
    console.error("[migrate] target identity mismatch or standby; no migration was attempted");
    return false;
  }
  const { rows: [state] } = await client.query(`
    SELECT to_regclass('public._karixo_migrations') IS NOT NULL AS has_ledger,
           to_regclass('public._karixo_managed_migration_state') IS NOT NULL AS has_state,
           to_regclass('public.users') IS NOT NULL AS has_users,
           to_regclass('public.requests') IS NOT NULL AS has_requests
  `);
  const { rows } = state.has_ledger
    ? await client.query(`SELECT tag FROM public."_karixo_migrations"`)
    : { rows: [] };
  const applied = new Set(rows.map((row) => row.tag));
  const markers = state.has_state
    ? (await client.query(`SELECT tag, sha256, completed_at FROM public._karixo_managed_migration_state`)).rows
    : [];
  const markerStatus = inspectMigrationState(markers, applied, sources);
  if (markerStatus !== "valid") {
    console.error(`[migrate] managed migration ${markerStatus}; stop and rehearse recovery before retrying`);
    return false;
  }
  // Never guess which statements ran on a restored or partially initialized DB.
  const expectedPrefix = tags.slice(0, applied.size);
  if (((state.has_users || state.has_requests) && !applied.size) ||
      (applied.size && (!state.has_users || !state.has_requests)) ||
      expectedPrefix.length !== applied.size || expectedPrefix.some((tag) => !applied.has(tag))) {
    console.error("[migrate] existing schema and ledger require operator review; restore a matching ledger or a clean target");
    return false;
  }
  if (planOnly) {
    let workflow = { status: "not_checked_until_schema_is_current" };
    if (applied.size === tags.length) {
      const drift = await inspectManagedWorkflow(client, profiles);
      const status = drift.needsUpdate || drift.needsInsert ? "needs_reconciliation" : "reconciled_for_known_profiles";
      workflow = { status, ...drift };
    }
    console.log(JSON.stringify({
      targetIdentity: "verified",
      applied: applied.size,
      managedChecksumsVerified: markers.length,
      legacyEntriesUnverified: applied.size - markers.length,
      pending: tags.filter((tag) => !applied.has(tag)),
      workflow,
    }));
  }
  return true;
}

try {
  await client.connect();
  if (remote) {
    const { rows: [roleProof] } = await client.query(`
      SELECT r.rolname = 'karixo_migrator'
          AND r.rolcanlogin AND NOT r.rolsuper AND NOT r.rolcreatedb
          AND NOT r.rolcreaterole AND NOT r.rolbypassrls AND NOT r.rolinherit
          AND d.datdba = r.oid AND n.nspowner = r.oid
          AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member = r.oid)
        AS least_privilege
      FROM pg_catalog.pg_roles r
      JOIN pg_catalog.pg_database d ON d.datname = current_database()
      JOIN pg_catalog.pg_namespace n ON n.nspname = 'public'
      WHERE r.rolname = current_user
    `);
    if (roleProof?.least_privilege !== true) {
      console.error("[migrate] remote DSN must be the isolated karixo_migrator owner role (no superuser, role/database creation or memberships)");
      process.exit(1);
    }
  }
  // A hosted deployment may be re-released while the previous release is still
  // running. Serialise on a session lock: the second run waits, then finds the
  // schema already up to date instead of racing the first one's DDL.
  if (remote) {
    const { rows: [{ acquired }] } = await client.query(
      "SELECT pg_try_advisory_lock(hashtext('karixo_release_migrate')) AS acquired"
    );
    if (!acquired) {
      console.error("[migrate] another release is migrating this database; retry when it finishes");
      process.exitCode = 1;
      await client.end().catch(() => {});
      process.exit(1);
    }
  }
  if (managed) {
    await client.query("SET search_path TO public, pg_temp");
    if (planOnly) {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      await client.query("SET LOCAL lock_timeout = '5s'");
      await client.query("SET LOCAL statement_timeout = '45s'");
      const { rows: [{ acquired }] } = await client.query(
        "SELECT pg_try_advisory_xact_lock_shared(hashtext('karixo_managed_migrate')) AS acquired"
      );
      if (!acquired) {
        console.error("[migrate] a managed migration is in progress; re-run the read-only precheck later");
        process.exitCode = 1;
      } else if (!(await inspectManagedTarget())) process.exitCode = 1;
      await client.query("ROLLBACK");
    } else {
      const { rows: [{ acquired }] } = await client.query(
        "SELECT pg_try_advisory_lock(hashtext('karixo_managed_migrate')) AS acquired"
      );
      if (!acquired) {
        console.error("[migrate] another managed migration session holds the lock");
        process.exitCode = 1;
      } else if (!(await inspectManagedTarget())) {
        process.exitCode = 1;
      }
    }
  } else if (remote) {
    // A hosted target: report the endpoint only, never the role or the DSN.
    const { host, port, database } = managedConnection;
    console.log(`[migrate] connected (${databaseSsl === "disable" ? "private-network, no TLS" : "tls"}) to ${host}:${port}/${database}`);
  } else {
    console.log(`[migrate] connected to ${redactedTarget(databaseUrl)}`);
  }
  if (!planOnly && !process.exitCode) await applyMigrations();
} catch (err) {
  console.error("[migrate] FAILED:", managed ? `code=${safePgCode(err)}` : (err instanceof Error ? err.message : err));
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}

async function applyMigrations() {
  // Track applied migrations in a dedicated table (idempotent).
  await client.query(`
    CREATE TABLE IF NOT EXISTS "_karixo_migrations" (
      "tag" text PRIMARY KEY,
      "applied_at" timestamptz NOT NULL DEFAULT now()
    )
  `);

  if (managed) await ensureManagedMigrationState(client);

  const { rows } = await client.query(`SELECT tag FROM "_karixo_migrations"`);
  const applied = new Set(rows.map((r) => r.tag));

  // Bootstrap detection: if the tracking table is empty but the schema already
  // exists (production was migrated manually on Aug 11), mark migrations as
  // applied based on actual schema state instead of re-running them.
  if (!managed && !remote && applied.size === 0) {
    const probe = async (q) => (await client.query(q)).rows.length > 0;
    const hasUsers = await probe(`SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='users'`);
    if (hasUsers) {
      // Schema exists → find the highest migration whose marker object exists.
      const markers = {
        // NOTE: 0000 is detected via `requests` (NOT `users`) because the
        // runtime auth self-heal (src/db/ensure-auth-schema.ts) may have
        // created `users`/`sessions` on its own. Only a fully-applied 0000
        // migration creates `requests`, so this marker can't false-positive.
        "0000_init_schema": `SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='requests'`,
        "0001_financial_persistence": `SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='escrows'`,
        "0002_communication_persistence": `SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='user_activity_logs'`,
        "0003_rbac_foundation": `SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='user_roles'`,
        "0004_audit_entity_columns": `SELECT 1 FROM information_schema.columns WHERE table_name='audit_logs' AND column_name='entity_type'`,
        "0005_audit_actor_fk": `SELECT 1 FROM information_schema.columns WHERE table_name='admin_activity_logs' AND column_name='system_user_id' AND data_type='text'`,
        "0006_auth_sessions": `SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='sessions'`,
        "0007_customer_confirmed_status": `SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid=e.enumtypid WHERE t.typname='request_status' AND e.enumlabel='customer_confirmed'`,
        "0008_specialist_role_pro": `SELECT 1 FROM information_schema.columns WHERE table_name='specialist_profiles' AND column_name='trust_score'`,
        "0009_refunds_and_profile": `SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='refunds'`,
        "0010_payment_methods": `SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='payment_methods'`,
        "0011_favorites": `SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='favorites'`,
        "0012_terms_acceptance": `SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='accepted_terms'`,
        "0013_completion_fields": `SELECT 1 FROM information_schema.columns WHERE table_name='requests' AND column_name='completion_note'`,
        "0014_booking_system": `SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='bookings'`,
        "0015_booking_hardening": `SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid=e.enumtypid WHERE t.typname='booking_status' AND e.enumlabel='waiting_settlement'`,
        "0016_booking_final_hardening": `SELECT 1 FROM information_schema.columns WHERE table_name='specialist_booking_stats' AND column_name='dispute_count'`,
        "0017_booking_trust_marketplace_safety": `SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='specialist_trust_badges'`,
        "0018_trust_verification_reputation": `SELECT 1 FROM information_schema.columns WHERE (table_name='specialist_profiles' AND column_name='trust_score_updated_at') OR (table_name='specialist_private_profiles' AND column_name='trust_score_updated_at')`,
        "0019_foreign_key_index_coverage": `SELECT 1 FROM pg_indexes WHERE schemaname='public' AND indexname='idx_requests_client_id'`,
        "0020_financial_architecture": `SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='ledger_entries'`,
        "0021_service_delivery_capabilities": `SELECT 1 FROM information_schema.columns WHERE table_name='service_booking_configs' AND column_name='delivery_modes'`,
        "0022_otp_challenges_integrity_constraints": `SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='otp_challenges'`,
        "0023_reports_account_deletion": `SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='reports'`,
        "0024_production_hardening": `SELECT 1 FROM information_schema.columns WHERE table_name='otp_challenges' AND column_name='code_hash'`,
        "0025_fk_index_coverage": `SELECT 1 FROM pg_indexes WHERE schemaname='public' AND indexname='idx_reports_reviewed_by'`,
        "0026_booking_timezone_reservations": `SELECT 1 FROM information_schema.columns WHERE table_name='booking_settings' AND column_name='timezone'`,
        "0027_auth_recovery_totp": `SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='recovery_codes'`,
        "0028_scheduled_runs": `SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='scheduled_runs'`,
        "0029_realtime_rls": `SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='messages' AND policyname='messages_select_participant'`,
        "0030_dispute_one_open_per_request": `SELECT 1 FROM pg_indexes WHERE schemaname='public' AND indexname='uq_disputes_one_open_per_request'`,
        "0031_service_qualifications": `SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='specialist_service_qualifications'`,
        // 0032 adds enum values, a column and a CHECK constraint. The column is
        // the marker: it is the only one of the three that is unambiguously
        // created by this migration and by nothing else.
        "0032_specialist_capability_config": `SELECT 1 FROM information_schema.columns WHERE (table_name='specialist_profiles' AND column_name='onboarding_state') OR (table_name='specialist_private_profiles' AND column_name='onboarding_state')`,
        // 0033 conditionally validates verification_documents_document_type_check
        // (the convalidated flag is the marker — it is unambiguous and the
        // migration is idempotent, so a database that applied 0033 in the past
        // is correctly identified regardless of the data state).
        "0033_document_type_check_validate": `SELECT 1 FROM pg_constraint WHERE conrelid = 'verification_documents'::regclass AND conname = 'verification_documents_document_type_check' AND convalidated = true`,
      };
      for (const tag of tags) {
        const marker = markers[tag];
        if (marker && (await probe(marker))) {
          await client.query(`INSERT INTO "_karixo_migrations"(tag) VALUES ($1) ON CONFLICT DO NOTHING`, [tag]);
          applied.add(tag);
        }
      }
      console.log(`[migrate] bootstrap: detected ${applied.size}/${tags.length} migrations already applied`);
    }
  }

  let ran = 0;
  for (const tag of tags) {
    if (applied.has(tag)) continue;
    const source = sources.get(tag);
    const sqlText = source?.text ?? readFileSync(join(migrationsDir, `${tag}.sql`), "utf8");
    console.log(`[migrate] applying ${tag} ...`);
    const chunks = splitMigrationFile(sqlText);
    if (managed) await beginManagedMigration(client, tag, source.sha256);
    for (const stmt of chunks) {
      const s = stmt.trim();
      if (!s) continue;
      try {
        await client.query(s);
      } catch (err) {
        // Tolerate strictly idempotency-class errors (already exists /
        // duplicate) so a partially-applied migration can be completed.
        const code = err && err.code;
        const idempotent = ["42701", "42P07", "42710", "23505"].includes(code);
        if (managed) {
          console.error(`[migrate] ${tag} stopped (code=${safePgCode(err)}); review for partial application before retrying`);
          throw err;
        }
        if (!idempotent) throw new Error(`migration ${tag} failed (pg code ${code}): ${err.message}`);
        console.warn(`[migrate]   skipped already-applied statement in ${tag} (pg ${code})`);
      }
    }
    if (managed) await finishManagedMigration(client, tag, source.sha256);
    else await client.query(`INSERT INTO "_karixo_migrations"(tag) VALUES ($1) ON CONFLICT DO NOTHING`, [tag]);
    // Track it so the post-migration hooks below can see what this run applied.
    applied.add(tag);
    ran++;
  }

  console.log(ran === 0 ? "[migrate] schema up to date — nothing to apply." : `[migrate] applied ${ran} migration(s) successfully.`);
  if (remote && ran > 0) {
    // The workflow mirror (service_booking_configs) is derived from the same
    // TypeScript source in every topology; on a hosted target it is applied by
    // the release command after this step, never from inside the migrator.
    console.log("[migrate] remote: derived workflow mirror is reconciled by the release step");
  }

  // 0032 adds the workflow columns; their VALUES are derived in TypeScript
  // (src/db/service-workflow.ts) over the canonical taxonomy + risk classifier,
  // so re-implementing the rules in SQL would create a second source of truth.
  // The backfill therefore runs here, right after the DDL, and is idempotent —
  // it never clobbers a specialist's valid override.
  if (managed) {
    // Use the same connection which owns the session advisory lock. Separate
    // transactions for enum migrations are already complete; workflow writes
    // now commit together or roll back together.
    try {
      const result = await reconcileManagedWorkflow(client, profiles);
      console.log(JSON.stringify({ workflow: result }));
    } catch (err) {
      console.error("[migrate] workflow reconciliation not confirmed; run the read-only check before retrying");
      throw err;
    }
    return;
  }

  const hasWorkflowColumns =
    (await client.query(
      `SELECT 1 FROM information_schema.columns WHERE table_name='specialist_private_profiles' AND column_name='onboarding_state'`
    )).rowCount > 0;
  if (!remote && applied.has("0032_specialist_capability_config") && hasWorkflowColumns) {
    console.log("[migrate] reconciling service_booking_configs with src/db/service-workflow.ts ...");
    const sync = spawnSync("node", [join(root, "scripts", "sync-service-workflow.mjs")], {
      cwd: root,
      stdio: "inherit",
      env: process.env,
    });
    if (sync.status !== 0) {
      throw new Error("service-workflow backfill failed — schema and derived config would disagree");
    }
  }
}
