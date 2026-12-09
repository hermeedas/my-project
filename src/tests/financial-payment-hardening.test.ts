import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ZarinPalProvider } from "@/services/payment/zarinpal-provider";
import { ZibalProvider } from "@/services/payment/zibal-provider";
import { FailClosedBankProvider } from "@/services/bank/bank-provider";
import { paymentGatewayService } from "@/services/payment/payment-service";

const root = process.cwd();
const source = (path: string) => readFileSync(join(root, path), "utf8");
const tests: Array<{ name: string; test: () => Promise<boolean> | boolean }> = [
  {
    name: "Real gateway refund adapters fail closed rather than reporting synthetic success",
    test: async () => {
      const [zibal, zarinpal] = await Promise.all([
        new ZibalProvider({ merchantKey: "test" }).refundPayment({ gatewayRef: "ref", amount: 1000 }),
        new ZarinPalProvider({ merchantId: "test", sandbox: true }).refundPayment({ gatewayRef: "ref", amount: 1000 }),
      ]);
      return !zibal.success && !zarinpal.success && zibal.errorCode === "refund_failed" && zarinpal.errorCode === "refund_failed";
    },
  },
  {
    name: "Live ZarinPal and Zibal routing remain fail-closed pending official contract review",
    test: () => {
      const original = {
        gateway: process.env.PAYMENT_GATEWAY,
        zarinpal: process.env.ZARINPAL_MERCHANT_ID,
        zibal: process.env.ZIBAL_MERCHANT_KEY,
      };
      try {
        process.env.ZARINPAL_MERCHANT_ID = "test-merchant";
        process.env.ZIBAL_MERCHANT_KEY = "test-merchant";
        for (const gateway of ["zarinpal", "zibal"]) {
          process.env.PAYMENT_GATEWAY = gateway;
          paymentGatewayService.setProviderForTesting(null);
          if (paymentGatewayService.providerName !== "fail_closed") return false;
        }
        return true;
      } finally {
        if (original.gateway === undefined) delete process.env.PAYMENT_GATEWAY;
        else process.env.PAYMENT_GATEWAY = original.gateway;
        if (original.zarinpal === undefined) delete process.env.ZARINPAL_MERCHANT_ID;
        else process.env.ZARINPAL_MERCHANT_ID = original.zarinpal;
        if (original.zibal === undefined) delete process.env.ZIBAL_MERCHANT_KEY;
        else process.env.ZIBAL_MERCHANT_KEY = original.zibal;
        paymentGatewayService.setProviderForTesting(null);
      }
    },
  },
  {
    name: "Real bank-account verification is fail-closed until a provider exists",
      test: async () => !(await new FailClosedBankProvider().verifyAccount()).verified,
  },
  {
    name: "The local payment status page does not collect card secrets",
    test: () => {
      const page = source("src/app/payment-gateway/page.tsx");
      return !page.includes("setCard") && !page.includes("dynamicPass") && !page.includes('label="شماره کارت') && page.includes('payment.provider !== "mock"');
    },
  },
  {
    name: "Customer payment flow performs full external navigation",
    test: () => source("src/app/client/payment/page.tsx").includes("window.location.assign(gatewayUrl.toString())"),
  },
  {
    name: "Stored provider reference is matched before any server-to-server verify call",
    test: () => {
      const payments = source("src/app/api/_lib/payments.ts");
      const referenceGuard = payments.indexOf("if (!payment.gatewayRef || payment.gatewayRef !== gatewayRef)");
      const providerVerify = payments.indexOf("paymentGatewayService.verifyPayment");
      return referenceGuard >= 0 && providerVerify > referenceGuard;
    },
  },
  {
    name: "Verification requires an explicit bounded gateway reference instead of inventing a fallback",
    test: () => {
      const route = source("src/app/api/payments/verify/route.ts");
      return route.includes('typeof body.gatewayRef === "string" ? body.gatewayRef.trim() : ""') &&
        route.includes("!paymentId || !gatewayRef || gatewayRef.length > 255") &&
        !route.includes("GW_${Date.now()}");
    },
  },
  {
    name: "Gateway return is only a trigger; server-side confirmation remains mandatory",
    test: () => {
      const route = source("src/app/api/payments/callback/route.ts");
      return route.includes("confirmPaymentForRequest") && route.includes("paymentGatewayService.handleCallback") && route.includes("payment.id !== callbackPaymentId");
    },
  },
  {
    name: "Contract quote uses DB-backed scoped policies, persists snapshots, and enforces the minimum",
    test: () => {
      const contracts = source("src/services/finance/contract-service.ts");
      const quote = source("src/app/api/payments/quote/route.ts");
      return contracts.includes("servicePolicy ?? categoryPolicy") && contracts.includes("PAYMENT_BELOW_MINIMUM") && contracts.includes("minPaymentMinor: policy.minPaymentMinor.toString()") && quote.includes("built.paymentPolicy") && quote.includes("minPayment: minorToNumber(policy.minPaymentMinor)");
    },
  },
  {
    name: "Finance CSV text cells are escaped against spreadsheet formula injection",
    test: () => source("src/app/api/finance/export/route.ts").includes("if (/^[\\t\\r\\n ]*[=+@-]/.test(text)) text = `'${text}`"),
  },
  {
    name: "Read-only reconciliation surfaces stale payment, refund and payout outcomes",
    test: () => {
      const service = source("src/services/finance/reconciliation-service.ts");
      return service.includes("uncertain_provider_outcome") && service.includes("stuck_refund") && service.includes("unreconciled_payout") &&
        service.includes("wallet_cache_mismatch") && service.includes("totalChecks: 9");
    },
  },

  {
    name: "Withdrawal completion requires transfer evidence and a different approver",
    test: () => {
      const route = source("src/app/api/finance/withdrawals/[id]/process/route.ts");
      return route.includes("providerReference === null") && route.includes("!settlement.approvedBy") && route.includes("settlement.approvedBy === staff.ctx.user.id") && route.includes('"processing"');
    },
  },
  {
    name: "Withdrawal rejection posts an evidence-bound compensating credit with its state transition",
    test: () => {
      const route = source("src/app/api/finance/withdrawals/[id]/process/route.ts");
      const state = route.indexOf(".update(settlements)");
      const reversal = route.indexOf("walletService.reverseWithdrawal(settlement.id, profile.userId, tx)");
      return state >= 0 && reversal > state && source("drizzle/0072_wallet_ledger_runtime_security.sql").includes("karixo_ledger_reverse_withdrawal");
    },
  },
  {
    name: "In-flight refunds stay unique and partial refund completion is explicitly blocked",
    test: () => source("drizzle/0042_refund_processing_unique.sql").includes("'processing'") && source("src/app/api/refunds/[id]/process/route.ts").includes("refundMinor !== paidMinor"),
  },
  {
    name: "Refund completion calls the provider before internal completion and binds a stable refund key",
    test: () => {
      const route = source("src/app/api/refunds/[id]/process/route.ts");
      const claim = route.indexOf('status: "processing"');
      const provider = route.indexOf("paymentGatewayService.refundPayment");
      const finalize = route.indexOf('status: "completed",');
      return claim >= 0 && provider > claim && finalize > provider && route.includes("idempotencyKey: claim.refund.id") &&
        route.includes('refund.status !== "processing" || !claimed || refund.paymentId !== claimed.paymentId') &&
        route.includes("PARTIAL_REFUND_UNSUPPORTED") && route.includes('"refund_processing"');
    },
  },
];

async function main() {
  let passed = 0;
  for (const test of tests) {
    try {
      if (await test.test()) {
        passed++;
        console.log(`✅ ${test.name}`);
      } else {
        console.error(`❌ ${test.name}`);
      }
    } catch (error) {
      console.error(`❌ ${test.name}: ${error instanceof Error ? error.message : error}`);
    }
  }
  console.log(`Financial payment hardening: ${passed}/${tests.length} passed`);
  process.exit(passed === tests.length ? 0 : 1);
}

void main();
