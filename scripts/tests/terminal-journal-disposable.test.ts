import { activeMigrationCount } from "./active-migration-count.mjs";
import assert from "node:assert/strict";
import { readFileSync, realpathSync, statSync } from "node:fs";
import test from "node:test";
import { eq, sql } from "drizzle-orm";
import { NextRequest } from "next/server";

const socket = process.env.KARIXO_DISPOSABLE_TEST_SOCKET;
const database = "karixo_terminal_shadow_suite";

test("mock refund and internal release share a single append-only outcome", { skip: !socket, timeout: 30_000 }, async (t) => {
  assert.ok(socket && /^\/tmp\/karixo-pg\.[A-Za-z0-9]+\/sock$/.test(socket));
  assert.equal(realpathSync(socket), socket);
  assert.equal(statSync(socket).uid, process.getuid?.());
  assert.equal(statSync(socket).mode & 0o077, 0);
  assert.ok(statSync(`${socket}/.s.PGSQL.5432`).isSocket());
  assert.equal(process.env.DATABASE_URL, undefined);
  assert.equal(process.env.NODE_ENV, "test");
  process.env.DATABASE_URL = `postgresql://karixo_test@localhost/${database}?host=${encodeURIComponent(socket)}`;
  process.env.DATABASE_SSL = "false";

  const { db, pool } = await import("../../src/db");
  const schema = await import("../../src/db/schema");
  const { confirmPaymentForRequest } = await import("../../src/app/api/_lib/payments");
  const { hashToken, createSession } = await import("../../src/app/api/_lib/session-manager");
  const { recordBoundStepUp } = await import("../../src/services/auth/step-up-service");
  const { POST: refundRoute } = await import("../../src/app/api/refunds/[id]/process/route");
  const { POST: releaseRoute } = await import("../../src/app/api/finance/escrows/[id]/process/route");
  const { MockPaymentProvider } = await import("../../src/services/payment/payment-provider");
  const { paymentGatewayService } = await import("../../src/services/payment/payment-service");
  const { walletService } = await import("../../src/services/wallet/wallet-service");
  const { reviewLegacyPayableCases } = await import("../../src/services/finance/legacy-payable-case-review");
  const { reviewShadowRefundStatement } = await import("../../src/services/finance/refund-evidence-shadow");
  const { SYNTHETIC_REFUND_SCOPE } = await import("../../src/core/finance/refund-evidence-review");
  const { postShadowOutcome } = await import("../../src/services/finance/terminal-shadow-journal");

  // Even a misconfigured adapter may not use the network in this fixture.
  t.mock.method(globalThis, "fetch", async () => { throw new Error("unexpected external call"); });
  try {
    const { rows: [identity] } = await pool.query(`SELECT current_database() AS db, current_user AS role,
      inet_server_addr() IS NULL AS unix, (SELECT count(*)::int FROM users) AS users,
      (SELECT count(*)::int FROM public._karixo_migrations) AS tags,
      to_regnamespace('karixo_finance_shadow') IS NULL AS clean`);
    assert.deepEqual(identity, { db: database, role: "karixo_test", unix: true, users: 0, tags: activeMigrationCount, clean: true });
    for (const file of ["0044_finance_capture_shadow.sql", "0045_finance_terminal_shadow.sql"]) {
      await pool.query(readFileSync(new URL(`../../drizzle/pending/${file}`, import.meta.url), "utf8"));
    }
    process.env.KARIXO_TEST_CAPTURE_JOURNAL = "true";
    const [user] = await db.insert(schema.users).values([
      { id: "c", phone: "00000000001", role: "client" },
      { id: "s", phone: "00000000002", role: "specialist" },
      { id: "staff", phone: "00000000003", role: "financial_manager" },
    ]).returning();
    await db.insert(schema.clientProfiles).values({ id: "cp", userId: "c" });
    await db.insert(schema.specialistProfiles).values({ id: "sp", userId: "s" });
    await db.insert(schema.categories).values({ id: "cat", name: "Synthetic", slug: "synthetic" });
    const {token} = await createSession({ userId: "staff" });
    const cookie = `karixo_session=${token}`;
    const staffRequest = (action: string) => new NextRequest("https://test.invalid", {
      method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ action }),
    });
    const refund = async (id: string) => {
      const res = await refundRoute(staffRequest("complete"), { params: Promise.resolve({ id }) });
      assert.ok(res);
      return res;
    };
    const release = async (id: string) => {
      const res = await releaseRoute(staffRequest("approve"), { params: Promise.resolve({ id }) });
      assert.ok(res);
      return res;
    };

    const statementStartedAt = Date.now() - 30_000;
    // Stand-in for an independently collected mock provider report. It is
    // built at the provider seam, not by exporting local refunds/outcomes.
    const providerFeed: { correlationId: string; captureRef: string; refundRef: string; occurredAtMs: number;
      amountMinor: bigint; status: "completed" }[] = [];
    let refundCalls = 0;
    let notifyProvider: (() => void) | undefined;
    let providerGate: Promise<void> | undefined;
    let omitReference = false;
    const stub = new MockPaymentProvider();
    stub.refundPayment = async (input) => {
      refundCalls++;
      assert.equal(input.amount, 10500);
      notifyProvider?.();
      await providerGate;
      const refundRef = `mock-provider-refund-${refundCalls}`;
      providerFeed.push({ correlationId: input.idempotencyKey!, captureRef: input.gatewayRef,
        refundRef, occurredAtMs: Date.now(), amountMinor: BigInt(input.amount), status: "completed" });
      return { success: true, message: "synthetic", providerReference: omitReference ? undefined : refundRef };
    };
    paymentGatewayService.setProviderForTesting(stub);
    async function seed(id: string, overrides: Partial<typeof schema.refunds.$inferInsert> = {}) {
      const requestId = `req-${id}`;
      await db.insert(schema.requests).values({ id: requestId, clientId: "cp", userId: "c", selectedSpecialistId: "sp", categoryId: "cat", title: "Synthetic", description: "Synthetic", status: "waiting_payment" });
      await db.insert(schema.payments).values({ id, requestId, userId: "c", amount: "10000", amountMinor: 10000, customerFeeAmount: "500", specialistFeeAmount: "1000", platformFeeAmount: "1500", settlementAmount: "9000", commissionAmount: "1000", provider: "mock", gatewayRef: `mock-${id}` });
      assert.equal((await confirmPaymentForRequest({ user, caller: { id: "c", role: "client" } }, id, `mock-${id}`)).ok, true);
      const [escrow] = await db.update(schema.escrows).set({ status: "release_requested" }).where(eq(schema.escrows.requestId, requestId)).returning();
      assert.ok(escrow);
      const [r] = await db.insert(schema.refunds).values({ paymentId: id, requestId, customerId: "c", status: "approved", reason: "fixture", amount: "10500", ...overrides }).returning();
      return { escrow, r };
    }

    const released = await seed("release");
    const denied = await release(released.escrow.id);
    assert.equal(denied.status, 403);
    assert.equal((await denied.json()).error, "STEP_UP_REQUIRED");
    assert.equal(await recordBoundStepUp({id:"staff",tokenHash:hashToken(token),role:"financial_manager"},"totp"),true);
    const firstResult = await Promise.all([release(released.escrow.id), release(released.escrow.id)]);
    assert.deepEqual(firstResult.map((r) => r.status), [200, 200]);
    const { rows: [releaseEvidence] } = await pool.query(`SELECT release_transaction_id FROM karixo_finance_shadow.capture_outcomes WHERE payment_id='release'`);
    assert.ok(releaseEvidence.release_transaction_id);
    assert.equal((await refund(released.r.id)).status, 409, "release wins; provider not called");
    assert.equal(refundCalls, 0);
    const notificationsAfter = await db.select().from(schema.notifications);
    assert.equal(notificationsAfter.filter((n) => n.title === "تسویه پروژه انجام شد").length, 1);
    assert.equal(await db.transaction((tx) => postShadowOutcome(tx, released.escrow.id, { kind: "payable_release", id: releaseEvidence.release_transaction_id })), "existing");

    const mismatched = await seed("mismatched", { paymentId: "release" });
    const partial = await seed("partial", { amount: "500" });
    assert.equal((await refund(mismatched.r.id)).status, 409);
    assert.equal((await refund(partial.r.id)).status, 409);
    assert.equal(refundCalls, 0);
    const refunded = await seed("refund");
    const entered = new Promise<void>((resolve) => { notifyProvider = resolve; });
    let continueProvider!: () => void;
    providerGate = new Promise<void>((resolve) => { continueProvider = resolve; });
    const pending = refund(refunded.r.id);
    // Do not hang if validation rejects before the provider seam.
    await Promise.race([entered, pending.then(async (res) => { throw new Error(`provider not entered (${res.status}): ${await res.text()}`); })]);
    try {
      assert.equal((await release(refunded.escrow.id)).status, 409, "escrow frozen while provider is in flight");
      assert.equal((await refund(refunded.r.id)).status, 409, "no duplicate provider call");
    } finally { continueProvider(); }
    assert.equal((await pending).status, 200);
    assert.equal(refundCalls, 1);
    notifyProvider = undefined;
    providerGate = undefined;

    const unclear = await seed("unclear");
    omitReference = true;
    const missing = await refund(unclear.r.id);
    assert.equal(missing.status, 502);
    assert.equal((await missing.json()).error, "REFUND_EVIDENCE_MISSING");
    assert.equal((await db.select().from(schema.refunds).where(eq(schema.refunds.id, unclear.r.id)))[0].status, "processing");
    assert.equal((await release(unclear.escrow.id)).status, 409);
    assert.equal((await refund(unclear.r.id)).status, 409);
    assert.equal(refundCalls, 2);
    omitReference = false;

    const rollback = await seed("rollback");
    const refundRollback = await seed("refund-rollback");
    await pool.query(`CREATE FUNCTION karixo_finance_shadow.fail_fixture_insert() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'synthetic posting failure'; END; $$;
      CREATE TRIGGER fail_fixture_insert BEFORE INSERT ON karixo_finance_shadow.capture_outcomes
      FOR EACH ROW WHEN (NEW.payment_id IN ('rollback', 'refund-rollback')) EXECUTE FUNCTION karixo_finance_shadow.fail_fixture_insert();`);
    const walletBefore = (await db.select().from(schema.wallets))[0];
    assert.equal((await release(rollback.escrow.id)).status, 500);
    assert.equal((await db.select().from(schema.escrows).where(eq(schema.escrows.id, rollback.escrow.id)))[0].status, "release_requested");
    assert.deepEqual((await db.select().from(schema.wallets))[0], walletBefore);
    assert.equal((await refund(refundRollback.r.id)).status, 500);
    assert.equal((await db.select().from(schema.refunds).where(eq(schema.refunds.id, refundRollback.r.id)))[0].status, "processing");
    assert.equal((await db.select().from(schema.escrows).where(eq(schema.escrows.id, refundRollback.escrow.id)))[0].status, "refund_processing");
    assert.deepEqual((await db.select().from(schema.wallets))[0], walletBefore);
    assert.equal((await refund(refundRollback.r.id)).status, 409, "no new refund after provider success/local rollback");
    assert.equal(refundCalls, 3);
    await pool.query(`DROP TRIGGER fail_fixture_insert ON karixo_finance_shadow.capture_outcomes; DROP FUNCTION karixo_finance_shadow.fail_fixture_insert();`);
    const { rows: sums } = await pool.query(`SELECT payment_id, outcome, count(*)::int AS lines,
      sum(CASE WHEN direction='debit' THEN amount_minor ELSE -amount_minor END)::text AS net
      FROM karixo_finance_shadow.outcome_postings GROUP BY payment_id, outcome ORDER BY payment_id`);
    assert.deepEqual(sums, [
      { payment_id: "refund", outcome: "full_refund", lines: 3, net: "0" },
      { payment_id: "release", outcome: "payable_release", lines: 2, net: "0" },
    ]);
    const { rows: netRefund } = await pool.query(`SELECT account, sum(delta)::text AS net FROM (
      SELECT account, CASE WHEN direction='debit' THEN amount_minor ELSE -amount_minor END AS delta
      FROM karixo_finance_shadow.capture_postings WHERE payment_id='refund'
      UNION ALL SELECT account, CASE WHEN direction='debit' THEN amount_minor ELSE -amount_minor END
      FROM karixo_finance_shadow.outcome_postings WHERE payment_id='refund') x GROUP BY account`);
    assert.equal(netRefund.length, 3);
    assert.ok(netRefund.every((r) => r.net === "0"));
    await assert.rejects(pool.query(`INSERT INTO karixo_finance_shadow.capture_outcomes
      (payment_id, escrow_id, outcome, refund_id, provider_refund_ref, effective_at)
      VALUES ('release', $1, 'full_refund', $2, 'synthetic-conflict', now())`, [released.escrow.id, released.r.id]), { code: "23505" });
    await assert.rejects(pool.query("UPDATE karixo_finance_shadow.capture_outcomes SET effective_at = now()"), { code: "55000" });
    await assert.rejects(pool.query("DELETE FROM karixo_finance_shadow.capture_outcomes"), { code: "55000" });
    await assert.rejects(pool.query("TRUNCATE karixo_finance_shadow.capture_outcomes"), { code: "55000" });
    // Independent of the candidate journal: aggregate funds and valid escrow
    // status cannot stand in for a capture-specific payable in the legacy ledger.
    delete process.env.KARIXO_TEST_CAPTURE_JOURNAL;
    const legacy = await seed("legacy-without-link");
    const wrong = await seed("wrong-origin");
    const duplicate = await seed("duplicate-capture");
    await pool.query(`UPDATE ledger_entries SET payment_id=NULL, request_id=NULL, transaction_id=gen_random_uuid()
      WHERE payment_id='legacy-without-link' AND account='specialist_payable_pending'`);
    await pool.query(`UPDATE transactions SET gateway_ref='other-reference' WHERE id=$1`, [wrong.escrow.transactionId]);
    await assert.rejects(pool.query(`INSERT INTO ledger_entries (transaction_id,request_id,payment_id,actor_id,entry_type,amount,amount_minor,direction,account)
      SELECT transaction_id,request_id,payment_id,actor_id,entry_type,amount,amount_minor,direction,account FROM ledger_entries
      WHERE payment_id='duplicate-capture' AND account='specialist_payable_pending'`), { code: "23505" },
      "the unique operation index prevents a duplicate capture payable");
    assert.ok((await walletService.getBalance("s")).lockedBalance >= 9_000);
    const snapshot = (await db.select().from(schema.wallets))[0];
    for (const blocked of [legacy, wrong]) {
      for (const response of [await release(blocked.escrow.id), await refund(blocked.r.id)]) {
        assert.equal(response.status, 409);
        assert.equal((await response.json()).error, "PAYABLE_REVIEW_REQUIRED");
      }
      assert.equal((await db.select().from(schema.refunds).where(eq(schema.refunds.id, blocked.r.id)))[0].status, "approved");
    }
    assert.equal(refundCalls, 3);
    assert.deepEqual((await db.select().from(schema.wallets))[0], snapshot);
    const { rows: posted } = await pool.query(`SELECT payment_id, count(*)::int AS n,
      count(DISTINCT transaction_id)::int AS groups, count(DISTINCT request_id)::int AS requests
      FROM ledger_entries WHERE payment_id IN ('release','refund') AND account IN
      ('specialist_payable_pending','specialist_payable_settled') GROUP BY payment_id ORDER BY payment_id`);
    assert.deepEqual(posted, [
      { payment_id: "refund", n: 2, groups: 1, requests: 1 },
      { payment_id: "release", n: 3, groups: 2, requests: 1 },
    ]);
    const mismatch = await seed("mismatched-ledger-line");
    const reportOnly = await seed("report-only");
    await pool.query(`UPDATE ledger_entries SET amount_minor=8999
      WHERE payment_id='mismatched-ledger-line' AND account='specialist_payable_pending'`);
    await db.insert(schema.disputes).values({ requestId: legacy.escrow.requestId, filedById: "c", filedByRole: "client", reason: "Old synthetic dispute" });
    // Snapshot relevant tables, then prove the report changes none of them.
    async function snapshotTables() {
      const tables = ["wallets", "ledger_entries", "refunds", "escrows", "disputes", "payments", "transactions", "notifications"];
      return Promise.all(tables.map(async (table) => (await pool.query(`SELECT to_jsonb(t) AS row FROM ${table} t ORDER BY id`)).rows));
    }
    const beforeReview = await snapshotTables();
    for (const invalid of [[], ["invalid"], [legacy.escrow.id, legacy.escrow.id.toUpperCase()], Array.from({ length: 51 }, () => crypto.randomUUID()), Array<string>(1)]) {
      await assert.rejects(reviewLegacyPayableCases(invalid), /LEGACY_PAYABLE_REVIEW_SCOPE_INVALID/);
    }
    const absent = crypto.randomUUID();
    const report = await reviewLegacyPayableCases([absent, legacy.escrow.id.toUpperCase(), wrong.escrow.id, duplicate.escrow.id,
      mismatch.escrow.id, released.escrow.id, unclear.escrow.id, reportOnly.escrow.id]);
    assert.deepEqual(report, {
      kind: "legacy_payable_case_review", version: 1, externalEvidence: "not_checked", actionAuthorized: false,
      rows: [
        { slot: 0, findings: ["escrow_missing"] },
        { slot: 1, findings: ["nonclosed_dispute", "active_refund_case", "capture_line_missing"] },
        { slot: 2, findings: ["active_refund_case", "capture_lineage_unverified"] },
        { slot: 3, findings: ["active_refund_case", "aggregate_invalid"] },
        { slot: 4, findings: ["active_refund_case", "capture_line_mismatch"] },
        { slot: 5, findings: ["outside_pending_review"] },
        { slot: 6, findings: ["refund_processing_reconcile"] },
        { slot: 7, findings: ["active_refund_case", "aggregate_invalid"] },
      ],
    });
    for (const privateField of [legacy.escrow.id, absent, legacy.r.id, "legacy-without-link", "mock-refund", "9000"]) {
      assert.ok(!JSON.stringify(report).includes(privateField));
    }
    assert.deepEqual(await snapshotTables(), beforeReview);
    await pool.query(`UPDATE ledger_entries SET amount_minor=9000
      WHERE payment_id='mismatched-ledger-line' AND account='specialist_payable_pending'`);
    assert.deepEqual((await reviewLegacyPayableCases([reportOnly.escrow.id])).rows,
      [{ slot: 0, findings: ["active_refund_case", "internal_checks_match"] }]);

    const linkedWithoutShadow = await seed("linked-without-shadow");
    assert.equal((await release(linkedWithoutShadow.escrow.id)).status, 200);
    assert.equal((await pool.query("SELECT 1 FROM karixo_finance_shadow.captures WHERE payment_id='linked-without-shadow'")).rowCount, 0);
    process.env.KARIXO_TEST_CAPTURE_JOURNAL = "true";

    const short = await seed("payable-short");
    const availablePending = (await walletService.getBalance("s")).lockedBalance;
    // Synthetic out-of-band drift: make the wallet and legacy ledger agree on
    // a balance that is smaller than the specialist share of this capture.
    const removeFixturePending = async (amount: number) => pool.query(`INSERT INTO ledger_entries
      (transaction_id,actor_id,entry_type,amount,amount_minor,direction,account)
      VALUES (gen_random_uuid(),'s','synthetic_drift',$1,$2,'debit','specialist_payable_pending')`, [amount, amount]);
    await removeFixturePending(availablePending - 100);
    const frozenWallet = (await db.select().from(schema.wallets))[0];
    for (const response of [await release(short.escrow.id), await refund(short.r.id)]) {
      assert.equal(response.status, 409);
      assert.equal((await response.json()).error, "PAYABLE_REVIEW_REQUIRED");
    }
    assert.equal(refundCalls, 3, "insufficient payable must be detected before provider contact");
    assert.equal((await db.select().from(schema.refunds).where(eq(schema.refunds.id, short.r.id)))[0].status, "approved");
    assert.equal((await db.select().from(schema.escrows).where(eq(schema.escrows.id, short.escrow.id)))[0].status, "release_requested");
    assert.deepEqual((await db.select().from(schema.wallets))[0], frozenWallet);

    assert.deepEqual((await reviewLegacyPayableCases([short.escrow.id])).rows,
      [{ slot: 0, findings: ["active_refund_case", "aggregate_short"] }]);
    const laterDrift = await seed("payable-drift-after-claim");
    const enteredAgain = new Promise<void>((resolve) => { notifyProvider = resolve; });
    let finishProvider!: () => void;
    providerGate = new Promise<void>((resolve) => { finishProvider = resolve; });
    const inflight = refund(laterDrift.r.id);
    const beforeCount = (await db.select().from(schema.ledgerEntries)).length;
    try {
      await Promise.race([enteredAgain, inflight.then(async (res) => { throw new Error(`provider not entered (${res.status}): ${await res.text()}`); })]);
      await db.transaction(async (tx) => {
        await tx.execute(sql`SET LOCAL lock_timeout = '1s'`);
        const { lockPayableAccount } = await import("../../src/services/wallet/wallet-service");
        await lockPayableAccount(tx, "s"); // must not wait for provider
      });
      await removeFixturePending(9_050);
    } finally { finishProvider(); }
    assert.equal((await inflight).status, 500, "provider success is not final internal accounting");
    assert.equal((await db.select().from(schema.refunds).where(eq(schema.refunds.id, laterDrift.r.id)))[0].status, "processing");
    assert.equal((await db.select().from(schema.escrows).where(eq(schema.escrows.id, laterDrift.escrow.id)))[0].status, "refund_processing");
    assert.equal((await db.select().from(schema.ledgerEntries)).length, beforeCount + 1, "only intentional fixture drift posted");
    assert.equal((await refund(laterDrift.r.id)).status, 409);
    assert.equal(refundCalls, 4);

    const externalStatement = { ...SYNTHETIC_REFUND_SCOPE, fromMs: statementStartedAt, untilMs: Date.now() + 1_000, rows: providerFeed };
    const refundScope = [unclear.r.id.toUpperCase(), refunded.r.id, laterDrift.r.id];
    const outcomeSnapshot = async () => (await pool.query("SELECT to_jsonb(t) AS row FROM karixo_finance_shadow.capture_outcomes t ORDER BY payment_id")).rows;
    const preReport = await snapshotTables();
    const preOutcomes = await outcomeSnapshot();
    assert.deepEqual(await reviewShadowRefundStatement(refundScope, externalStatement), {
      kind: "synthetic_refund_evidence_review", version: 1, evidenceStatus: "not_authenticated", actionAuthorized: false,
      outOfCohortRows: 1,
      rows: [{ slot: 0, finding: "processing_match_candidate" }, { slot: 1, finding: "recorded_match_candidate" },
        { slot: 2, finding: "processing_match_candidate" }],
    });
    await assert.rejects(reviewShadowRefundStatement([refunded.r.id, refunded.r.id.toUpperCase()], externalStatement), /SHADOW_REFUND_REVIEW_SCOPE_INVALID/);
    await assert.rejects(reviewShadowRefundStatement([released.r.id], externalStatement), /SHADOW_REFUND_REVIEW_STATE_DRIFT/);
    await assert.rejects(reviewShadowRefundStatement([legacy.r.id], externalStatement), /SHADOW_REFUND_REVIEW_STATE_DRIFT/);
    assert.deepEqual(await snapshotTables(), preReport);
    assert.deepEqual(await outcomeSnapshot(), preOutcomes);
    await pool.query("UPDATE refunds SET provider_reference='legacy-drift' WHERE id=$1", [refunded.r.id]);
    const afterDrift = await snapshotTables();
    await assert.rejects(reviewShadowRefundStatement(refundScope, externalStatement), /SHADOW_REFUND_REVIEW_STATE_DRIFT/);
    assert.deepEqual(await snapshotTables(), afterDrift);
    delete process.env.KARIXO_TEST_CAPTURE_JOURNAL;
    await assert.rejects(reviewShadowRefundStatement(refundScope, externalStatement), /SHADOW_REFUND_REVIEW_DISABLED/);
    assert.equal(refundCalls, 4, "evidence review never resends or queries the provider");

    // These guards also apply when the candidate journal is disabled.
    const disabled = await seed("refund-disabled-gateway");
    await db.update(schema.payments).set({ provider: "zibal" }).where(eq(schema.payments.id, "refund-disabled-gateway"));
    const deniedGateway = await refund(disabled.r.id);
    assert.equal(deniedGateway.status, 409);
    assert.equal((await deniedGateway.json()).error, "REFUND_PROVIDER_DISABLED");
    assert.equal((await db.select().from(schema.refunds).where(eq(schema.refunds.id, disabled.r.id)))[0].status, "approved");
    assert.equal(refundCalls, 4);

    const failedAdapter = await seed("refund-adapter-error");
    const missingOutsideShadow = await seed("missing-ref-without-shadow");
    const duplicateA = await seed("refund-duplicate-a");
    const duplicateB = await seed("refund-duplicate-b");
    stub.refundPayment = async (input) => {
      refundCalls++;
      if (input.idempotencyKey === failedAdapter.r.id) return { success: false, message: "untrusted", errorCode: "refund_failed" };
      if (input.idempotencyKey === missingOutsideShadow.r.id) return { success: true, message: "mock" };
      return { success: true, message: "mock", providerReference: "fixture-duplicate-ref" };
    };
    for (const [fixture, code] of [[failedAdapter, "REFUND_UNCONFIRMED"], [missingOutsideShadow, "REFUND_EVIDENCE_MISSING"]] as const) {
      const response = await refund(fixture.r.id);
      assert.equal(response.status, 502);
      assert.equal((await response.json()).error, code);
      assert.equal((await db.select().from(schema.refunds).where(eq(schema.refunds.id, fixture.r.id)))[0].status, "processing");
      assert.equal((await refund(fixture.r.id)).status, 409);
    }
    const repeatedRef = await Promise.all([refund(duplicateA.r.id), refund(duplicateB.r.id)]);
    assert.deepEqual(repeatedRef.map((response) => response.status).sort(), [200, 409]);
    assert.equal((await repeatedRef.find((response) => response.status === 409)!.json()).error, "REFUND_REFERENCE_CONFLICT");
    assert.equal((await db.select().from(schema.refunds).where(eq(schema.refunds.providerReference, "fixture-duplicate-ref"))).length, 1);
    assert.equal(refundCalls, 8);

    await pool.query("DELETE FROM wallets WHERE user_id='s'");
    assert.deepEqual((await reviewLegacyPayableCases([short.escrow.id])).rows,
      [{ slot: 0, findings: ["active_refund_case", "payable_row_missing"] }]);
    assert.equal((await db.select().from(schema.wallets)).length, 0, "report does not create missing cache");
    const { rows: [tagCount] } = await pool.query("SELECT count(*)::int AS n FROM public._karixo_migrations");
    assert.equal(tagCount.n, activeMigrationCount);
  } finally {
    delete process.env.KARIXO_TEST_CAPTURE_JOURNAL;
    paymentGatewayService.setProviderForTesting(null);
    await pool.end();
  }
});
