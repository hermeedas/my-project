// ─── KARIXO INPUT HARDENING SUITE ─────────────────────────────────────────
// Query-string values are attacker-controlled. This suite covers the specific
// way they were reaching Postgres unvalidated.
//
// The clamp used across the paginated endpoints was:
//
//   Math.min(50, Math.max(1, Number(searchParams.get("limit") || 12)))
//
// which looks defensive but is not. `Number("abc")` is NaN, Math.min and
// Math.max propagate NaN instead of clamping it, and the `|| 12` default only
// covers a missing parameter -- "abc" is a truthy string. The result is NaN,
// and `LIMIT NaN` is a hard Postgres error:
//
//   invalid input syntax for type bigint: "NaN"
//
// So `?limit=abc` was an unauthenticated 500 on any paginated endpoint. It did
// not show up in manual testing because the dev database is nearly empty and
// several of these endpoints short-circuit to mock data before querying.
//
// The suite verifies the parsers, verifies Postgres really does reject the bad
// value (so the bug is proven rather than assumed), and greps the route files
// so the unsafe idiom cannot quietly come back.

import { db } from "@/db";
import { sql } from "drizzle-orm";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  parseBoundedInt,
  parseLimit,
  parsePage,
  parseOffset,
  MAX_PAGE,
  MAX_PAGE_SIZE,
} from "@/app/api/_lib/pagination";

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

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (entry.endsWith(".ts")) out.push(full);
  }
  return out;
}

async function main() {
  console.log("\n🛡️  Karixo Input Hardening Tests");
  console.log("==================================================");

  if (!process.env.DATABASE_URL) {
    console.error("❌ DATABASE_URL is not set — this suite requires a real database.");
    process.exit(1);
  }

  // ── 1. Prove the old idiom was genuinely broken ──────────────────────────
  const legacyClamp = (v: string | null) => Math.min(50, Math.max(1, Number(v || 12)));
  check(
    "the previous clamp really did produce NaN for a non-numeric limit",
    Number.isNaN(legacyClamp("abc"))
  );

  let postgresRejectsNaN = false;
  try {
    await db.execute(sql`select 1 limit ${Number.NaN}`);
  } catch {
    postgresRejectsNaN = true;
  }
  check("Postgres rejects LIMIT NaN (so that NaN was a real 500)", postgresRejectsNaN);

  // ── 2. The parsers never emit anything a database cannot take ────────────
  const hostile: (string | null | undefined)[] = [
    "abc",
    "NaN",
    "Infinity",
    "-Infinity",
    "1e999",
    "999999999999999999999",
    "-5",
    "0",
    "3.7",
    "",
    "   ",
    "0x10",
    "12abc",
    "null",
    "undefined",
    "[]",
    "1,2",
    null,
    undefined,
  ];

  const badLimit = hostile.filter((v) => {
    const n = parseLimit(v, 12);
    return !Number.isInteger(n) || n < 1 || n > MAX_PAGE_SIZE;
  });
  check("parseLimit always returns an integer within [1, MAX_PAGE_SIZE]", badLimit.length === 0, badLimit);

  const badPage = hostile.filter((v) => {
    const n = parsePage(v);
    return !Number.isInteger(n) || n < 1 || n > MAX_PAGE;
  });
  check("parsePage always returns an integer within [1, MAX_PAGE]", badPage.length === 0, badPage);

  const badOffset = hostile.filter((v) => {
    const n = parseOffset(v);
    return !Number.isInteger(n) || n < 0;
  });
  check("parseOffset always returns a non-negative integer", badOffset.length === 0, badOffset);

  check(
    "explicit bounds are honoured",
    parseBoundedInt("500", { fallback: 10, min: 1, max: 100 }) === 100 &&
      parseBoundedInt("-500", { fallback: 10, min: 1, max: 100 }) === 1 &&
      parseBoundedInt("garbage", { fallback: 10, min: 1, max: 100 }) === 10 &&
      parseLimit("25", 12) === 25
  );

  // ── 3. The worst-case offset stays inside bigint ─────────────────────────
  const worstOffset = (MAX_PAGE - 1) * MAX_PAGE_SIZE;
  check(
    "deepest reachable offset is a valid bigint Postgres accepts",
    worstOffset < 9_223_372_036_854_775_807
  );
  let offsetAccepted = true;
  try {
    await db.execute(sql`select 1 offset ${worstOffset}`);
  } catch {
    offsetAccepted = false;
  }
  check("Postgres accepts the deepest reachable offset", offsetAccepted);

  // ── 4. Every parsed limit really does reach the database intact ──────────
  let limitRoundTrips = true;
  for (const raw of ["abc", "999999", "-5", "3.7", null]) {
    try {
      await db.execute(sql`select 1 limit ${parseLimit(raw, 12)}`);
    } catch {
      limitRoundTrips = false;
    }
  }
  check("every parsed limit is a value Postgres will execute", limitRoundTrips);

  // ── 5. The unsafe idiom must not come back ───────────────────────────────
  const routeFiles = walk(join(process.cwd(), "src", "app", "api")).filter(
    // The helper module documents the broken idiom in its own comments.
    (f) => !f.endsWith(join("_lib", "pagination.ts"))
  );
  const unsafe: string[] = [];
  for (const file of routeFiles) {
    const src = readFileSync(file, "utf8");
    // Math.min/Math.max wrapped directly around a bare Number(...) of a query
    // parameter — the NaN-propagating shape. A finite-guarded helper such as
    // parseNumber() is fine, which is why this matches Number( specifically.
    const pattern = /Math\.(?:min|max)\([^)]*\bNumber\(\s*(?:url\.)?searchParams\.get\(/;
    if (pattern.test(src)) unsafe.push(file.replace(`${process.cwd()}/`, ""));
  }
  check("no endpoint clamps a query parameter with the NaN-propagating idiom", unsafe.length === 0, unsafe);

  console.log("==================================================");
  const total = passed + failed;
  console.log(`📊 نتایج ایمن‌سازی ورودی: ${passed} موفق، ${failed} ناموفق از ${total} تست`);

  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("❌ Input hardening suite crashed:", err);
  process.exit(1);
});
