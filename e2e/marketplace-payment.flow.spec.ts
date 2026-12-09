import { test, expect } from "@playwright/test";
import { fixtureIdentity, loginViaFixtureFresh } from "./helpers/isolated-auth";
import {
  seedMarketplaceFlow,
  completeAndRequestSettlement,
  settleAsStaff,
  stepUpAsStaff,
  getPayment,
  getEscrowByRequest,
  getLedgerForPayment,
  getSettlementTransactions,
  closePool,
} from "./helpers/seed";

// ─── MARKETPLACE + PAYMENT FLOW (P4) ───────────────────────────────────────
// The full money journey against the REAL built app + real DB:
//   request → offer → accept → mock gateway payment (UI!) → escrow held →
//   service completion → customer confirmation → staff settlement.
// Financial assertions run against the real ledger/escrow/payment model:
// append-only ledger rows, facilities commission (850000 → 8% / 68000 fee → 782000 net),
// escrow state machine, and the staff-only settlement gate.
//
// This spec is the safety net for future financial changes — it never touches
// real money (mock gateway is dev-only, fail-closed in production).

test.describe("marketplace payment flow", () => {
  test.afterAll(async () => {
    await closePool();
  });

  test("request → offer → accept → pay (mock gateway UI) → escrow → settle", async ({ playwright, page }) => {
    const client = await loginViaFixtureFresh(playwright, "client");
    const specialist = await loginViaFixtureFresh(playwright, "specialist");

    // Seed through the real API up to "payment created" (NOT verified yet).
    const flow = await seedMarketplaceFlow(client, specialist, { confirm: false });
    expect((await getPayment(flow.paymentId))?.status).toBe("created");

    // UI: pay through the mock gateway page with the client browser session.
    const cookies = (await client.storageState()).cookies;
    await page.context().addCookies(cookies);
    // The session cookie is httpOnly; the client RouteGuard additionally reads
    // the UI identity from localStorage ("karixo_user") and bounces guests
    // without it — seed it before navigating (same as the other specs).
    const user = fixtureIdentity("client");
    await page.addInitScript((u) => {
      window.localStorage.setItem("karixo_user", JSON.stringify({ ...u, avatarUrl: null }));
    }, user);
    await page.goto(
      `/payment-gateway?txn=${flow.gatewayRef}&amount=850000&request=${flow.requestId}`
    );
    await expect(page.locator("input")).toHaveCount(0);
    await page.getByRole("button", { name: "بررسی وضعیت پرداخت آزمایشی" }).click();

    await expect(page.getByRole("heading", { name: "پرداخت آزمایشی تایید شد" })).toBeVisible();
    await expect(page).toHaveURL(/\/client\/requests\/.+\?payment=success/, { timeout: 20_000 });

    // ── Financial state 1: paid + escrow held + append-only ledger ──
    const payment = await getPayment(flow.paymentId);
    expect(payment?.status).toBe("paid");
    expect(payment?.provider).toBe("mock");
    expect(Number(payment?.amount)).toBe(850000);
    expect(Number(payment?.commission_amount)).toBe(68000);
    expect(Number(payment?.settlement_amount)).toBe(782000);

    const escrow = await getEscrowByRequest(flow.requestId);
    expect(escrow?.status).toBe("held_in_escrow");

    const ledger = await getLedgerForPayment(flow.paymentId);
    const succeeded = ledger.find((l) => l.entry_type === "payment_succeeded");
    const fee = ledger.find((l) => l.entry_type === "platform_fee");
    expect(succeeded?.direction).toBe("credit");
    expect(Number(succeeded?.amount_minor)).toBe(850000);
    expect(fee?.direction).toBe("credit");
    expect(Number(fee?.amount_minor)).toBe(68000);
    const payable = ledger.find((l) => l.entry_type === "specialist_payable");
    expect(payable).toMatchObject({ direction: "credit", account: "specialist_payable_pending", amount_minor: "782000" });
    expect(ledger).toHaveLength(3);

    // ── Complete the service and request settlement (API) ──
    await completeAndRequestSettlement(specialist, client, flow.requestId);

    const escrowAfterRelease = await getEscrowByRequest(flow.requestId);
    expect(escrowAfterRelease?.status).toBe("release_requested");

    // ── Financial state 2: staff settle → escrow settled + ledger + transaction ──
    const admin = await loginViaFixtureFresh(playwright, "admin");
    await stepUpAsStaff(admin);
    expect(escrow?.id).toBeTruthy();
    await settleAsStaff(admin, escrow!.id);
    await settleAsStaff(admin, escrow!.id); // idempotent retry

    const escrowSettled = await getEscrowByRequest(flow.requestId);
    expect(escrowSettled?.status).toBe("settled");

    // The append-only transactions table holds one row per financial event
    // (payment success + settlement) — target the settlement row.
    const txns = await getSettlementTransactions(flow.requestId);
    expect(txns.filter((t) => t.type === "settlement")).toHaveLength(1);
    const settlementTxn = txns.find((t) => t.type === "settlement");
    expect(settlementTxn).toBeTruthy();
    expect(settlementTxn?.type).toBe("settlement");
    expect(settlementTxn?.status).toBe("settled");
    expect(Number(settlementTxn?.settlement_amount)).toBe(782000);

    const ledgerAfter = await getLedgerForPayment(flow.paymentId);
    const releases = ledgerAfter.filter((l) => l.entry_type === "settlement_completed");
    expect(ledgerAfter.filter((l) => l.entry_type !== "settlement_completed")).toEqual(ledger);
    expect(releases).toHaveLength(2);
    expect(releases).toEqual(expect.arrayContaining([
      expect.objectContaining({ account: "specialist_payable_pending", direction: "debit", amount_minor: "782000" }),
      expect.objectContaining({ account: "specialist_payable_settled", direction: "credit", amount_minor: "782000" }),
    ]));
  });
});
