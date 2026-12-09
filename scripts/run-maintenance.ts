import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { managedPgConfig } from "./managed-postgres.mjs";
import { matchesManagedEndpoint, parseManagedTargetId } from "./managed-target.mjs";

// Private, one-shot process for an external scheduler; not an HTTP endpoint.
async function main() {
  const [job, ...extra] = process.argv.slice(2);
  if (extra.length || (job !== "hourly" && job !== "daily" && job !== "heavy")) {
    console.error("Usage: npm run maintenance -- hourly|daily|heavy");
    process.exitCode = 2;
    return;
  }
  if (!process.env.DATABASE_URL?.trim()) {
    console.error("[maintenance] DATABASE_URL is required");
    process.exitCode = 2;
    return;
  }

  const targetId = parseManagedTargetId(process.env.KARIXO_MANAGED_TARGET_ID);
  if (!targetId) {
    console.error("[maintenance] KARIXO_MANAGED_TARGET_ID must identify an independently enrolled database");
    process.exitCode = 2;
    return;
  }
  let config;
  try {
    config = managedPgConfig(process.env.DATABASE_URL);
  } catch {
    console.error("[maintenance] invalid managed PostgreSQL configuration");
    process.exitCode = 2;
    return;
  }
  if (!matchesManagedEndpoint(config, process.env.KARIXO_MANAGED_TARGET_ENDPOINT)) {
    console.error("[maintenance] DATABASE_URL does not match the independently approved endpoint");
    process.exitCode = 2;
    return;
  }
  // Never reuse the legacy application pool or its permissive TLS defaults.
  const pool = new Pool({ ...config, max: 1, query_timeout: 20_000 });
  try {
    const { runManagedMaintenance } = await import("../src/services/maintenance/scheduler-run");
    const result = await runManagedMaintenance(job, {
      database: drizzle(pool), targetId, databaseName: config.database, role: config.user,
    });
    if (result.status !== "ran") {
      console.log(JSON.stringify({ job, ...result }));
      if (result.status !== "busy") process.exitCode = 1;
      return; // contention is an explicit skip, not a successful mutation
    }
    const { jobs, failed } = result.summary;
    // The audit table holds the detailed outcome. Never print raw DB errors.
    console.log(JSON.stringify({ job, status: "ran", failed, jobs: jobs.map(({ job, ok, processed }) => ({ job, ok, processed })) }));
    if (failed) process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

main().catch(() => {
  console.error("[maintenance] job runner failed");
  process.exitCode = 1;
});
