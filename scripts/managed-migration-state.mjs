import { createHash } from "node:crypto";

export const migrationChecksum = (sqlText) => createHash("sha256").update(sqlText, "utf8").digest("hex");

// Separate metadata keeps the legacy ledger format intact. An unfinished row
// is deliberate evidence: never auto-clear it or infer schema from a sentinel.
export async function ensureManagedMigrationState(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS public._karixo_managed_migration_state (
      tag text PRIMARY KEY,
      sha256 text NOT NULL,
      started_at timestamptz NOT NULL DEFAULT now(),
      completed_at timestamptz
    )
  `);
}

export function inspectMigrationState(rows, appliedTags, sources) {
  for (const row of rows) {
    if (row.completed_at == null) return "unfinished";
    const source = sources.get(row.tag);
    if (!appliedTags.has(row.tag) || !source || row.sha256 !== source.sha256) return "mismatch";
  }
  return "valid";
}

export async function beginManagedMigration(client, tag, sha256) {
  // Autocommit before the first DDL: migrations can require multiple commits
  // (e.g. enum additions) and the marker must survive connection/process loss.
  await client.query(`INSERT INTO public._karixo_managed_migration_state(tag, sha256) VALUES ($1, $2)`, [tag, sha256]);
}

export async function finishManagedMigration(client, tag, sha256) {
  await client.query("BEGIN");
  try {
    await client.query(`INSERT INTO public._karixo_migrations(tag) VALUES ($1)`, [tag]);
    const result = await client.query(`
      UPDATE public._karixo_managed_migration_state SET completed_at = now()
      WHERE tag = $1 AND sha256 = $2 AND completed_at IS NULL
    `, [tag, sha256]);
    if (result.rowCount !== 1) throw new Error("Managed migration marker mismatch");
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  }
}
