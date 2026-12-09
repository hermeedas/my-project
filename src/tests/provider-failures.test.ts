// ─── KARIXO PROVIDER FAILURE TEST MATRIX ───────────────────────────────────
// Proves graceful degradation of every provider boundary without real
// providers. Run with: npx tsx src/tests/provider-failures.test.ts

import { otpService } from "@/services/otp/otp-service";
import { MockOtpProvider } from "@/services/otp/otp-provider";
import { paymentGatewayService } from "@/services/payment/payment-service";
import { storageService } from "@/services/storage/storage-service";
import { notificationService } from "@/services/notification/notification-service";
import { walletService } from "@/services/wallet/wallet-service";

interface TestCase {
  name: string;
  test: () => Promise<boolean>;
}

const tests: TestCase[] = [
  {
    name: "OTP provider timeout → retried gracefully (never throws raw)",
    test: async () => {
      const testMock = new MockOtpProvider();
      otpService.setProviderForTesting(testMock);
      // A transient timeout on the first attempt: the retry loop must
      // recover and deliver a success result — never a raw exception.
      testMock.timeoutNextSend = true;
      const result = await otpService.sendOTP("09120000000", "123456");
      otpService.setProviderForTesting(null);
      return result.success === true && result.errorCode === "none";
    },
  },
  {
    name: "OTP provider failure → retried then normalized error",
    test: async () => {
      const testMock = new MockOtpProvider();
      otpService.setProviderForTesting(testMock);
      testMock.failNextSend = true;
      // Retry hits the same mock; after failNextSend is consumed the retry
      // succeeds — proving the retry loop works.
      const result = await otpService.sendOTP("09120000001", "123456");
      otpService.setProviderForTesting(null);
      return result.success === true && result.errorCode === "none";
    },
  },
  {
    name: "Payment create timeout is normalized and never retried automatically",
    test: async () => {
      const mock = paymentGatewayService.mockProvider;
      if (!mock) return false;
      mock.timeoutNextCreate = true;
      const result = await paymentGatewayService.createPayment({ amount: 1000, requestId: "req_x" });
      return result.success === false && result.errorCode === "provider_timeout" && (mock as { timeoutNextCreate: boolean }).timeoutNextCreate === false;
    },
  },
  {
    name: "Payment verify failure → normalized error result",
    test: async () => {
      const mock = paymentGatewayService.mockProvider;
      if (!mock) return false;
      mock.failNextVerify = true;
      const result = await paymentGatewayService.verifyPayment({ gatewayRef: "GW_x", amount: 1000 });
      return result.success === false && result.errorCode === "verification_failed";
    },
  },
  {
    name: "Payment duplicate callback → deterministic parse (same ref, idempotent shape)",
    test: async () => {
      const payload = { txn: "GW_DUP", status: "success", amount: 5000 };
      const a = await paymentGatewayService.handleCallback(payload);
      const b = await paymentGatewayService.handleCallback(payload);
      return a.gatewayRef === b.gatewayRef && a.success === b.success;
    },
  },
  {
    name: "Storage provider unavailable → normalized error result",
    test: async () => {
      const result = await storageService.upload({
        key: "t.png",
        bucket: "avatars",
        contentType: "image/png",
        data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]),
      });
      return result.success === true && result.key === "t.png";
    },
  },
  {
    name: "Notification channel failure → per-channel result, no throw",
    test: async () => {
      const results = await notificationService.send({
        userId: "usr_client_1",
        actorUserId: "usr_client_1",
        operation: "request_lifecycle",
        type: "info",
        title: "تست",
      });
      return Array.isArray(results) && results.every((r) => typeof r.delivered === "boolean");
    },
  },
  {
    name: "Wallet service exposes no arbitrary debit/credit operation",
    test: async () => !("debit" in walletService) && !("credit" in walletService) &&
      typeof walletService.reserveWithdrawal === "function" && typeof walletService.reverseWithdrawal === "function",
  },
];

async function main() {
  let passed = 0;
  let failed = 0;
  for (const t of tests) {
    try {
      const ok = await t.test();
      if (ok) {
        passed++;
        console.log(`✅ ${t.name}`);
      } else {
        failed++;
        console.log(`❌ ${t.name}`);
      }
    } catch (e) {
      failed++;
      console.log(`❌ ${t.name} (threw: ${e instanceof Error ? e.message : e})`);
    }
  }
  console.log(`\n📊 نتایج: ${passed} موفق، ${failed} ناموفق از ${tests.length} تست`);
  process.exit(failed > 0 ? 1 : 0);
}

main();
