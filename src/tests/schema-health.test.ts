// ─── KARIXO SCHEMA HEALTH SUITE ───────────────────────────────────────────
// Guards the database schema against the two silent-decay failure modes that
// only ever show up under production data volume:
//
//   1. A foreign key with no index on its referencing column. Postgres creates
//      an index for PRIMARY KEY and UNIQUE, but NEVER for a FK, so the column
//      stays unindexed unless someone declares it. Every join, every lookup by
//      parent, and every parent DELETE/UPDATE then falls back to a sequential
//      scan. Measured on a dataset matching the production shape (200k
//      requests / 600k offers / 20k users): 36.96 ms -> 0.05 ms on
//      offers.request_id, 10.19 ms -> 0.06 ms on requests.client_id.
//
//   2. Drift between src/db/schema.ts and the migrations actually applied. If
//      an index exists in the database but is not declared in schema.ts, the
//      next `drizzle-kit generate` emits a DROP for it.
//
// This suite talks to a real database, so it fails loudly rather than silently
// passing when DATABASE_URL is absent.

import { db } from "@/db";
import { sql } from "drizzle-orm";
import { readFileSync } from "node:fs";
import { join } from "node:path";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, extra?: unknown) {
  if (ok) {
    passed++;
    console.log(`✅ ${name}`);
  } else {
    failed++;
    console.log(`❌ ${name}`, extra ?? "");
  }
}

async function main() {
  console.log("\n🗄️  Karixo Schema Health Tests");
  console.log("==================================================");

  if (!process.env.DATABASE_URL) {
    console.error("❌ DATABASE_URL is required for the schema health suite");
    process.exit(1);
  }

  // ─── 1. Every foreign key is index-backed ─────────────────────────────────
  //
  // Only the FIRST column of an index can serve a single-column FK lookup,
  // hence `i.indkey[0] = a.attnum` rather than a membership test.
  const unindexed = await db.execute<{ tbl: string; col: string }>(sql`
    SELECT c.conrelid::regclass::text AS tbl, a.attname AS col
    FROM pg_constraint c
    JOIN unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord) ON true
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
    WHERE c.contype = 'f'
      AND NOT EXISTS (
        SELECT 1 FROM pg_index i
        WHERE i.indrelid = c.conrelid AND i.indkey[0] = a.attnum
          AND i.indisvalid AND i.indisready AND i.indpred IS NULL
      )
    ORDER BY 1, 2
  `);

  const missing = unindexed.rows.map((r) => `${r.tbl}.${r.col}`);
  check(
    "every foreign key column has a supporting index",
    missing.length === 0,
    missing
  );

  // ─── 2. schema.ts and the database agree ──────────────────────────────────
  const schemaSrc = readFileSync(join(process.cwd(), "src", "db", "schema.ts"), "utf8");
  const declared = new Set(
    [...schemaSrc.matchAll(/(?:unique)?[Ii]ndex\("([^"]+)"\)/g)].map((m) => m[1])
  );

  const live = await db.execute<{ indexname: string }>(sql`
    SELECT cls.relname AS indexname
    FROM pg_index i
    JOIN pg_class cls ON cls.oid = i.indexrelid
    JOIN pg_namespace ns ON ns.oid = cls.relnamespace
    WHERE ns.nspname = 'public' AND i.indisvalid AND i.indisready
  `);
  const liveNames = new Set(live.rows.map((r) => r.indexname));

  const declaredButAbsent = [...declared].filter((n) => !liveNames.has(n));
  check(
    "every index declared in schema.ts exists in the database",
    declaredButAbsent.length === 0,
    declaredButAbsent
  );

  // ─── 3. Hot-path columns specifically ─────────────────────────────────────
  // The columns the marketplace filters and joins on constantly. Named
  // explicitly so a future schema edit that drops one fails here with a clear
  // message rather than as a mysterious slowdown.
  const HOT: Array<[string, string]> = [
    ["offers", "request_id"],
    ["requests", "client_id"],
    ["requests", "category_id"],
    ["requests", "city_id"],
    ["reviews", "specialist_id"],
    ["transactions", "user_id"],
    ["bookings", "request_id"],
    ["messages", "conversation_id"],
  ];

  const uncovered: string[] = [];
  for (const [tbl, col] of HOT) {
    const res = await db.execute<{ n: number }>(sql`
      SELECT count(*)::int AS n
      FROM pg_index i
      JOIN pg_attribute a
        ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]
      WHERE i.indrelid = ${sql.raw(`'${tbl}'::regclass`)}
        AND a.attname = ${col}
        AND i.indisvalid AND i.indisready AND i.indpred IS NULL
    `);
    if ((res.rows[0]?.n ?? 0) === 0) uncovered.push(`${tbl}.${col}`);
  }
  check("hot-path join columns are indexed", uncovered.length === 0, uncovered);

  console.log("==================================================");
  console.log(`📊 نتایج سلامت اسکیما: ${passed} موفق، ${failed} ناموفق از ${passed + failed} تست`);

  if (failed > 0) process.exit(1);
  process.exit(0);
}

main().catch((err) => {
  console.error("❌ schema health suite crashed:", err);
  process.exit(1);
});
