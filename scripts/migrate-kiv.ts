import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import {
  decideKivFoundationMigration,
  getKivSchemaPresence,
  KIV_FOUNDATION_EXPECTED_OBJECTS,
  KIV_FOUNDATION_INDEXES,
  KIV_FOUNDATION_MIGRATION_ID,
  KIV_FOUNDATION_TABLES,
  type KivMigrationLedgerRecord,
} from "../src/core/kiv/migration-state";
import { KivDatabaseConfigError, validateKivDatabaseEnvironment } from "../src/core/kiv/database";

class KivMigrationConfigurationError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = "KivMigrationConfigurationError";
  }
}

const LEDGER_TABLE = "public.kiv_migration_history";
const LOCK_NAMESPACE = "karixo.kiv.migration";
const MIGRATION_PATH = resolve(dirname(fileURLToPath(import.meta.url)), "../drizzle/pending/0050_kiv_foundation.sql");

interface SchemaInspection {
  present: string[];
  missing: string[];
}

function safeErrorCode(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && /^[A-Z0-9_]{1,40}$/.test(code)) return code;
  }
  return "migration_failed";
}

function assertMigrationEnvironment(mode: "apply" | "status"): URL {
  if (!process.env.DATABASE_URL?.trim()) {
    throw new KivMigrationConfigurationError("KIV_MIGRATION_APP_DATABASE_REQUIRED", "DATABASE_URL is required to prove the KIV target is separate from the application database");
  }
  const target = validateKivDatabaseEnvironment(process.env);
  if (mode === "apply" && process.env.NODE_ENV === "production" && process.env.KIV_MIGRATION_ALLOW_PRODUCTION !== "YES") {
    throw new KivMigrationConfigurationError("KIV_MIGRATION_PRODUCTION_GUARD", "Production KIV migration requires KIV_MIGRATION_ALLOW_PRODUCTION=YES after explicit release approval");
  }
  return target;
}

async function tableExists(client: Client): Promise<boolean> {
  const result = await client.query<{ present: boolean }>("SELECT to_regclass($1) IS NOT NULL AS present", [LEDGER_TABLE]);
  return result.rows[0]?.present === true;
}

async function readLedger(client: Client): Promise<KivMigrationLedgerRecord | null> {
  if (!(await tableExists(client))) return null;
  const result = await client.query<{ status: string; checksum: string }>(
    `SELECT status, checksum FROM ${LEDGER_TABLE} WHERE migration_id = $1`,
    [KIV_FOUNDATION_MIGRATION_ID],
  );
  return result.rows[0] ?? null;
}

async function inspectSchema(client: Client): Promise<SchemaInspection> {
  const present = new Set<string>();

  for (const table of KIV_FOUNDATION_TABLES) {
    const result = await client.query<{ present: boolean }>("SELECT to_regclass($1) IS NOT NULL AS present", [`public.${table}`]);
    if (result.rows[0]?.present) present.add(`table:${table}`);
  }

  const indexes = await client.query<{ indexname: string }>(
    "SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname = ANY($1::text[])",
    [KIV_FOUNDATION_INDEXES],
  );
  for (const row of indexes.rows) present.add(`index:${row.indexname}`);

  const functionResult = await client.query<{ present: boolean }>(
    "SELECT to_regprocedure('public.kiv_guard_case_status_transition()') IS NOT NULL AS present",
  );
  if (functionResult.rows[0]?.present) present.add("function:kiv_guard_case_status_transition()");

  const triggerResult = await client.query<{ present: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM pg_trigger t
       JOIN pg_class c ON c.oid = t.tgrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relname = 'kiv_cases'
         AND t.tgname = 'kiv_cases_guard_update' AND NOT t.tgisinternal
     ) AS present`,
  );
  if (triggerResult.rows[0]?.present) present.add("trigger:kiv_cases_guard_update");

  const ordered = [...KIV_FOUNDATION_EXPECTED_OBJECTS];
  return {
    present: ordered.filter((name) => present.has(name)),
    missing: ordered.filter((name) => !present.has(name)),
  };
}

async function ensureLedger(client: Client): Promise<void> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS ${LEDGER_TABLE} (
      migration_id text PRIMARY KEY,
      checksum char(64) NOT NULL CHECK (checksum ~ '^[0-9a-f]{64}$'),
      status text NOT NULL CHECK (status IN ('running', 'failed', 'applied')),
      started_at timestamptz NOT NULL DEFAULT now(),
      finished_at timestamptz,
      failure_code varchar(40)
    )
  `);
}

function stateLabel(input: {
  ledger: KivMigrationLedgerRecord | null;
  checksum: string;
  presence: ReturnType<typeof getKivSchemaPresence>;
}): string {
  const action = decideKivFoundationMigration({
    ledger: input.ledger,
    expectedChecksum: input.checksum,
    schemaPresence: input.presence,
  });
  switch (action) {
    case "apply": return "not-applied";
    case "skip_already_applied": return "applied";
    case "refuse_untracked_schema": return "untracked-schema-needs-inspection";
    case "refuse_interrupted": return "running-needs-inspection";
    case "refuse_previous_failure": return "failed-needs-inspection";
    case "refuse_unknown_status": return "unknown-ledger-state-needs-inspection";
    case "refuse_checksum_mismatch": return "checksum-mismatch-needs-inspection";
    case "refuse_incomplete_schema": return "schema-incomplete-needs-inspection";
  }
}

async function main(): Promise<void> {
  const arg = process.argv[2];
  if (arg && arg !== "--status") {
    throw new Error("Usage: migrate-kiv.ts [--status]");
  }
  const mode = arg === "--status" ? "status" : "apply";
  const target = assertMigrationEnvironment(mode);
  const migrationSql = await readFile(MIGRATION_PATH, "utf8");
  const checksum = createHash("sha256").update(migrationSql).digest("hex");
  const client = new Client({
    connectionString: target.toString(),
    application_name: "karixo-kiv-migrator",
    connectionTimeoutMillis: 5_000,
    statement_timeout: 120_000,
    query_timeout: 125_000,
  });
  let lockHeld = false;

  try {
    await client.connect();
    await client.query("SET search_path TO public");
    await client.query("SELECT pg_advisory_lock(hashtext($1), hashtext($2))", [LOCK_NAMESPACE, KIV_FOUNDATION_MIGRATION_ID]);
    lockHeld = true;

    if (mode === "apply") await ensureLedger(client);

    const [ledger, schema] = await Promise.all([readLedger(client), inspectSchema(client)]);
    const presence = getKivSchemaPresence(schema.present.length, KIV_FOUNDATION_EXPECTED_OBJECTS.length);
    const action = decideKivFoundationMigration({ ledger, expectedChecksum: checksum, schemaPresence: presence });

    if (mode === "status") {
      console.log(JSON.stringify({
        migration: KIV_FOUNDATION_MIGRATION_ID,
        state: stateLabel({ ledger, checksum, presence }),
        ledgerStatus: ledger?.status ?? null,
        checksumMatches: ledger ? ledger.checksum === checksum : null,
        presentObjects: schema.present,
        missingObjects: schema.missing,
      }, null, 2));
      return;
    }

    if (action === "skip_already_applied") {
      console.log(`[kiv-migrate] ${KIV_FOUNDATION_MIGRATION_ID} already applied with matching checksum; no-op.`);
      return;
    }
    if (action !== "apply") {
      console.error(`[kiv-migrate] refused (${action}); inspect ${LEDGER_TABLE} and KIV schema before any manual recovery.`);
      process.exitCode = 2;
      return;
    }

    await client.query(
      `INSERT INTO ${LEDGER_TABLE} (migration_id, checksum, status)
       VALUES ($1, $2, 'running')`,
      [KIV_FOUNDATION_MIGRATION_ID, checksum],
    );

    try {
      // The migration has its own BEGIN/COMMIT. The committed `running` ledger
      // row survives a crash, and the advisory lock serializes concurrent runs.
      await client.query(migrationSql);
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      const failureCode = safeErrorCode(error);
      await client.query(
        `UPDATE ${LEDGER_TABLE}
         SET status = 'failed', finished_at = now(), failure_code = $2
         WHERE migration_id = $1 AND status = 'running'`,
        [KIV_FOUNDATION_MIGRATION_ID, failureCode],
      ).catch(() => undefined);
      console.error(`[kiv-migrate] migration failed (${failureCode}); state is recorded for manual inspection.`);
      process.exitCode = 1;
      return;
    }

    const verified = await inspectSchema(client);
    if (verified.missing.length > 0) {
      await client.query(
        `UPDATE ${LEDGER_TABLE}
         SET status = 'failed', finished_at = now(), failure_code = 'schema_incomplete'
         WHERE migration_id = $1 AND status = 'running'`,
        [KIV_FOUNDATION_MIGRATION_ID],
      );
      console.error(`[kiv-migrate] SQL committed but schema verification found ${verified.missing.length} missing objects; do not replay automatically.`);
      process.exitCode = 1;
      return;
    }

    await client.query(
      `UPDATE ${LEDGER_TABLE}
       SET status = 'applied', finished_at = now(), failure_code = NULL
       WHERE migration_id = $1 AND status = 'running' AND checksum = $2`,
      [KIV_FOUNDATION_MIGRATION_ID, checksum],
    );
    console.log(`[kiv-migrate] ${KIV_FOUNDATION_MIGRATION_ID} applied once; checksum and ${verified.present.length} expected schema objects verified.`);
  } finally {
    if (lockHeld) {
      await client.query("SELECT pg_advisory_unlock(hashtext($1), hashtext($2))", [LOCK_NAMESPACE, KIV_FOUNDATION_MIGRATION_ID]).catch(() => undefined);
    }
    await client.end().catch(() => undefined);
  }
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    if (error instanceof KivMigrationConfigurationError || error instanceof KivDatabaseConfigError) {
      console.error(`[kiv-migrate] stopped (${error.code}): ${error.message}`);
    } else {
      const code = safeErrorCode(error);
      console.error(`[kiv-migrate] stopped (${code}); no sensitive connection details were printed.`);
    }
    process.exitCode = 1;
  });
}
