// ─── KARIXO DURABLE RATE-LIMIT SUITE (PHASE 8) ─────────────────────────────
// Verifies the `consumeRateLimit` durable Postgres backend is actually in the
// auth request path (not the in-memory fallback that resets on restart):
//   * the rate_limit_buckets table is present,
//   * a consumed hit persists server-side and a second hit is denied,
//   * no auth route still calls the in-memory `checkRateLimit` directly,
//   * the configured auth limits remain present in RATE_LIMITS.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { consumeRateLimit, RATE_LIMITS } from "@/core/security/rateLimiter";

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

function findAllFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...findAllFiles(full));
    else if (full.endsWith(".ts")) out.push(full);
  }
  return out;
}

async function main() {
  console.log("\n🧮 Karixo Durable Rate-Limiting (Phase 8)");
  console.log("==================================================");

  if (!process.env.DATABASE_URL) {
    console.error("❌ DATABASE_URL is required for the durable rate-limit suite");
    process.exit(1);
  }
  if (process.env.RATE_LIMIT_BACKEND !== "postgres") {
    console.error("❌ RATE_LIMIT_BACKEND must be postgres for this suite");
    process.exit(1);
  }

  const key = `durable_limit_test_${Date.now().toString(36)}`;
  try {
    const tbl = await db.execute(`SELECT 1 AS x FROM information_schema.tables
      WHERE table_schema='public' AND table_name='rate_limit_buckets'`);
    check("rate_limit_buckets table exists", tbl.rows.length === 1);

    const first = await consumeRateLimit(key, 1, 60_000);
    check("first hit is allowed", first.allowed === true, first);
    const second = await consumeRateLimit(key, 1, 60_000);
    check("second hit is denied by the durable backend", second.allowed === false, second);
    check("denied result includes retry seconds", second.retryAfterSeconds > 0, second.retryAfterSeconds);

    // ── Auth endpoints use the durable backend ──────────────────────────────
    const authDir = join(process.cwd(), "src/app/api/auth");
    const authFiles = findAllFiles(authDir).filter((f) => f.endsWith("route.ts"));
    const memoryCalls = authFiles.filter((f) => readFileSync(f, "utf8").includes("checkRateLimit"));
    check("no auth route still calls the in-memory checkRateLimit", memoryCalls.length === 0, memoryCalls);

    const needsDurable = authFiles.filter((f) => readFileSync(f, "utf8").includes("consumeRateLimit"));
    check("at least one auth route uses consumeRateLimit", needsDurable.length > 0, needsDurable.length);

    // ── Required auth limit budgets remain declared ─────────────────────────
    const names = Object.keys(RATE_LIMITS);
    for (const expected of ["otpRequest", "otpVerify", "recoveryVerify", "totpVerify", "webauthnVerify", "superAdminBootstrap"]) {
      check(`RATE_LIMITS has ${expected}`, names.includes(expected));
    }
    check("otp request limit is low (≤3 per window)", RATE_LIMITS.otpRequest.max <= 3);
    check("webauthn verify limit is low (≤8 per window)", RATE_LIMITS.webauthnVerify.max <= 8);

    console.log(`\nDurable rate-limit suite: ${passed} passed, ${failed} failed`);
  } catch (err) {
    console.error("❌ Durable rate-limit suite crashed:", err);
    failed++;
  } finally {
    await db.execute(sql`DELETE FROM rate_limit_buckets WHERE bucket_key = ${key}`).catch(() => {});
    process.exit(failed > 0 ? 1 : 0);
  }
}

main();
