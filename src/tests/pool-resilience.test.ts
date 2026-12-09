// ─── KARIXO POOL RESILIENCE TESTS ───────────────────────────────────────────
//
// The connection pool is a shared, bounded resource: `max: 10`. Any query that
// can run unbounded holds one of those ten slots for as long as it likes, and
// ten of them starve every other request in the process — a single slow query
// shape becomes a site-wide outage with no error anywhere to explain it.
//
// These tests do not merely assert that a timeout option is present in the
// config. They stand up real pools against the real database, saturate them,
// and measure the difference, so the protection is demonstrated rather than
// assumed:
//
//   1. Reproduce the failure: an unbounded pool starves under load.
//   2. Prove the fix: a statement_timeout pool recovers under the same load.
//   3. Prove the app's own pool carries the setting, server-side.
//   4. Prove the timeout is generous enough for legitimate queries.
//
// Run with: node --env-file=.env.local ./node_modules/.bin/tsx src/tests/pool-resilience.test.ts

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Pool } from "pg";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) {
    passed += 1;
    console.log(`✅ ${name}`);
  } else {
    failed += 1;
    console.log(`❌ ${name}`, detail ?? "");
  }
}

const CONNECTION_STRING = process.env.DATABASE_URL;
const POOL_MAX = 10;

/**
 * Saturates a pool with `POOL_MAX` deliberately slow queries, then measures how
 * long an ordinary query has to wait behind them. This is exactly the shape of
 * a production incident: the slow queries need not be malicious, only slow.
 */
async function measureStarvation(pool: Pool): Promise<{ waitMs: number; cancelled: boolean }> {
  const slow = Array.from({ length: POOL_MAX }, () =>
    pool.query("select pg_sleep(8)").then(
      () => ({ cancelled: false }),
      (err: Error) => ({ cancelled: /timeout|canceling statement/i.test(err.message) })
    )
  );

  // Let every slow query actually take its connection before we queue behind them.
  await new Promise((resolve) => setTimeout(resolve, 1000));

  const startedAt = Date.now();
  try {
    await pool.query("select 1");
  } catch {
    // A failure still tells us how long the caller was blocked.
  }
  const waitMs = Date.now() - startedAt;

  const results = await Promise.all(slow);
  return { waitMs, cancelled: results.some((r) => r.cancelled) };
}

async function main() {
  console.log("🛡️  KARIXO POOL RESILIENCE TESTS");
  console.log("==================================================");

  if (!CONNECTION_STRING) {
    console.error("❌ DATABASE_URL is required for the pool resilience suite.");
    process.exit(1);
  }

  // ── 1. The failure mode, reproduced ──────────────────────────────────────
  // Without a statement timeout the pool has no way to reclaim a connection,
  // so an ordinary query waits for a slow one to finish of its own accord.
  const unbounded = new Pool({ connectionString: CONNECTION_STRING, max: POOL_MAX });
  const before = await measureStarvation(unbounded);
  await unbounded.end();

  check(
    "an unbounded pool starves ordinary queries when saturated (the bug)",
    before.waitMs > 4000,
    `ordinary query waited ${before.waitMs} ms`
  );

  // ── 2. The fix, measured ─────────────────────────────────────────────────
  // Postgres cancels the offending statements server-side, the connections go
  // back to the pool, and the ordinary query gets served in a fraction of the
  // time. A short timeout is used here so the test stays fast; the app uses a
  // far more generous one, asserted separately below.
  const guarded = new Pool({
    connectionString: CONNECTION_STRING,
    max: POOL_MAX,
    statement_timeout: 3000,
  });
  const after = await measureStarvation(guarded);
  await guarded.end();

  check(
    "a statement_timeout pool recovers under the same load (the fix)",
    after.waitMs < before.waitMs,
    `${before.waitMs} ms → ${after.waitMs} ms`
  );
  check(
    "runaway queries are cancelled rather than left to run to completion",
    after.cancelled,
    after
  );

  // ── 3. The application pool really carries the setting ───────────────────
  // Asserted against the live session rather than by reading the source, so
  // this cannot pass while the option is misspelled, shadowed by a connection
  // string parameter, or dropped by a driver upgrade.
  const { pool: appPool } = await import("@/db");
  const shown = await appPool.query<{ statement_timeout: string }>("show statement_timeout");
  const configured = shown.rows[0]?.statement_timeout ?? "0";
  const timeoutMs = /ms$/.test(configured)
    ? Number.parseInt(configured, 10)
    : Number.parseInt(configured, 10) * 1000;

  check(
    "the application pool applies a statement timeout on its sessions",
    Number.isFinite(timeoutMs) && timeoutMs > 0,
    `show statement_timeout → ${configured}`
  );
  check(
    "the timeout is short enough to protect the pool (≤ 30s)",
    timeoutMs <= 30_000,
    `${timeoutMs} ms`
  );
  check(
    "the timeout is long enough not to break legitimate queries (≥ 5s)",
    timeoutMs >= 5_000,
    `${timeoutMs} ms`
  );

  // ── 4. Real queries are nowhere near the limit ───────────────────────────
  // The guard is only safe if ordinary traffic has enormous headroom under it.
  const realStart = Date.now();
  await appPool.query("select count(*) from users");
  await appPool.query("select count(*) from bookings");
  await appPool.query("select count(*) from requests");
  const realMs = Date.now() - realStart;

  check(
    "representative application queries finish far inside the timeout",
    realMs * 10 < timeoutMs,
    `three counts took ${realMs} ms against a ${timeoutMs} ms budget`
  );

  // ── 5. Migrations must not inherit the cap ───────────────────────────────
  // Index builds and backfills legitimately run for minutes. They use their own
  // pg.Client, and must keep doing so — inheriting a 15s cap would abort a
  // migration halfway through.
  const migrateSrc = readFileSync(join(process.cwd(), "scripts", "migrate.mjs"), "utf8");
  // The invariant is ordering, not byte distance: the cap is set only inside the
  // read-only precheck, and no managed statement may run before its ROLLBACK.
  // (A hosted `--remote` release adds a session lock and one log line between
  // those, which a fixed-distance regex would reject even though the guarantee
  // still holds — so assert the ordering directly.)
  const precheckBlock = /if \(planOnly\) \{([\s\S]*?)\n    \} else \{/.exec(migrateSrc)?.[1] ?? "";
  check(
    "migration uses an independent client; the statement timeout is local to the read-only precheck",
    /new pg\.Client\(/.test(migrateSrc) &&
      /BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY/.test(precheckBlock) &&
      /SET LOCAL statement_timeout/.test(precheckBlock) &&
      /ROLLBACK/.test(precheckBlock) &&
      /applyMigrations\(\)/.test(precheckBlock) === false &&
      (migrateSrc.match(/statement_timeout/g) ?? []).length === 1 &&
      migrateSrc.indexOf("await client.query(\"ROLLBACK\")") < migrateSrc.lastIndexOf("await applyMigrations()"),
    "scripts/migrate.mjs"
  );

  console.log("==================================================");
  const total = passed + failed;
  console.log(`📊 نتایج پایداری استخر اتصال: ${passed} موفق، ${failed} ناموفق از ${total} تست`);

  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("❌ Pool resilience suite crashed:", err);
  process.exit(1);
});
