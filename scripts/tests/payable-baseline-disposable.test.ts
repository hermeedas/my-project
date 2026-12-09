import { activeMigrationCount } from "./active-migration-count.mjs";
import assert from "node:assert/strict";
import { realpathSync, statSync } from "node:fs";
import test from "node:test";

const socket = process.env.KARIXO_DISPOSABLE_TEST_SOCKET;
const database = "karixo_payable_baseline_suite";

test("payable baseline only classifies scoped ledger/cache differences; it cannot authorize opening entries", { skip: !socket, timeout: 20_000 }, async (t) => {
  assert.ok(socket && /^\/tmp\/karixo-pg\.[A-Za-z0-9]+\/sock$/.test(socket));
  assert.equal(realpathSync(socket), socket);
  assert.equal(statSync(socket).uid, process.getuid?.());
  assert.equal(statSync(socket).mode & 0o077, 0);
  assert.ok(statSync(`${socket}/.s.PGSQL.5432`).isSocket());
  assert.equal(process.env.DATABASE_URL, undefined);
  assert.equal(process.env.NODE_ENV, "test");
  process.env.DATABASE_URL = `postgresql://karixo_test@localhost/${database}?host=${encodeURIComponent(socket)}`;
  process.env.DATABASE_SSL = "false";
  const { pool } = await import("../../src/db");
  const { reviewPayableBaseline } = await import("../../src/services/finance/payable-baseline-review");
  const { runReconciliation } = await import("../../src/services/finance/reconciliation-service");
  t.mock.method(globalThis, "fetch", async () => { throw new Error("unexpected network access"); });
  try {
    const { rows: [identity] } = await pool.query(`SELECT current_database() AS db, current_user AS role,
      inet_server_addr() IS NULL AS unix, (SELECT count(*)::int FROM users) AS users,
      (SELECT count(*)::int FROM public._karixo_migrations) AS tags`);
    assert.deepEqual(identity, { db: database, role: "karixo_test", unix: true, users: 0, tags: activeMigrationCount });
    const ids = ["match_private", "cache_private", "negative_private", "legacy_currency_private", "bad_amount_private", "missing_cache_private", "out_of_scope"];
    for (const [i, id] of ids.entries()) {
      await pool.query(`INSERT INTO users (id, phone, role) VALUES ($1,$2,'specialist')`, [id, `0000000000${i}`]);
      await pool.query(`INSERT INTO specialist_profiles (id,user_id) VALUES ($1,$2)`, [`profile-${i}`, id]);
    }
    for (const [i, available, locked, currency] of [[0, "98765", "0", "TOMAN"], [1, "0", "29", "TOMAN"], [2, "0", "0", "TOMAN"],
      [3, "700", "0", "IRR"], [4, "-50", "NaN", "TOMAN"], [6, "100", "1", "TOMAN"]] as const) {
      await pool.query(`INSERT INTO wallets (id,user_id,available_balance,locked_balance,currency) VALUES ($1,$2,$3,$4,$5)`, [`wallet-${i}`, ids[i], available, locked, currency]);
    }
    async function line(i: number, direction: "credit" | "debit", amountMinor: number, options: { amount?: string; status?: string; currency?: string; account?: string } = {}) {
      await pool.query(`INSERT INTO ledger_entries (transaction_id,actor_id,entry_type,direction,amount_minor,amount,status,currency,account)
        VALUES ($1,$2,'fixture',$3,$4,$5,$6,$7,$8)`, [crypto.randomUUID(), ids[i], direction, amountMinor, options.amount ?? String(amountMinor),
        options.status ?? "posted", options.currency ?? "TOMAN", options.account ?? "specialist_payable_settled"]);
    }
    await line(0, "credit", 98_765);
    await line(0, "credit", 1000, { status: "draft" });
    await line(0, "credit", 1000, { account: "platform_revenue" });
    await line(2, "debit", 80);
    await line(3, "credit", 700, { currency: "IRR" });
    await line(3, "credit", 90);
    await line(4, "credit", 50, { amount: "50.01" });
    await line(5, "credit", 20);
    await line(5, "debit", 20);
    const snapshot = () => pool.query(`SELECT (SELECT jsonb_agg(to_jsonb(w) ORDER BY id) FROM wallets w) AS w,
      (SELECT jsonb_agg(to_jsonb(l) ORDER BY id) FROM ledger_entries l) AS l`);
    const before = (await snapshot()).rows;
    for (const invalid of [[], [ids[0], ids[0]], [" space "], ["nul\u0000"], Array.from({ length: 251 }, (_, i) => `s${i}`)]) {
      await assert.rejects(reviewPayableBaseline(invalid), /PAYABLE_BASELINE_SCOPE_INVALID/);
    }
    const result = await reviewPayableBaseline(["missing_private", ...ids.slice(0, 6)]);
    assert.equal(result.openingBalanceAuthorized, false);
    assert.deepEqual(result.rows, [
      { slot: 0, findings: ["not_specialist", "ledger_missing", "cache_missing"] },
      { slot: 1, findings: [] },
      { slot: 2, findings: ["ledger_missing", "pending_mismatch"] },
      { slot: 3, findings: ["raw_negative", "settled_mismatch"] },
      { slot: 4, findings: ["ledger_currency", "cache_currency"] },
      { slot: 5, findings: ["ledger_amount_invalid", "cache_amount_invalid"] },
      { slot: 6, findings: ["cache_missing"] },
    ]);
    const reconciliation = await runReconciliation();
    assert.equal(reconciliation.totalChecks, 9);
    const cacheFindings = reconciliation.discrepancies.filter((item) => item.type === "wallet_cache_mismatch");
    const findingIds = new Set(cacheFindings.map((item) => item.entityId));
    for (const id of ["cache_private", "negative_private", "legacy_currency_private", "bad_amount_private", "missing_cache_private", "out_of_scope"]) {
      assert.ok(findingIds.has(id), `read-only reconciliation detects cache/ledger drift for ${id}`);
    }
    assert.equal(findingIds.has("match_private"), false, "matching balance cache is not reported as a discrepancy");
    const serialized = JSON.stringify(result);
    assert.doesNotMatch(serialized, /private|98765|out_of_scope/);
    assert.deepEqual((await snapshot()).rows, before, "baseline and reconciliation are read-only; neither repairs or rewrites history");
  } finally {
    await pool.end();
  }
});
