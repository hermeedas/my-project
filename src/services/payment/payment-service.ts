// ─── KARIXO PAYMENT GATEWAY SERVICE ────────────────────────────────────────
// Provider selection is explicit per operation. Payment rows persist the exact
// provider used, so a later deployment/configuration change cannot route an
// in-flight payment to a different gateway.
//
// A create timeout is deliberately NOT retried here: the provider may have
// created a transaction even when its response was lost. The caller must retain
// the attempt as uncertain and reconcile it instead of creating a second charge.

import type {
  PaymentProvider,
  CreatePaymentInput,
  CreatePaymentResult,
  VerifyPaymentInput,
  VerifyPaymentResult,
  RefundPaymentInput,
  RefundPaymentResult,
  GatewayCallbackPayload,
  CallbackParsedResult,
  PaymentErrorCode,
} from "./payment-provider";
import {
  MockPaymentProvider,
  FailClosedPaymentProvider,
  allowMockPaymentProvider,
} from "./payment-provider";
import { ZarinPalProvider } from "./zarinpal-provider";
import { ZibalProvider } from "./zibal-provider";

const GATEWAY_TIMEOUT_MS = 10000;

// Do not send real charges until current official endpoint, currency-unit,
// callback and verification contracts are reviewed and sandbox-tested. Adapter
// classes remain available for isolated contract tests, but production routing
// is intentionally fail-closed for now.
const LIVE_PROVIDER_CONTRACTS_VERIFIED = false;

function resolveProvider(providerName?: string): PaymentProvider {
  const configured = (providerName ?? process.env.PAYMENT_GATEWAY ?? "").toLowerCase();
  const hasZarinpal = Boolean(process.env.ZARINPAL_MERCHANT_ID);
  const hasZibal = Boolean(process.env.ZIBAL_MERCHANT_KEY);

  if (configured === "zarinpal") {
    return LIVE_PROVIDER_CONTRACTS_VERIFIED && hasZarinpal
      ? new ZarinPalProvider({
          merchantId: process.env.ZARINPAL_MERCHANT_ID!,
          sandbox: process.env.ZARINPAL_SANDBOX === "true",
        })
      : new FailClosedPaymentProvider();
  }

  if (configured === "zibal") {
    return LIVE_PROVIDER_CONTRACTS_VERIFIED && hasZibal
      ? new ZibalProvider({ merchantKey: process.env.ZIBAL_MERCHANT_KEY! })
      : new FailClosedPaymentProvider();
  }

  if (configured === "mock") {
    return allowMockPaymentProvider() ? new MockPaymentProvider() : new FailClosedPaymentProvider();
  }

  // Do not silently choose a gateway when multiple credentials are present.
  // Explicit PAYMENT_GATEWAY is required in that case.
  if (!configured && hasZarinpal !== hasZibal) {
    if (!LIVE_PROVIDER_CONTRACTS_VERIFIED) return new FailClosedPaymentProvider();
    return hasZarinpal
      ? new ZarinPalProvider({
          merchantId: process.env.ZARINPAL_MERCHANT_ID!,
          sandbox: process.env.ZARINPAL_SANDBOX === "true",
        })
      : new ZibalProvider({ merchantKey: process.env.ZIBAL_MERCHANT_KEY! });
  }

  if (!configured && !hasZarinpal && !hasZibal && allowMockPaymentProvider()) {
    return new MockPaymentProvider();
  }

  return new FailClosedPaymentProvider();
}

function toErrorCode(err: unknown): PaymentErrorCode {
  if (err instanceof Error && /timeout|abort/i.test(err.message)) return "provider_timeout";
  return "unknown";
}

class PaymentGatewayService {
  private providers = new Map<string, PaymentProvider>();
  private testingProvider: PaymentProvider | null = null;

  private getProvider(providerName?: string): PaymentProvider {
    if (this.testingProvider) return this.testingProvider;
    const key = (providerName ?? process.env.PAYMENT_GATEWAY ?? "").toLowerCase() || "default";
    let provider = this.providers.get(key);
    if (!provider) {
      provider = resolveProvider(providerName);
      this.providers.set(key, provider);
    }
    return provider;
  }

  setProviderForTesting(provider: PaymentProvider | null) {
    this.testingProvider = provider;
    this.providers.clear();
  }

  private async withTimeout<T>(fn: () => Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`gateway_timeout after ${GATEWAY_TIMEOUT_MS}ms`)),
        GATEWAY_TIMEOUT_MS
      );
    });
    try {
      return await Promise.race([fn(), timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async createPayment(input: CreatePaymentInput, providerName?: string): Promise<CreatePaymentResult> {
    try {
      return await this.withTimeout(() => this.getProvider(providerName).createPayment(input));
    } catch (err) {
      return {
        success: false,
        gatewayRef: "",
        redirectUrl: "",
        message: "نتیجه ایجاد پرداخت نامشخص است؛ پیش از تلاش مجدد وضعیت درگاه باید بررسی شود",
        errorCode: toErrorCode(err),
      };
    }
  }

  async verifyPayment(input: VerifyPaymentInput, providerName?: string): Promise<VerifyPaymentResult> {
    try {
      return await this.withTimeout(() => this.getProvider(providerName).verifyPayment(input));
    } catch (err) {
      return {
        success: false,
        message: "نتیجه استعلام پرداخت نامشخص است؛ امکان تلاش مجدد وجود دارد",
        errorCode: toErrorCode(err),
      };
    }
  }

  /** Live refund outcome and idempotency contracts have not been verified. */
  canSubmitRefund(providerName: string): boolean {
    return providerName === "mock" && allowMockPaymentProvider() && this.getProvider(providerName).name === "mock";
  }

  async refundPayment(input: RefundPaymentInput, providerName?: string): Promise<RefundPaymentResult> {
    try {
      return await this.withTimeout(() => this.getProvider(providerName).refundPayment(input));
    } catch (err) {
      return {
        success: false,
        message: "نتیجه استرداد نامشخص است؛ از ارسال مجدد تا مغایرت‌گیری خودداری کنید",
        errorCode: toErrorCode(err),
      };
    }
  }

  /** Callback fields are untrusted; callers must verify the reference server-side. */
  async handleCallback(payload: GatewayCallbackPayload, providerName?: string): Promise<CallbackParsedResult> {
    const provider = this.getProvider(providerName);
    if (!provider.parseCallback) {
      return { gatewayRef: "", success: false, errorCode: "unknown" };
    }
    try {
      return await this.withTimeout(() => provider.parseCallback!(payload));
    } catch (err) {
      return {
        gatewayRef: "",
        success: false,
        errorCode: toErrorCode(err),
      };
    }
  }

  /** Test hook: expose the currently selected mock provider. */
  get mockProvider(): MockPaymentProvider | null {
    const provider = this.getProvider();
    return provider instanceof MockPaymentProvider ? provider : null;
  }

  get providerName(): string {
    return this.getProvider().name;
  }
}

export const paymentGatewayService = new PaymentGatewayService();
