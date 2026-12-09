// Production must never mint money via MockPaymentProvider — even when
// NEXT_PUBLIC_USE_MOCK_API=true. No DB, no browser.
//
// P4: the gate is aligned with isProductionRuntime(). The full matrix is
// asserted here so the E2E deploy-preview allowance can never leak into real
// production:
//   real production (CONTEXT=production)                  → BLOCKED (fail-closed)
//   NODE_ENV=production w/o preview context               → BLOCKED (fail-closed)
//   deploy-preview + flag                                 → allowed (E2E)
//   deploy-preview + NO flag                              → BLOCKED (fail-closed)
//   local dev / deploy-preview w/o NODE_ENV=production    → allowed

import {
  allowMockPaymentProvider,
  FailClosedPaymentProvider,
  MockPaymentProvider,
} from "@/services/payment/payment-provider";
import { readFileSync } from "node:fs";
import { join } from "node:path";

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

async function withEnv<T>(
  env: {
    NODE_ENV?: string;
    NEXT_PUBLIC_USE_MOCK_API?: string | undefined;
    CONTEXT?: string | undefined;
  },
  fn: () => Promise<T> | T
): Promise<T> {
  const runtimeEnv = process.env as Record<string, string | undefined>;
  const prevNode = runtimeEnv.NODE_ENV;
  const prevMock = runtimeEnv.NEXT_PUBLIC_USE_MOCK_API;
  const prevContext = runtimeEnv.CONTEXT;
  try {
    if (env.NODE_ENV !== undefined) runtimeEnv.NODE_ENV = env.NODE_ENV;
    if (env.NEXT_PUBLIC_USE_MOCK_API === undefined) {
      delete runtimeEnv.NEXT_PUBLIC_USE_MOCK_API;
    } else {
      runtimeEnv.NEXT_PUBLIC_USE_MOCK_API = env.NEXT_PUBLIC_USE_MOCK_API;
    }
    if (env.CONTEXT === undefined) {
      delete runtimeEnv.CONTEXT;
    } else {
      runtimeEnv.CONTEXT = env.CONTEXT;
    }
    return await fn();
  } finally {
    runtimeEnv.NODE_ENV = prevNode;
    if (prevMock === undefined) delete runtimeEnv.NEXT_PUBLIC_USE_MOCK_API;
    else runtimeEnv.NEXT_PUBLIC_USE_MOCK_API = prevMock;
    if (prevContext === undefined) delete runtimeEnv.CONTEXT;
    else runtimeEnv.CONTEXT = prevContext;
  }
}

async function main() {
  console.log("\n🔒 Production mock payment fail-closed");
  console.log("==================================================");

  await withEnv({ NODE_ENV: "production", NEXT_PUBLIC_USE_MOCK_API: "true" }, async () => {
    check(
      "allowMockPaymentProvider is false with NODE_ENV=production and no preview context (even with the flag)",
      allowMockPaymentProvider() === false
    );

    const mock = new MockPaymentProvider();
    const created = await mock.createPayment({ amount: 100000, requestId: "req_x" });
    check("Mock createPayment fails closed in production", created.success === false && created.gatewayRef === "");

    const verified = await mock.verifyPayment({ gatewayRef: "GW_x", amount: 100000 });
    check("Mock verifyPayment fails closed in production", verified.success === false);

    const refunded = await mock.refundPayment({ gatewayRef: "GW_x", amount: 100000 });
    check("Mock refundPayment fails closed in production", refunded.success === false);

    const parsed = await mock.parseCallback({ txn: "GW_x", status: "OK", amount: 100000 });
    check(
      "Mock parseCallback cannot succeed in production",
      parsed.success === false && parsed.errorCode === "signature_invalid"
    );
  });

  // ── P4 gate matrix ──────────────────────────────────────────────────────
  await withEnv(
    { NODE_ENV: "production", NEXT_PUBLIC_USE_MOCK_API: "true", CONTEXT: "production" },
    () => {
      check(
        "BLOCKED: CONTEXT=production (real deploy) even with flag + NODE_ENV=production",
        allowMockPaymentProvider() === false
      );
    }
  );
  await withEnv(
    { NODE_ENV: "production", NEXT_PUBLIC_USE_MOCK_API: "true", CONTEXT: "deploy-preview" },
    () => {
      check(
        "ALLOWED: CONTEXT=deploy-preview + flag + NODE_ENV=production (E2E harness)",
        allowMockPaymentProvider() === true
      );
    }
  );
  await withEnv(
    { NODE_ENV: "production", NEXT_PUBLIC_USE_MOCK_API: undefined, CONTEXT: "deploy-preview" },
    () => {
      check(
        "BLOCKED: deploy-preview without the mock flag stays fail-closed",
        allowMockPaymentProvider() === false
      );
    }
  );
  await withEnv(
    { NODE_ENV: "production", NEXT_PUBLIC_USE_MOCK_API: "true", CONTEXT: "branch-deploy" },
    () => {
      check(
        "ALLOWED: CONTEXT=branch-deploy + flag (preview-like context)",
        allowMockPaymentProvider() === true
      );
    }
  );

  const closed = new FailClosedPaymentProvider();
  check("FailClosed name is fail_closed", closed.name === "fail_closed");
  check(
    "FailClosed createPayment never succeeds",
    (await closed.createPayment({ amount: 1, requestId: "r" })).success === false
  );
  check(
    "FailClosed verifyPayment never succeeds",
    (await closed.verifyPayment({ gatewayRef: "x", amount: 1 })).success === false
  );
  check(
    "FailClosed refundPayment never succeeds",
    (await closed.refundPayment({ gatewayRef: "x", amount: 1 })).success === false
  );
  check(
    "FailClosed parseCallback is signature_invalid",
    (await closed.parseCallback({})).errorCode === "signature_invalid"
  );

  await withEnv({ NODE_ENV: "development", NEXT_PUBLIC_USE_MOCK_API: undefined }, async () => {
    check("allowMockPaymentProvider is true in development", allowMockPaymentProvider() === true);
    const mock = new MockPaymentProvider();
    const input = { gatewayRef: "GW_capture", amount: 100000, idempotencyKey: "fixture-attempt" };
    const first = await mock.refundPayment(input);
    const repeat = await mock.refundPayment(input);
    const other = await mock.refundPayment({ ...input, idempotencyKey: "fixture-other" });
    check("Mock refund reference is synthetic, stable on a repeat, and distinct per attempt",
      first.success && /^mock-refund-[a-f0-9]{64}$/.test(first.providerReference ?? "") &&
      repeat.providerReference === first.providerReference && other.providerReference !== first.providerReference);
  });

  const allowSrc = readFileSync(join(process.cwd(), "src/services/payment/payment-provider.ts"), "utf8");
  const allowStart = allowSrc.indexOf("export function allowMockPaymentProvider");
  const allowEnd = allowSrc.indexOf("export class FailClosedPaymentProvider");
  const allowFn = allowSrc.slice(allowStart, allowEnd);
  check(
    "allowMockPaymentProvider source is aligned with isProductionRuntime (P4 contract)",
    allowFn.includes("isProductionRuntime()") &&
      allowFn.includes('NEXT_PUBLIC_USE_MOCK_API === "true"') &&
      !allowFn.includes("return process.env.NODE_ENV !== \"production\"")
  );

  const webhook = readFileSync(join(process.cwd(), "src/app/api/payments/webhook/route.ts"), "utf8");
  check(
    "production webhook rejects mock and fail_closed providers",
    webhook.includes('name === "mock"') && webhook.includes('name === "fail_closed"')
  );

  const create = readFileSync(join(process.cwd(), "src/app/api/_lib/payments.ts"), "utf8");
  check(
    "payment create always calls the gateway service (no client amount)",
    create.includes("paymentGatewayService.createPayment") && !/body\.amount/.test(create)
  );
  check(
    "payment confirm has no skip-provider-verification bypass",
    create.includes("paymentGatewayService.verifyPayment") && !create.includes("skipProviderVerify") && create.includes("AMOUNT_UNVERIFIED")
  );

  console.log("==================================================");
  console.log(
    failed === 0
      ? `🎉 PRODUCTION MOCK PAYMENT: ${passed}/${passed + failed} PASSED`
      : `⚠️ ${failed} FAILED, ${passed} passed`
  );
  process.exit(failed > 0 ? 1 : 0);
}

void main();
