import { test, expect } from "@playwright/test";
import { loginViaFixtureFresh } from "./helpers/isolated-auth";
import {
  seedMarketplaceFlow, completeAndRequestSettlement, seedOpenDispute, dbQuery,
  getEscrowByRequest, getLedgerForPayment, getPayment, getSettlementTransactions, stepUpAsStaff, closePool,
} from "./helpers/seed";

// The authoritative disputed request fixture uses the production DB schema.
// A staff verdict by itself is not evidence of a financial outcome.
test.describe("dispute flow", () => {
  test.afterAll(async () => { await closePool(); });

  test("verified staff cannot release, refund, or administratively close a financial dispute", async ({ playwright }) => {
    const client = await loginViaFixtureFresh(playwright, "client");
    const specialist = await loginViaFixtureFresh(playwright, "specialist");
    const flow = await seedMarketplaceFlow(client, specialist);
    await completeAndRequestSettlement(specialist, client, flow.requestId);
    const disputeId = await seedOpenDispute(flow.requestId);
    const admin = await loginViaFixtureFresh(playwright, "admin");
    await stepUpAsStaff(admin);
    const before = await getLedgerForPayment(flow.paymentId);

    for (const action of ["release", "refund", "close"]) {
      const decision = await admin.post(`/api/admin/disputes/${disputeId}/decision`, { data: { action, note: "پرونده آزمایشی" } });
      expect(decision.status()).toBe(409);
      expect((await decision.json()).error).toBe("DISPUTE_FINANCIAL_REVIEW_REQUIRED");
    }
    const blocked = await admin.post(`/api/finance/escrows/${flow.escrowId}/process`, { data: { action: "approve" } });
    expect(blocked.status()).toBe(409);
    expect((await blocked.json()).error).toBe("DISPUTE_HOLD");
    expect(await dbQuery("SELECT status, resolution FROM disputes WHERE id = $1", [disputeId])).toEqual([{ status: "opened", resolution: null }]);
    expect((await getEscrowByRequest(flow.requestId))?.status).toBe("release_requested");
    expect((await getPayment(flow.paymentId))?.status).toBe("paid");
    expect(await getLedgerForPayment(flow.paymentId)).toEqual(before);
    expect((await getSettlementTransactions(flow.requestId)).filter((row) => row.type !== "payment")).toEqual([]);
  });
});
