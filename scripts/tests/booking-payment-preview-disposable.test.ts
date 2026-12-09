import { activeMigrationCount } from "./active-migration-count.mjs";
import assert from "node:assert/strict";
import { realpathSync, statSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";

const socket = process.env.KARIXO_DISPOSABLE_TEST_SOCKET;
const database = "karixo_booking_preview_suite";

test("owner-scoped previews and booking status guards do not create payment state", { skip: !socket, timeout: 20_000 }, async (t) => {
  assert.ok(socket && /^\/tmp\/karixo-pg\.[A-Za-z0-9]+\/sock$/.test(socket));
  assert.equal(realpathSync(socket), socket);
  assert.equal(statSync(socket).uid, process.getuid?.());
  assert.equal(statSync(socket).mode & 0o077, 0);
  assert.ok(statSync(`${socket}/.s.PGSQL.5432`).isSocket());
  assert.equal(process.env.DATABASE_URL, undefined);
  process.env.DATABASE_URL = `postgresql://karixo_test@localhost/${database}?host=${encodeURIComponent(socket)}`;
  process.env.DATABASE_SSL = "false";
  const { db, pool } = await import("../../src/db");
  const schema = await import("../../src/db/schema");
  const { createSession } = await import("../../src/app/api/_lib/session-manager");
  const { GET: bookingPreview } = await import("../../src/app/api/bookings/[id]/payment-preview/route");
  const { PATCH: bookingAction } = await import("../../src/app/api/bookings/[id]/route");
  const { GET: marketplacePreview } = await import("../../src/app/api/payments/quote/route");
  const { createContractFromAcceptance } = await import("../../src/services/finance/contract-service");
  let externalCalls = 0;
  t.mock.method(globalThis, "fetch", async () => { externalCalls++; throw new Error("unexpected network access"); });
  try {
    const { rows: [identity] } = await pool.query(`SELECT current_database() AS db, current_user AS role,
      inet_server_addr() IS NULL AS unix, (SELECT count(*)::int FROM users) AS users,
      (SELECT count(*)::int FROM public._karixo_migrations) AS tags`);
    assert.deepEqual(identity, { db: database, role: "karixo_test", unix: true, users: 0, tags: activeMigrationCount });
    await db.insert(schema.users).values([
      { id: "c", phone: "00000000001", role: "client" },
      { id: "outsider", phone: "00000000002", role: "client" },
      { id: "s", phone: "00000000003", role: "specialist" },
      { id: "admin", phone: "00000000004", role: "admin" },
      { id: "finance", phone: "00000000005", role: "financial_manager" },
    ]);
    await db.insert(schema.clientProfiles).values({ id: "cp", userId: "c" });
    await db.insert(schema.specialistProfiles).values({ id: "sp", userId: "s" });
    await db.insert(schema.categories).values({ id: "category", name: "Fixture", slug: "fixture" });
    await db.insert(schema.services).values({ id: "service", categoryId: "category", name: "Fixture", slug: "fixture", minPrice: "990000" });
    await db.insert(schema.feePolicies).values({ id: "fee-v2", version: 2, name: "Fixture fees", serviceId: "service", customerFeeValue: "5", specialistFeeValue: "10", minFee: "0" });
    await db.insert(schema.requests).values({ id: "request", userId: "c", clientId: "cp", categoryId: "category", serviceId: "service",
      title: "Fixture", description: "Fixture", status: "waiting_payment", selectedSpecialistId: "sp", selectedOfferId: "offer" });
    await db.insert(schema.offers).values({ id: "offer", requestId: "request", specialistId: "sp", userId: "s", price: "120000", status: "accepted" });
    await db.transaction((tx) => createContractFromAcceptance(tx as unknown as typeof db, { requestId: "request", offerId: "offer", customerUserId: "c", specialistId: "sp", price: "120000", categoryId: "category", serviceId: "service" }));
    async function seedBooking(id: string, date: string, overrides: Partial<typeof schema.bookings.$inferInsert> = {}) {
      await db.insert(schema.bookings).values({ id, clientId: "cp", specialistId: "sp", userId: "c", serviceId: "service",
        price: "120000", remainingAmount: "120000", bookingDate: date, startTime: "09:00", endTime: "10:00", status: "confirmed", ...overrides });
    }
    await seedBooking("direct", "2099-03-01");
    await seedBooking("deposit", "2099-03-02", { isDepositRequired: true, depositAmount: "30000", remainingAmount: "90000" });
    await seedBooking("linked", "2099-03-03", { requestId: "request" });
    // Sole reason for refusal is sub-toman precision: keep the money fields
    // mutually consistent so the boundary does not classify it as a deposit.
    await seedBooking("unsupported", "2099-03-04", { price: "120000.01", remainingAmount: "120000.01" });
    await seedBooking("pending-money", "2099-03-05", { status: "payment_pending" });
    await seedBooking("ready-settlement", "2099-03-06", { status: "customer_confirmed" });
    await seedBooking("waiting-customer", "2099-03-07", { status: "waiting_confirmation" });
    await seedBooking("racy", "2099-03-08");
    const cookies = new Map<string, string>();
    for (const user of ["c", "outsider", "s", "admin", "finance"]) cookies.set(user, `karixo_session=${(await createSession({ userId: user })).token}`);
    function request(path: string, user: string | null, body?: object) {
      return new NextRequest(`https://fixture.invalid${path}`, {
        ...(body ? { method: "PATCH", body: JSON.stringify(body) } : {}),
        headers: user ? { cookie: cookies.get(user)! } : undefined,
      });
    }
    const view = (id: string, user: string | null = "c") => bookingPreview(request(`/api/bookings/${id}/payment-preview?amount=1&feePolicyVersion=999`, user), { params: Promise.resolve({ id }) });
    const move = (id: string, action: string, user = "c") => bookingAction(request(`/api/bookings/${id}`, user, { action, isPaid: true, amount: 1 }), { params: Promise.resolve({ id }) });
    const assertError = async (res: Response, status: number, code: string) => {
      assert.equal(res.status, status);
      assert.equal((await res.json()).error, code);
    };
    await assertError(await view("direct", null), 401, "UNAUTHORIZED");
    for (const user of ["outsider", "admin", "s"]) await assertError(await view("direct", user), 404, "NOT_FOUND");
    await assertError(await view("deposit"), 409, "BOOKING_DEPOSIT_NOT_SUPPORTED");
    await assertError(await view("linked"), 409, "MARKETPLACE_PAYMENT_REQUIRED");
    await assertError(await view("unsupported"), 409, "BOOKING_PAYMENT_POLICY_UNAVAILABLE");
    const direct = await view("direct");
    assert.equal(direct.status, 200);
    assert.equal(direct.headers.get("cache-control"), "private, no-store");
    const { data: b } = await direct.json();
    assert.equal(b.terms.serviceAmount, 120000, "booking price beats current service minimum and client input");
    assert.equal(b.terms.totalPayable, 126000);
    assert.equal(b.feePolicyVersion, 2);
    assert.equal(b.chargeAuthorized, false);
    await assertError(await marketplacePreview(request("/api/payments/quote?requestId=request", "outsider")), 404, "NOT_FOUND");
    const market = await marketplacePreview(request("/api/payments/quote?requestId=request", "c"));
    assert.equal(market.status, 200);
    const { data: m } = await market.json();
    assert.deepEqual(m.intentPreview.terms, b.terms);
    assert.equal(m.intentPreview.quoteSource, "contract_snapshot");
    await db.insert(schema.feePolicies).values({ id: "fee-v3", version: 3, name: "Changed", serviceId: "service", customerFeeValue: "8" });
    assert.equal((await (await view("direct")).json()).data.feePolicyVersion, 3, "booking preview is not a snapshot");
    assert.equal((await (await marketplacePreview(request("/api/payments/quote?requestId=request", "c"))).json()).data.feePolicyVersion, 2);

    await db.update(schema.serviceContracts).set({ customerFee: "6000.01" }).where(eq(schema.serviceContracts.requestId, "request"));
    await assertError(await marketplacePreview(request("/api/payments/quote?requestId=request", "c")), 409, "PAYMENT_POLICY_ERROR");
    await assertError(await marketplacePreview(request("/api/payments/quote?requestId=request", "outsider")), 404, "NOT_FOUND");
    await db.update(schema.serviceContracts).set({ customerFee: "6000.00" }).where(eq(schema.serviceContracts.requestId, "request"));

    // No contract: only the request's own accepted offer is eligible.
    await db.insert(schema.requests).values({ id: "fallback", userId: "c", clientId: "cp", categoryId: "category", serviceId: "service",
      title: "Legacy fixture", description: "Fixture", status: "waiting_payment", selectedOfferId: "offer" });
    const fallback = (user = "c") => marketplacePreview(request("/api/payments/quote?requestId=fallback", user));
    await assertError(await fallback(), 409, "NO_OFFER");
    await assertError(await fallback("outsider"), 404, "NOT_FOUND");
    await db.insert(schema.offers).values({ id: "fallback-offer", requestId: "fallback", specialistId: "sp", userId: "s", price: "120000", status: "pending" });
    await db.update(schema.requests).set({ selectedOfferId: "fallback-offer" }).where(eq(schema.requests.id, "fallback"));
    await assertError(await fallback(), 409, "NO_OFFER");
    await db.update(schema.offers).set({ status: "accepted" }).where(eq(schema.offers.id, "fallback-offer"));
    const fallbackQuote = await fallback();
    assert.equal(fallbackQuote.status, 200);
    assert.equal((await fallbackQuote.json()).data.intentPreview.quoteSource, "accepted_offer_quote");

    await assertError(await move("direct", "constructor"), 400, "TRANSITION_NOT_ALLOWED");
    await assertError(await move("pending-money", "cancel_by_client"), 409, "BOOKING_PAYMENT_REVIEW_REQUIRED");
    await assertError(await move("linked", "cancel_by_client"), 409, "BOOKING_PAYMENT_REVIEW_REQUIRED");
    await assertError(await view("pending-money"), 409, "BOOKING_PAYMENT_STATE_UNSUPPORTED");
    await assertError(await move("direct", "request_payment"), 409, "SERVER_OWNED_ACTION");
    for (const role of ["c", "admin", "finance"]) {
      await assertError(await move("pending-money", "confirm_payment", role), 409, "SERVER_OWNED_ACTION");
    }
    await assertError(await move("ready-settlement", "settle", "finance"), 409, "SERVER_OWNED_ACTION");
    await assertError(await move("waiting-customer", "auto_release", "admin"), 409, "SERVER_OWNED_ACTION");
    await assertError(await move("direct", "request"), 409, "SERVER_OWNED_ACTION");
    await assertError(await move("deposit", "start_service", "admin"), 409, "BOOKING_PAYMENT_REVIEW_REQUIRED");
    assert.equal((await db.select().from(schema.bookingEvents)).length, 0);

    // Force the PATCH to observe pre-payment state and then wait behind a
    // writer that changes the financial flag without changing booking status.
    const writer = await pool.connect();
    let pending: Promise<Response> | undefined;
    try {
      await writer.query("BEGIN");
      await writer.query(`UPDATE public.bookings SET is_paid=true WHERE id='racy'`);
      pending = move("racy", "cancel_by_client");
      let blocked = false;
      for (let i = 0; i < 100; i++) {
        const { rows } = await pool.query(`SELECT 1 FROM pg_stat_activity WHERE datname=current_database()
          AND wait_event_type='Lock' AND lower(query) LIKE 'update "bookings"%'`);
        if (rows.length) { blocked = true; break; }
        await delay(10);
      }
      assert.ok(blocked, "ensure the CAS really waited on the concurrent writer");
      await writer.query("COMMIT");
    } finally {
      await writer.query("ROLLBACK");
      writer.release();
      if (pending) await pending.catch(() => {});
    }
    assert.equal((await pending!).status, 409);
    const [raced] = await db.select().from(schema.bookings).where(eq(schema.bookings.id, "racy"));
    assert.equal(raced.status, "confirmed");
    assert.equal(raced.isPaid, true);
    await assertError(await move("racy", "cancel_by_client"), 409, "BOOKING_PAYMENT_REVIEW_REQUIRED");
    assert.equal((await move("direct", "cancel_by_client")).status, 200, "unpaid cancellation works");
    assert.equal((await db.select().from(schema.bookingEvents)).length, 1);
    for (const table of [schema.payments, schema.escrows, schema.transactions, schema.ledgerEntries]) {
      assert.equal((await db.select().from(table)).length, 0);
    }
    assert.equal(externalCalls, 0);
  } finally {
    await pool.end();
  }
});
