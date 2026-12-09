import { activeMigrationCount } from "./active-migration-count.mjs";
import assert from "node:assert/strict";
import { realpathSync, statSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";

const socket = process.env.KARIXO_DISPOSABLE_TEST_SOCKET;
const database = "karixo_dispute_finance_suite";

test("staff decisions cannot fabricate returns, unfreeze financial disputes, or overwrite an earlier closure", { skip: !socket, timeout: 20_000 }, async (t) => {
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
  const { POST: decide } = await import("../../src/app/api/admin/disputes/[id]/decision/route");
  const { POST: settle } = await import("../../src/app/api/finance/escrows/[id]/process/route");
  const { hashToken, createSession } = await import("../../src/app/api/_lib/session-manager");
  const { recordBoundStepUp } = await import("../../src/services/auth/step-up-service");
  let externalCalls = 0;
  t.mock.method(globalThis, "fetch", async () => { externalCalls++; throw new Error("unexpected network access"); });
  try {
    const { rows: [identity] } = await pool.query(`SELECT current_database() AS db, current_user AS role,
      inet_server_addr() IS NULL AS unix, (SELECT count(*)::int FROM users) AS users,
      (SELECT count(*)::int FROM public._karixo_migrations) AS tags`);
    assert.deepEqual(identity, { db: database, role: "karixo_test", unix: true, users: 0, tags: activeMigrationCount });
    const users = ["c", "s", "moderator", "admin", "finance"] as const;
    await db.insert(schema.users).values(users.map<typeof schema.users.$inferInsert>((id, index) => ({ id, phone: `0000000000${index}`,
      role: id === "c" ? "client" : id === "s" ? "specialist" : id === "finance" ? "financial_manager" : id })));
    await db.insert(schema.clientProfiles).values({ id: "cp", userId: "c" });
    await db.insert(schema.specialistProfiles).values({ id: "sp", userId: "s" });
    await db.insert(schema.categories).values({ id: "cat", name: "Fixture", slug: "fixture" });
    await db.insert(schema.requests).values(["paid", "no_money", "racy", "legacy", "ledger_only"].map<typeof schema.requests.$inferInsert>((id) => ({ id, userId: "c", clientId: "cp", categoryId: "cat",
      selectedSpecialistId: "sp", title: "Fixture", description: "Fixture", status: id === "paid" || id === "legacy" ? "waiting_settlement" : "waiting_payment" })));
    const escrowIds = new Map<string, string>();
    for (const id of ["paid", "legacy"]) {
      await db.insert(schema.payments).values({ id: `pay_${id}`, requestId: id, userId: "c", status: "held_in_escrow", amount: "100000", settlementAmount: "90000" });
      const [txn] = await db.insert(schema.transactions).values({ requestId: id, userId: "c", paymentId: `pay_${id}`, type: "payment", status: "paid", amount: "100000" }).returning();
      const [escrow] = await db.insert(schema.escrows).values({ requestId: id, clientId: "cp", specialistId: "sp", transactionId: txn.id, amount: "100000",
        commissionRate: "10", commissionAmount: "10000", settlementAmount: "90000", status: "release_requested" }).returning();
      escrowIds.set(id, escrow.id);
    }
    await db.insert(schema.wallets).values({ id: "wallet", userId: "s", lockedBalance: "180000" });
    await db.insert(schema.ledgerEntries).values([
      { requestId: "paid", transactionId: crypto.randomUUID(), actorId: "s", entryType: "specialist_payable", amount: "180000", amountMinor: 180000, direction: "credit", account: "specialist_payable_pending" },
      { requestId: "ledger_only", transactionId: crypto.randomUUID(), actorId: "s", entryType: "legacy", amount: "100", amountMinor: 100, direction: "credit", account: "specialist_payable_pending" },
    ]);
    const cases = await db.insert(schema.disputes).values(["paid", "no_money", "racy", "legacy", "ledger_only"].map<typeof schema.disputes.$inferInsert>((requestId) => ({ requestId, filedById: "c", filedByRole: "client", reason: "Synthetic",
      status: requestId === "legacy" ? "decision_made" : "opened" }))).returning();
    const caseId = (name: string) => cases.find((c) => c.requestId === name)!.id;
    const cookies = new Map<string, string>();
    for (const user of users) cookies.set(user, `karixo_session=${(await createSession({ userId: user })).token}`);
    function req(user: string, body: unknown) {
      return new NextRequest("https://fixture.invalid", { method: "POST", body: JSON.stringify(body), headers: { cookie: cookies.get(user)! } });
    }
    const action = async (name: string, body: unknown, user = "moderator") => {
      const res = await decide(req(user, body), { params: Promise.resolve({ id: caseId(name) }) });
      assert.ok(res);
      return res;
    };
    async function error(res: Response | undefined, status: number, code?: string) {
      assert.ok(res);
      assert.equal(res.status, status);
      if (code) assert.equal((await res.json()).error, code);
    }
    await error(await action("paid", { action: "refund" }, "c"), 403);
    await error(await action("paid", { action: "refund" }), 403);
    for (const userId of ["admin", "moderator", "finance"]) assert.equal(await recordBoundStepUp({id:userId,tokenHash:hashToken(cookies.get(userId)!.slice("karixo_session=".length)),role:userId==="finance"?"financial_manager":userId},"totp"),true);
    await error(await action("paid", null), 400, "VALIDATION_ERROR");
    await error(await action("paid", { action: ["refund"] }), 400, "VALIDATION_ERROR");
    const financial = async () => Promise.all([schema.payments, schema.escrows, schema.wallets, schema.ledgerEntries, schema.refunds, schema.transactions].map((table) => db.select().from(table)));
    const before = await financial();
    for (const user of ["moderator", "admin"]) {
      for (const verb of ["refund", "release", "close"]) {
        await error(await action("paid", { action: verb }, user), 409, "DISPUTE_FINANCIAL_REVIEW_REQUIRED");
      }
    }
    await error(await action("ledger_only", { action: "close" }), 409, "DISPUTE_FINANCIAL_REVIEW_REQUIRED");
    for (const name of ["paid", "legacy"]) {
      for (const verb of ["approve", "reject"]) {
        await error(await settle(req("finance", { action: verb }), { params: Promise.resolve({ id: escrowIds.get(name)! }) }), 409, "DISPUTE_HOLD");
      }
    }
    assert.deepEqual(await financial(), before);
    assert.equal((await db.select().from(schema.disputes).where(eq(schema.disputes.id, caseId("paid"))))[0].status, "opened");
    assert.deepEqual(await db.select().from(schema.notifications), []);

    // A specialist's settlement request locks the request before taking the
    // escrow. While finance waits for that parent, the escrow must be free.
    const specialistWriter = await pool.connect();
    let approval: ReturnType<typeof settle> | undefined;
    try {
      await specialistWriter.query("BEGIN");
      await specialistWriter.query("SELECT id FROM requests WHERE id = 'paid' FOR UPDATE");
      approval = settle(req("finance", { action: "approve" }), { params: Promise.resolve({ id: escrowIds.get("paid")! }) });
      let waiting = false;
      for (let i = 0; i < 100; i++) {
        const { rows } = await pool.query(`SELECT 1 FROM pg_stat_activity WHERE datname=current_database()
          AND wait_event_type='Lock' AND lower(query) LIKE '%from "requests"%for update%'`);
        if (rows.length) { waiting = true; break; }
        await delay(10);
      }
      assert.ok(waiting, "finance waits for the request lock");
      const child = await specialistWriter.query("SELECT id FROM escrows WHERE id=$1 FOR UPDATE NOWAIT", [escrowIds.get("paid")]);
      assert.equal(child.rowCount, 1, "finance cannot hold the escrow while waiting for the request");
    } finally {
      await specialistWriter.query("ROLLBACK");
      specialistWriter.release();
      if (approval) await approval.catch(() => {});
    }
    await error(await approval, 409, "DISPUTE_HOLD");
    assert.deepEqual(await financial(), before);

    // Reservation locks the request before inserting a payment. The close
    // waits for this writer and must inspect the committed new footprint.
    const writer = await pool.connect();
    let pending: Promise<Response> | undefined;
    try {
      await writer.query("BEGIN");
      await writer.query(`SELECT id FROM requests WHERE id='racy' FOR UPDATE`);
      await writer.query(`INSERT INTO payments (id, request_id, user_id, status, amount) VALUES ('racy-pay', 'racy', 'c', 'payment_pending', 100000)`);
      pending = action("racy", { action: "close" });
      let blocked = false;
      for (let i = 0; i < 100; i++) {
        const { rows } = await pool.query(`SELECT 1 FROM pg_stat_activity WHERE datname=current_database()
          AND wait_event_type='Lock' AND lower(query) LIKE '%from "requests"%for update%'`);
        if (rows.length) { blocked = true; break; }
        await delay(10);
      }
      assert.ok(blocked);
      await writer.query("COMMIT");
    } finally {
      await writer.query("ROLLBACK");
      writer.release();
      if (pending) await pending.catch(() => {});
    }
    await error(await pending!, 409, "DISPUTE_FINANCIAL_REVIEW_REQUIRED");
    assert.equal((await db.select().from(schema.disputes).where(eq(schema.disputes.id, caseId("racy"))))[0].status, "opened");
    const closures = await Promise.all([action("no_money", { action: "close", note: "first" }), action("no_money", { action: "close", note: "second" }, "admin")]);
    assert.deepEqual(closures.map((r) => r.status).sort(), [200, 409]);
    const [closed] = await db.select().from(schema.disputes).where(eq(schema.disputes.id, caseId("no_money")));
    assert.equal(closed.resolution, "close");
    assert.equal(closed.decision, closures[0].ok ? "first" : "second");
    assert.equal(externalCalls, 0);
  } finally {
    await pool.end();
  }
});
