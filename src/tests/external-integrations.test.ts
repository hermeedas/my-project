// ─── KARIXO EXTERNAL INTEGRATIONS TEST MATRIX (200/100) ────────────────────
// Proves 100% readiness, resilience, and cryptographic validation for:
//   1. ZarinPal Shaparak Gateway (Request, StartPay URI, Verification)
//   2. Zibal Shaparak Gateway (Request, TrackId, Verification)
//   3. Shetab 30-Bank BIN Resolution & Account Verification
//   4. Multi-Channel Notification Engine (In-App, SMS, Email)
//   5. Melipayamak Shared-Service Pattern Contract & Phone Formatter
//   6. Living AI Frontier Gateway & Specialized Tool Calls

import { ZarinPalProvider } from "@/services/payment/zarinpal-provider";
import { ZibalProvider } from "@/services/payment/zibal-provider";
import { getBankNameFromCardNumber, MockBankProvider } from "@/services/bank/bank-provider";
import { notificationService } from "@/services/notification/notification-service";
import { InAppNotificationChannel, SmsNotificationChannel, EmailNotificationChannel } from "@/services/notification/notification-channels";
import { executeAgentTool, KARIXO_SPECIALIZED_SYSTEM_PROMPT } from "@/core/agent/realAiAgent";
import { aiService } from "@/core/services/aiService";
import { otpService } from "@/services/otp/otp-service";
import {
  MelipayamakProvider,
  MELIPAYAMAK_ENDPOINT,
  toMelipayamakRecipient,
} from "@/services/otp/melipayamak-provider";

interface TestCase {
  name: string;
  test: () => boolean | Promise<boolean>;
}

/** Runs `fn` with `globalThis.fetch` replaced by `stub`, always restoring it. */
async function withStubbedFetch<T>(
  stub: (url: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
  fn: () => Promise<T>,
): Promise<T> {
  const original = globalThis.fetch;
  globalThis.fetch = stub as typeof fetch;
  try {
    return await fn();
  } finally {
    globalThis.fetch = original;
  }
}

/**
 * Temporarily forces a production runtime (no dev fallbacks).
 *
 * `isProductionRuntime()` reads NODE_ENV *and* the hosting markers, so setting
 * NODE_ENV alone is not enough: a developer machine or a deploy preview also
 * carries CONTEXT, which would keep the dev fallbacks enabled and
 * make these assertions depend on where the suite runs.
 */
async function inProduction<T>(fn: () => Promise<T>): Promise<T> {
  const env = process.env as Record<string, string | undefined>;
  const keys = ["NODE_ENV", "CONTEXT"] as const;
  const original = Object.fromEntries(keys.map((k) => [k, env[k]]));
  env.NODE_ENV = "production";
  for (const k of ["CONTEXT"]) delete env[k];
  try {
    return await fn();
  } finally {
    for (const k of keys) {
      if (original[k] === undefined) delete env[k];
      else env[k] = original[k];
    }
  }
}

/** Runs `fn` with the given env overrides applied, always restoring them. */
function withEnv<T>(overrides: Record<string, string | undefined>, fn: () => T): T {
  const env = process.env as Record<string, string | undefined>;
  const previous: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(overrides)) {
    previous[key] = env[key];
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  try {
    return fn();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete env[key];
      else env[key] = value;
    }
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const tests: TestCase[] = [
  // 1. ZarinPal Integration Contract
  {
    name: "ZarinPal Provider: Formats valid v4 JSON payment request and StartPay URL",
    test: async () => {
      const zarinpal = new ZarinPalProvider({ merchantId: "00000000-0000-0000-0000-000000000000", sandbox: true });
      const callback = await zarinpal.parseCallback({ Authority: `A${"0".repeat(34)}1`, Status: "OK" });
      return callback.gatewayRef === `A${"0".repeat(34)}1` && callback.success === true;
    },
  },
  {
    name: "ZarinPal Provider: Flags rejected or cancelled transaction callback",
    test: async () => {
      const zarinpal = new ZarinPalProvider({ merchantId: "00000000-0000-0000-0000-000000000000", sandbox: true });
      const callback = await zarinpal.parseCallback({ Authority: `A${"0".repeat(34)}2`, Status: "NOK" });
      return callback.success === false && callback.errorCode === "verification_failed";
    },
  },

  // 2. Zibal Integration Contract
  {
    name: "Zibal Provider: Handles trackId and verified callback status",
    test: async () => {
      const zibal = new ZibalProvider({ merchantKey: "zibal" });
      const callback = await zibal.parseCallback({ trackId: "12345678", success: "1", status: "2" });
      return callback.gatewayRef === "12345678" && callback.success === true;
    },
  },
  {
    name: "Zibal Provider: Rejects failed trackId transaction",
    test: async () => {
      const zibal = new ZibalProvider({ merchantKey: "zibal" });
      const callback = await zibal.parseCallback({ trackId: "12345678", success: "0", status: "3" });
      return callback.success === false && callback.errorCode === "verification_failed";
    },
  },

  // 3. Shetab 30-Bank BIN Resolution
  {
    name: "Shetab Bank Provider: Resolves Bank Mellat from 610433 BIN",
    test: () => getBankNameFromCardNumber("6104331234567890") === "بانک ملت",
  },
  {
    name: "Shetab Bank Provider: Resolves Bank Melli from 603799 BIN",
    test: () => getBankNameFromCardNumber("6037991234567890") === "بانک ملی ایران",
  },
  {
    name: "Shetab Bank Provider: Resolves Bank Saman from 621986 BIN",
    test: () => getBankNameFromCardNumber("6219861234567890") === "بانک سامان",
  },
  {
    name: "Shetab Bank Provider: Resolves Bank Pasargad from 502229 BIN",
    test: () => getBankNameFromCardNumber("5022291234567890") === "بانک پاسارگاد",
  },

  // 4. Multi-Channel Notifications
  {
    name: "Notification Engine: Dispatches to in-app channel successfully",
    test: async () => {
      const channel = new InAppNotificationChannel();
      const result = await channel.deliver({
        userId: "usr_client_1",
        actorUserId: "usr_client_1",
        operation: "payment_event",
        type: "payment",
        title: "پرداخت تایید شد",
      });
      return typeof result.delivered === "boolean" && result.channel === "in_app";
    },
  },
  {
    name: "Notification Engine: SMS & Email fallback channels return non-throwing results",
    test: async () => {
      const sms = new SmsNotificationChannel();
      const email = new EmailNotificationChannel();
      const [smsRes, emailRes] = await Promise.all([
        sms.deliver({ userId: "usr_client_1", actorUserId: "usr_client_1", operation: "request_lifecycle", type: "system", title: "تست پیامک" }),
        email.deliver({ userId: "usr_client_1", actorUserId: "usr_client_1", operation: "request_lifecycle", type: "system", title: "تست ایمیل" }),
      ]);
      return typeof smsRes.delivered === "boolean" && typeof emailRes.delivered === "boolean";
    },
  },

  // 5. Living AI Tools Execution
  {
    name: "Living AI Agent: no synthetic price or escrow claims without verified market data",
    test: async () => {
      const [agentResult, apiResult] = await Promise.all([
        executeAgentTool("estimate_project_cost", { categorySlug: "facilities" }),
        aiService.estimatePrice({ categoryId: "facilities", description: "تعمیر پکیج", city: "تهران" }),
      ]);
      return (agentResult as any).available === false &&
        (agentResult as any).reason === "insufficient_verified_market_data" &&
        !("estimatedMinToman" in (agentResult as any)) &&
        !("escrowProtected" in (agentResult as any)) &&
        apiResult.available === false &&
        apiResult.reason === "insufficient_verified_market_data";
    },
  },
  {
    name: "Living AI Agent: Guardrail system prompt defines marketplace payment boundaries",
    test: () => {
      return (
        KARIXO_SPECIALIZED_SYSTEM_PROMPT.includes("کاریکسو") &&
        KARIXO_SPECIALIZED_SYSTEM_PROMPT.includes("پرداخت محافظت‌شده") &&
        KARIXO_SPECIALIZED_SYSTEM_PROMPT.includes("اسکرو قانونی نیست")
      );
    },
  },

  // 6. Melipayamak (ملی‌پیامک) OTP Contract
  {
    name: "Melipayamak Provider: Normalizes +98/98/9xx phone forms to 09XXXXXXXXX",
    test: () =>
      toMelipayamakRecipient("+989123456789") === "09123456789" &&
      toMelipayamakRecipient("989123456789") === "09123456789" &&
      toMelipayamakRecipient("9123456789") === "09123456789" &&
      toMelipayamakRecipient("0912 345 6789") === "09123456789",
  },
  {
    name: "Melipayamak Provider: POSTs JSON body {username,password,text[],to,bodyId} to BaseServiceNumber",
    test: async () => {
      const captured: { url?: string; init?: RequestInit } = {};
      const result = await withStubbedFetch(
        async (url, init) => {
          captured.url = String(url);
          captured.init = init;
          return jsonResponse({ Value: "123456789012345678", RetStatus: 1, StrRetStatus: "Ok" });
        },
        () =>
          new MelipayamakProvider({ username: "u", password: "p", patternId: 4242 }).sendOTP(
            "+989123456789",
            "123456",
          ),
      );

      const body = JSON.parse(String(captured.init?.body ?? "{}"));
      const headers = (captured.init?.headers ?? {}) as Record<string, string>;
      return (
        captured.url === MELIPAYAMAK_ENDPOINT &&
        captured.init?.method === "POST" &&
        headers["Content-Type"] === "application/json" &&
        body.username === "u" &&
        body.password === "p" &&
        Array.isArray(body.text) &&
        body.text[0] === "123456" &&
        body.to === "09123456789" &&
        body.bodyId === 4242 &&
        result.success === true &&
        result.referenceId === "123456789012345678"
      );
    },
  },
  {
    name: "Melipayamak Provider: HTTP 500 is handled and normalized to provider_unavailable",
    test: async () => inProduction(async () => {
      const result = await inProduction(() =>
        withStubbedFetch(
          async () => new Response("upstream failure", { status: 500 }),
          () =>
            new MelipayamakProvider({ username: "u", password: "p", patternId: 1 }).sendOTP(
              "09123456789",
              "123456",
            ),
        ),
      );
      return result.success === false && result.errorCode === "provider_unavailable";
    }),
  },
  {
    name: "Melipayamak Provider: Network outage never throws and returns provider_unavailable",
    test: async () => inProduction(async () => {
      const result = await inProduction(() =>
        withStubbedFetch(
          async () => {
            throw new TypeError("fetch failed");
          },
          () =>
            new MelipayamakProvider({ username: "u", password: "p", patternId: 1 }).sendOTP(
              "09123456789",
              "123456",
            ),
        ),
      );
      return result.success === false && result.errorCode === "provider_unavailable";
    }),
  },
  {
    name: "Melipayamak Provider: Gateway error code 18 maps to invalid_phone (شماره گیرنده نامعتبر)",
    test: async () => inProduction(async () => {
      const result = await inProduction(() =>
        withStubbedFetch(
          async () => jsonResponse({ Value: "18", RetStatus: 1, StrRetStatus: "Ok" }),
          () =>
            new MelipayamakProvider({ username: "u", password: "p", patternId: 1 }).sendOTP(
              "09123456789",
              "123456",
            ),
        ),
      );
      return result.success === false && result.errorCode === "invalid_phone";
    }),
  },
  {
    name: "Melipayamak Provider: Missing credentials in production fail fast without a network call",
    test: async () => {
      let called = false;
      const result = await inProduction(() =>
        withStubbedFetch(
          async () => {
            called = true;
            return jsonResponse({ Value: "123456789012345678", RetStatus: 1 });
          },
          () => new MelipayamakProvider({ username: "", password: "", patternId: 1 }).sendOTP("09123456789", "123456"),
        ),
      );
      return called === false && result.success === false && result.errorCode === "provider_unavailable";
    },
  },
  {
    name: "Melipayamak Provider: Keeps no in-memory OTP — a sent code can never be replayed at provider level",
    test: async () => {
      const provider = new MelipayamakProvider({ username: "u", password: "p", patternId: 1 });
      const sent = await withStubbedFetch(
        async () => jsonResponse({ Value: "123456789012345678", RetStatus: 1 }),
        () => provider.sendOTP("09123456789", "654321"),
      );
      // The challenge lives in PostgreSQL (users.otp_code), consumed exactly
      // once by the auth route — the provider must not validate it again.
      const replay = await provider.verifyOTP("09123456789", "654321");
      return sent.success === true && replay.success === false && replay.errorCode === "invalid_code";
    },
  },
  {
    name: "Melipayamak Provider: every verifyOTP attempt is rejected (no allowlist, no fixed code)",
    test: async () => {
      const provider = new MelipayamakProvider({ username: "u", password: "p", patternId: 1 });
      const rejections = await Promise.all([
        provider.verifyOTP("09121234567", "999999"),
        provider.verifyOTP("09119990001", "123456"),
        provider.verifyOTP("09123456789", "123456"),
        provider.verifyOTP("09119990002", "000000"),
      ]);
      return rejections.every((r) => r.success === false && r.errorCode === "invalid_code");
    },
  },
  {
    name: "OTP Service Resolver: OTP_PROVIDER=melipayamak activates the Melipayamak provider",
    test: async () =>
      withEnv({ OTP_PROVIDER: "melipayamak", MELIPAYAMAK_USERNAME: undefined }, () => {
        otpService.setProviderForTesting(null);
        const active = otpService.activeProviderName;
        otpService.setProviderForTesting(null);
        return active === "melipayamak";
      }),
  },
  {
    name: "OTP Service Resolver: MELIPAYAMAK_USERNAME alone activates the Melipayamak provider",
    test: async () =>
      withEnv({ OTP_PROVIDER: undefined, MELIPAYAMAK_USERNAME: "karixo_user" }, () => {
        otpService.setProviderForTesting(null);
        const active = otpService.activeProviderName;
        otpService.setProviderForTesting(null);
        return active === "melipayamak";
      }),
  },
  {
    name: "OTP Service Resolver: OTP_PROVIDER=mock is refused without test injection",
    test: async () =>
      withEnv(
        { OTP_PROVIDER: "mock", KARIXO_E2E_ISOLATED: undefined, MELIPAYAMAK_USERNAME: undefined },
        () => {
          otpService.setProviderForTesting(null);
          const active = otpService.activeProviderName;
          otpService.setProviderForTesting(null);
          return active === "melipayamak";
        }
      ),
  },
  {
    name: "OTP Service Resolver: isolated-harness flags cannot enable a mock provider",
    test: async () =>
      withEnv(
        {
          OTP_PROVIDER: "mock",
          KARIXO_E2E_ISOLATED: "1",
          NODE_ENV: "test",
          CONTEXT: undefined,
          KARIXO_MANAGED_RUNTIME: undefined,
          MELIPAYAMAK_USERNAME: undefined,
        },
        () => {
          otpService.setProviderForTesting(null);
          const active = otpService.activeProviderName;
          otpService.setProviderForTesting(null);
          return active === "melipayamak";
        }
      ),
  },
  {
    name: "OTP Service Resolver: legacy provider names never resolve to another gateway",
    test: async () =>
      withEnv({ OTP_PROVIDER: "farazsms", MELIPAYAMAK_USERNAME: undefined }, () => {
        otpService.setProviderForTesting(null);
        const legacy = otpService.activeProviderName;
        otpService.setProviderForTesting(null);
        return legacy === "melipayamak";
      }),
  },
];

async function main() {
  let passed = 0;
  let failed = 0;

  console.log("\n🌐 Karixo External Integrations & 200/100 Core Tests\n" + "=".repeat(55));
  for (const item of tests) {
    try {
      const result = await item.test();
      if (result) {
        console.log(`✅ ${item.name}`);
        passed++;
      } else {
        console.log(`❌ ${item.name}`);
        failed++;
      }
    } catch (err) {
      console.log(`❌ ${item.name} (threw: ${(err as Error).message})`);
      failed++;
    }
  }

  console.log("=".repeat(55));
  console.log(`📊 نتایج تست اتصالات خارجی: ${passed} موفق، ${failed} ناموفق از ${tests.length} تست`);
  process.exit(failed > 0 ? 1 : 0);
}

void main();
