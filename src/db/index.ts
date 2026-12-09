import { safeServiceErrorCode } from "@/core/observability/error-code";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { runtimePgConfig, databasePoolMax } from "../../scripts/managed-postgres.mjs";
import { installRlsPoolHooks } from "./rls-identity";

const rawDatabaseUrl = process.env.DATABASE_URL;

if (!rawDatabaseUrl) {
  throw new Error(
    "DATABASE_URL is required — set it to your PostgreSQL connection string " +
      "(e.g. a Supabase pooler URI) in the hosting environment."
  );
}

const connection = runtimePgConfig(rawDatabaseUrl);

const globalForDb = globalThis as typeof globalThis & {
  __arenaNextJsPostgresqlPool?: Pool;
};

export const pool =
  globalForDb.__arenaNextJsPostgresqlPool ??
  new Pool({
    ...connection,
    // Keep the pool from exhausting on serverless cold starts; Supabase's
    // pooler (port 6543, transaction mode) also works best with bounded pools.
    max: databasePoolMax(process.env.DATABASE_POOL_MAX),
    idleTimeoutMillis: 30_000,
    // Standalone suites should exit after work completes, not wait on idle DB sockets.
    allowExitOnIdle: process.env.NODE_ENV === "test",
    connectionTimeoutMillis: 10_000,
    // A query with no timeout holds its connection until the client gives up.
    // With max: 10 that is all it takes to starve the whole application:
    // measured against a real pool, ten concurrent slow queries made every
    // other request wait 7 seconds. Postgres cancels the statement server-side
    // at statement_timeout, and query_timeout is the client-side backstop for
    // the case where the connection itself has gone away. 15s is far above any
    // legitimate query here (the slowest real endpoint is a few milliseconds)
    // and far below the point where a stuck query can take the site down.
    statement_timeout: 15_000,
    query_timeout: 20_000,
  });

// Install before the pool creates connections. The adapter is inert until the
// transaction-bound RLS rollout is explicitly enabled in the environment.
installRlsPoolHooks(pool);

if (process.env.NODE_ENV !== "production") {
  globalForDb.__arenaNextJsPostgresqlPool = pool;
}

// Idle clients may emit errors after a disconnect. Keep the process alive and
// log only a bounded driver code, never an error message or connection details.
pool.on("error", (err) => {
  console.error("[db] PostgreSQL pool error", { code: safeServiceErrorCode(err) });
});

export const db = drizzle(pool);
