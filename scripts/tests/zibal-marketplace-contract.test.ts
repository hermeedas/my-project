import assert from "node:assert/strict";
import { test } from "node:test";
import { ZibalProvider } from "../../src/services/payment/zibal-provider";

// Transport only: this suite never contacts a gateway or validates a merchant.
test("Marketplace Zibal Verify requires HTTP and correlated provider evidence", async () => {
  const provider = new ZibalProvider({ merchantKey: "fixture-only" });
  const exact = { result: 100, status: 1, orderId: "persisted-attempt", amount: 105_000, refNumber: "54321" };
  const attempt = { gatewayRef: "12345", amount: 10_500, attemptId: exact.orderId };
  const original = globalThis.fetch;
  let calls = 0;
  try {
    assert.equal((await provider.verifyPayment({ ...attempt, attemptId: undefined })).success, false);
    for (const [body, status, accepted] of [
      [exact, 200, true], [{ ...exact, result: 201 }, 200, true], [{ result: 201 }, 200, false],
      [{ ...exact, status: 2 }, 200, false], [{ ...exact, orderId: "other-attempt" }, 200, false],
      [{ ...exact, amount: 10_500 }, 200, false], [{ ...exact, refNumber: null }, 200, false],
      [exact, 502, false], [{ result: 202 }, 200, false],
    ] as const) {
      globalThis.fetch = async (url, init) => {
        calls++;
        assert.equal(url, "https://gateway.zibal.ir/v1/verify");
        assert.deepEqual(JSON.parse(String(init?.body)), { merchant: "fixture-only", trackId: 12345 });
        assert.ok(init?.signal);
        return Response.json(body, { status });
      };
      const verified = await provider.verifyPayment(attempt);
      assert.equal(verified.success, accepted, JSON.stringify({ body, status }));
      assert.equal(verified.paidAmount, accepted ? 10_500 : undefined);
    }
    assert.equal(calls, 9);
  } finally { globalThis.fetch = original; }
});

test("Zibal request rejects imprecise amounts and malformed or unsuccessful provider responses", async (t) => {
  const provider = new ZibalProvider({ merchantKey: "fixture-only" });
  const original = globalThis.fetch;
  let calls = 0;
  try {
    globalThis.fetch = async (url, init) => {
      calls++;
      assert.equal(url, "https://gateway.zibal.ir/v1/request");
      assert.equal(init?.redirect, "error");
      const payload = JSON.parse(String(init?.body));
      assert.equal(payload.amount, 12_340);
      assert.equal(payload.merchant, "fixture-only");
      return Response.json({ result: 100, trackId: 12345 });
    };
    const created = await provider.createPayment({ amount: 1234, requestId: "request-fixture" });
    assert.equal(created.success, true);
    assert.equal(created.gatewayRef, "12345");
    assert.equal(created.redirectUrl, "https://gateway.zibal.ir/start/12345");
    assert.equal((await provider.createPayment({ amount: Number.MAX_SAFE_INTEGER, requestId: "unsafe" })).errorCode, "invalid_request");
    assert.equal(calls, 1, "unsafe money must not reach provider");

    for (const [reply, status] of [[{ result: 100, trackId: "12345" }, 200], [{ result: 100, trackId: 0 }, 200], [{ result: 100, trackId: 12345 }, 503]] as const) {
      globalThis.fetch = async () => Response.json(reply, { status });
      assert.equal((await provider.createPayment({ amount: 1234, requestId: "request-fixture" })).success, false);
    }
  } finally { globalThis.fetch = original; }
});

// Response bounds, exact transport status, contradictory upstream status and
// repeated verification of the *same* order without accepting partial evidence.
test("Zibal Verify replay never upgrades missing, contradictory or unrepresentable proof", async (t) => {
  const provider = new ZibalProvider({ merchantKey: "fixture-only" });
  const verify = (amount = 170, track = "12345") => provider.verifyIdentityCheckout(track, "attempt-fixture", amount);
  const proof = { result: 100, status: 1, orderId: "attempt-fixture", amount: 1700, refNumber: "12345" };
  const replies = [Response.json(proof), Response.json({ result: 201 }), Response.json({ ...proof, result: 201 }),
    Response.json(proof,{status:201}), Response.json({result:202,status:1}),
    Response.json({ ...proof, refNumber: Number.MAX_SAFE_INTEGER+1 }), Response.json({ ...proof, padding: "x".repeat(16_384) }),
    new Response("{malformed JSON")];
  const transport = t.mock.method(globalThis,"fetch",async()=>replies.shift()!);
  assert.deepEqual(await verify(0),{kind:"review"});
  assert.deepEqual(await verify(Number.MAX_SAFE_INTEGER),{kind:"review"});
  assert.deepEqual(await verify(170,"9007199254740993"),{kind:"review"});
  assert.equal(transport.mock.callCount(),0,"unsafe inputs must not contact Verify");
  assert.deepEqual(await verify(),{kind:"confirmed",reference:"12345",paidAmount:170});
  assert.notEqual((await verify()).kind,"confirmed");
  assert.deepEqual(await verify(),{kind:"confirmed",reference:"12345",paidAmount:170});
  for(let i=0;i<5;i++) assert.notEqual((await verify()).kind,"confirmed");
  assert.equal(replies.length,0);
});
