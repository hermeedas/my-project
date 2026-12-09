import { activeMigrationCount } from "./active-migration-count.mjs";
import assert from "node:assert/strict";
import { readFileSync, realpathSync, statSync } from "node:fs";
import test from "node:test";
import { eq, sql } from "drizzle-orm";

const socket = process.env.KARIXO_DISPOSABLE_TEST_SOCKET;
const database = "karixo_capture_shadow_suite";

test("balanced shadow capture with transactional rollback, deduplication and DB immutability", { skip: !socket }, async () => {
  assert.ok(socket && /^\/tmp\/karixo-pg\.[A-Za-z0-9]+\/sock$/.test(socket));
  assert.equal(realpathSync(socket), socket);
  assert.equal(statSync(socket).uid, process.getuid?.());
  assert.equal(statSync(socket).mode & 0o077, 0);
  assert.ok(statSync(`${socket}/.s.PGSQL.5432`).isSocket());
  assert.equal(process.env.DATABASE_URL, undefined, "Do not inherit a DSN");
  assert.equal(process.env.NODE_ENV, "test");
  process.env.DATABASE_URL = `postgresql://karixo_test@localhost/${database}?host=${encodeURIComponent(socket)}`;
  process.env.DATABASE_SSL = "false";
  delete process.env.KARIXO_TEST_CAPTURE_JOURNAL;

  const { db, pool } = await import("../../src/db/index");
  const schema = await import("../../src/db/schema");
  const { confirmPaymentForRequest } = await import("../../src/app/api/_lib/payments");
  const { postShadowCapture } = await import("../../src/services/finance/capture-shadow-journal");
  const { paymentGatewayService } = await import("../../src/services/payment/payment-service");
  const { MockPaymentProvider } = await import("../../src/services/payment/payment-provider");
  const { compareCaptureEvidence } = await import("../../src/core/finance/capture-reconciliation");

  try {
    const { rows: [identity] } = await pool.query(`SELECT current_database() AS db, current_user AS role,
      inet_server_addr() IS NULL AS unix, (SELECT count(*)::int FROM public.users) AS users,
      (SELECT count(*)::int FROM public._karixo_migrations) AS tags,
      to_regnamespace('karixo_finance_shadow') IS NULL AS clean`);
    assert.deepEqual(identity, { db: database, role: "karixo_test", unix: true, users: 0, tags: activeMigrationCount, clean: true });
    const [user] = await db.insert(schema.users).values([
      { id: "c", phone: "00000000001", role: "client" },
      { id: "s", phone: "00000000002", role: "specialist" },
    ]).returning();
    await db.insert(schema.clientProfiles).values({ id: "cp", userId: "c" });
    await db.insert(schema.specialistProfiles).values({ id: "sp", userId: "s" });
    await db.insert(schema.categories).values({ id: "cat", name: "Synthetic", slug: "synthetic" });
    async function seedPayment(id: string, overrides: { platformFeeAmount?: string } = {}) {
      await db.insert(schema.requests).values({ id: `req-${id}`, clientId: "cp", userId: "c", selectedSpecialistId: "sp", categoryId: "cat", title: "Synthetic", description: "Synthetic", status: "waiting_payment" });
      await db.insert(schema.payments).values({ id, requestId: `req-${id}`, userId: "c", amount: "10000", amountMinor: 10000, customerFeeAmount: "500", specialistFeeAmount: "1000", platformFeeAmount: "1500", settlementAmount: "9000", commissionAmount: "1000", provider: "mock", gatewayRef: `mock-${id}`, ...overrides });
    }
    let verifications = 0;
    const stub = new MockPaymentProvider();
    stub.verifyPayment = async (input) => {
      verifications++;
      assert.equal(input.amount, 10_500);
      return { success: true, message: "synthetic", paidAmount: 10_500 };
    };
    paymentGatewayService.setProviderForTesting(stub);
    const confirm = (id: string) => confirmPaymentForRequest({ user, caller: { id: user.id, role: user.role } }, id, `mock-${id}`, { provider: "mock" });
    const paymentState = async (id: string) => (await db.select().from(schema.payments).where(eq(schema.payments.id, id)))[0].status;
    const count = async (table: "captures" | "capture_postings") => {
      const { rows: [r] } = await pool.query(`SELECT count(*)::int AS count FROM karixo_finance_shadow.${table}`);
      return r.count;
    };

    await seedPayment("legacy");
    assert.equal((await confirm("legacy")).ok, true, "default path works without candidate schema");
    const candidate = readFileSync(new URL("../../drizzle/pending/0044_finance_capture_shadow.sql", import.meta.url), "utf8");
    await pool.query(candidate);
    // Test owner and writer privileges separately. The sample grant deliberately
    // excludes DDL, mutation and TRUNCATE; no grant is in the candidate itself.
    const roleClient = await pool.connect();
    try {
      await roleClient.query(`BEGIN;
        CREATE ROLE karixo_capture_shadow_writer_fixture NOLOGIN;
        GRANT USAGE ON SCHEMA karixo_finance_shadow TO karixo_capture_shadow_writer_fixture;
        GRANT INSERT, SELECT ON karixo_finance_shadow.captures TO karixo_capture_shadow_writer_fixture;
        SET LOCAL ROLE karixo_capture_shadow_writer_fixture;
        SAVEPOINT permission_probe;`);
      assert.equal((await roleClient.query(`SELECT count(*)::int AS n FROM karixo_finance_shadow.captures`)).rows[0].n, 0);
      for (const query of ["UPDATE karixo_finance_shadow.captures SET platform_fee_minor = 0", "DELETE FROM karixo_finance_shadow.captures", "TRUNCATE karixo_finance_shadow.captures"]) {
        await assert.rejects(roleClient.query(query), { code: "42501" });
        await roleClient.query("ROLLBACK TO permission_probe");
      }
      // This row violates the allocation equation even before FK resolution.
      await assert.rejects(roleClient.query(`INSERT INTO karixo_finance_shadow.captures
        (payment_id, transaction_id, provider, provider_ref, customer_user_id, specialist_user_id,
         currency, gross_minor, specialist_payable_minor, platform_fee_minor, captured_at)
        VALUES ('fabricated', gen_random_uuid(), 'mock', 'fabricated-ref', 'c', 's', 'TOMAN', 2, 1, 0, now())`), { code: "23514" });
    } finally {
      await roleClient.query("ROLLBACK");
      roleClient.release();
    }
    assert.equal(await count("captures"), 0, "no backfill of legacy money");
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM public._karixo_migrations")).rows[0].n, activeMigrationCount);
    process.env.KARIXO_TEST_CAPTURE_JOURNAL = "true";

    await seedPayment("bad", { platformFeeAmount: "1499" });
    assert.equal((await confirm("bad")).ok, false);
    assert.equal(await paymentState("bad"), "created");
    assert.equal(await count("captures"), 0);
    assert.equal((await db.select().from(schema.transactions).where(eq(schema.transactions.paymentId, "bad"))).length, 0);

    await seedPayment("late-failure");
    await pool.query(`CREATE FUNCTION public.reject_test_escrow() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'synthetic late rollback'; END; $$;
      CREATE TRIGGER reject_test_escrow BEFORE INSERT ON public.escrows
        FOR EACH ROW WHEN (NEW.request_id = 'req-late-failure') EXECUTE FUNCTION public.reject_test_escrow();`);
    assert.equal((await confirm("late-failure")).ok, false);
    assert.equal(await paymentState("late-failure"), "created");
    assert.equal(await count("captures"), 0, "failure after shadow insert rolls back both sets of records");
    assert.equal((await db.select().from(schema.transactions).where(eq(schema.transactions.paymentId, "late-failure"))).length, 0);
    assert.equal((await db.select().from(schema.ledgerEntries).where(eq(schema.ledgerEntries.paymentId, "late-failure"))).length, 0);
    assert.equal(Number((await db.select().from(schema.wallets))[0].lockedBalance), 9000);
    await pool.query(`DROP TRIGGER reject_test_escrow ON public.escrows; DROP FUNCTION public.reject_test_escrow();`);

    const before = verifications;
    const results = await Promise.all([confirm("late-failure"), confirm("late-failure")]);
    assert.ok(results.every((result) => result.ok));
    assert.equal(results.filter((result) => result.ok && result.idempotent).length, 1);
    assert.equal(verifications - before, 1);
    assert.equal(await paymentState("late-failure"), "paid");
    assert.equal(await count("captures"), 1);
    assert.equal(await count("capture_postings"), 3);
    const { rows: lines } = await pool.query(`SELECT account, direction, amount_minor::text AS amount, subject_user_id
      FROM karixo_finance_shadow.capture_postings ORDER BY account`);
    assert.deepEqual(lines, [
      { account: "gateway_clearing", direction: "debit", amount: "10500", subject_user_id: "c" },
      { account: "platform_fee_deferred", direction: "credit", amount: "1500", subject_user_id: null },
      { account: "specialist_payable_pending", direction: "credit", amount: "9000", subject_user_id: "s" },
    ]);
    const [wallet] = await db.select().from(schema.wallets);
    assert.equal(Number(wallet.lockedBalance), 18_000, "two captures update legacy payable once each, never twice from shadow");

    const [legacy] = await db.select().from(schema.transactions).where(eq(schema.transactions.paymentId, "legacy"));
    const allocation = { gross: 10500n, specialistPayable: 9000n, platformFee: 1500n };
    const replay = { paymentId: "legacy", transactionId: legacy.id, specialistUserId: "s", allocation };
    const posted = await Promise.all([db.transaction((tx) => postShadowCapture(tx, replay)), db.transaction((tx) => postShadowCapture(tx, replay))]);
    assert.deepEqual(posted.sort(), ["existing", "inserted"]);
    await assert.rejects(db.transaction((tx) => postShadowCapture(tx, { ...replay, allocation: { ...allocation, gross: 10501n } })), /SHADOW_CAPTURE_CONFLICT/);
    await assert.rejects(db.transaction((tx) => postShadowCapture(tx, { ...replay, specialistUserId: "c" })), /SHADOW_CAPTURE_CONFLICT/);

    for (const query of ["UPDATE karixo_finance_shadow.captures SET platform_fee_minor = 0", "DELETE FROM karixo_finance_shadow.captures", "TRUNCATE karixo_finance_shadow.captures"]) {
      await assert.rejects(pool.query(query), { code: "55000" });
    }
    const { rows } = await pool.query(`SELECT provider_ref, gross_minor::text, extract(epoch FROM captured_at) * 1000 AS timestamp
      FROM karixo_finance_shadow.captures WHERE payment_id = 'late-failure'`);
    const time = Math.trunc(Number(rows[0].timestamp));
    const statementScope = { provider: "mock", accountScope: "test-only", currency: "TOMAN", fromMs: time - 1000, untilMs: time + 1000 } as const;
    const evidence = compareCaptureEvidence({ ...statementScope, rows: rows.map((r) => ({ providerRef: r.provider_ref, grossMinor: BigInt(r.gross_minor), occurredAtMs: time })) },
      { ...statementScope, rows: [{ providerRef: "mock-late-failure", grossMinor: 10500n, occurredAtMs: time }] });
    assert.deepEqual(evidence, { matched: 1, discrepancies: [] });
    const missing = await db.execute(sql`SELECT payment_id FROM karixo_finance_shadow.capture_postings GROUP BY payment_id
      HAVING sum(CASE WHEN direction = 'debit' THEN amount_minor ELSE -amount_minor END) <> 0`);
    assert.equal(missing.rows.length, 0);
  } finally {
    delete process.env.KARIXO_TEST_CAPTURE_JOURNAL;
    paymentGatewayService.setProviderForTesting(null);
    await pool.end();
  }
});
