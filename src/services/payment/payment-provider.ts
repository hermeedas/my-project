// ─── KARIXO PAYMENT GATEWAY PROVIDER INTERFACE ─────────────────────────────
// Integration seam for real payment gateways. The payment service routes all
// financial operations through a provider; the mock provider preserves the
// current simulated behavior. Future providers: ZarinPal, IDPay, Stripe,
// PayPal, NextPay, …
//
// The contract supports everything a real gateway needs:
//   - createPayment / verifyPayment / refundPayment
//   - callback/webhook parsing + signature verification hook
//   - provider transaction id propagation
//   - normalized errors (business code never sees raw gateway exceptions)

import { createHash, randomUUID } from "node:crypto";
import { isProductionRuntime } from "@/core/dev/devMode";

export type PaymentErrorCode =
  | "none"
  | "provider_unavailable"
  | "provider_timeout"
  | "invalid_request"
  | "verification_failed"
  | "signature_invalid"
  | "duplicate"
  | "refund_failed"
  | "unknown";

export interface CreatePaymentInput {
  amount: number;
  requestId: string;
  /** Stable internal attempt id included in the return URL for reconciliation. */
  attemptId?: string;
  /** Provider callback URL; adapters append only provider-required fields. */
  callbackUrl?: string;
  /** Sent only to providers whose documented API supports idempotency. */
  idempotencyKey?: string;
  /** Client/customer reference shown on the gateway. */
  description?: string;
}

export interface CreatePaymentResult {
  success: boolean;
  /** Gateway transaction reference (persisted as gateway_ref). */
  gatewayRef: string;
  /** Where the client is redirected to complete payment. */
  redirectUrl: string;
  message: string;
  errorCode?: PaymentErrorCode;
}

export interface VerifyPaymentInput {
  gatewayRef: string;
  amount: number;
  /** Persisted payment attempt identifier sent to providers with an order ID. */
  attemptId?: string;
}

export interface VerifyPaymentResult {
  success: boolean;
  message: string;
  /** Confirmed paid amount as reported by the gateway. */
  paidAmount?: number;
  errorCode?: PaymentErrorCode;
}

export interface RefundPaymentInput {
  gatewayRef: string;
  amount: number;
  /** Stable internal refund id; adapters must use provider idempotency if documented. */
  idempotencyKey?: string;
}

export interface RefundPaymentResult {
  success: boolean;
  message: string;
  providerReference?: string;
  errorCode?: PaymentErrorCode;
}

/** Raw payload a gateway callback/webhook delivers (provider-specific shape). */
export type GatewayCallbackPayload = Record<string, unknown>;

export interface CallbackParsedResult {
  /** The provider's transaction id extracted from the callback. */
  gatewayRef: string;
  /** Whether the gateway reports the payment as successful. */
  success: boolean;
  /** Confirmed amount if the gateway reports one. */
  paidAmount?: number;
  errorCode?: PaymentErrorCode;
}

export interface PaymentProvider {
  readonly name: string;
  createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult>;
  verifyPayment(input: VerifyPaymentInput): Promise<VerifyPaymentResult>;
  refundPayment(input: RefundPaymentInput): Promise<RefundPaymentResult>;
  /**
   * Parses an untrusted gateway return/webhook into a normalized signal.
   * Parsing is not proof of authenticity: callers must bind the reference to
   * a persisted attempt and perform provider-side verification before capture.
   * Implementations with a documented signature scheme should reject invalid
   * signatures using errorCode "signature_invalid".
   */
  parseCallback?(payload: GatewayCallbackPayload): Promise<CallbackParsedResult>;
}

/**
 * Mock provider — simulates a successful gateway. The RESULT of the payment
 * is persisted in PostgreSQL by the payment service; only the gateway
 * interaction itself is simulated.
 * Test hooks: `failNextCreate` / `timeoutNextCreate` / `failNextVerify`.
 */
/**
 * Mock payments are allowed only outside a REAL production deploy.
 * Aligned with `isProductionRuntime()` (P4): local development and hosted
 * deploy-preview / branch-deploy builds may use the mock gateway — and then
 * ONLY when explicitly opted in via NEXT_PUBLIC_USE_MOCK_API=true while not in
 * a production context. A real production deploy (CONTEXT=production, or
 * NODE_ENV=production without a preview context) is
 * ALWAYS fail-closed, even if NEXT_PUBLIC_USE_MOCK_API=true — that flag must
 * never mint money, confirm a payment, or parse a successful callback.
 */
export function allowMockPaymentProvider(): boolean {
  return (
    !isProductionRuntime() &&
    (process.env.NODE_ENV !== "production" || process.env.NEXT_PUBLIC_USE_MOCK_API === "true")
  );
}

const MOCK_BLOCKED: CreatePaymentResult = {
  success: false,
  gatewayRef: "",
  redirectUrl: "",
  message: "در محیط تولید درگاه آزمایشی مجاز نیست",
  errorCode: "provider_unavailable",
};

/** Production fallback when no real provider credentials are configured. */
export class FailClosedPaymentProvider implements PaymentProvider {
  readonly name = "fail_closed";

  async createPayment(_input: CreatePaymentInput): Promise<CreatePaymentResult> {
    return { ...MOCK_BLOCKED };
  }

  async verifyPayment(_input: VerifyPaymentInput): Promise<VerifyPaymentResult> {
    return {
      success: false,
      message: "در محیط تولید بدون درگاه واقعی امکان تایید پرداخت وجود ندارد",
      errorCode: "provider_unavailable",
    };
  }

  async refundPayment(_input: RefundPaymentInput): Promise<RefundPaymentResult> {
    return {
      success: false,
      message: "در محیط تولید بدون درگاه واقعی امکان بازگشت وجه وجود ندارد",
      errorCode: "refund_failed",
    };
  }

  async parseCallback(_payload: GatewayCallbackPayload): Promise<CallbackParsedResult> {
    return { gatewayRef: "", success: false, errorCode: "signature_invalid" };
  }
}

export class MockPaymentProvider implements PaymentProvider {
  readonly name = "mock";

  /** Test hooks (used only by the failure test matrix). */
  failNextCreate = false;
  timeoutNextCreate = false;
  failNextVerify = false;

  async createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult> {
    if (!allowMockPaymentProvider()) return { ...MOCK_BLOCKED };
    if (this.timeoutNextCreate) {
      this.timeoutNextCreate = false;
      throw new Error("mock-gateway: simulated timeout");
    }
    if (this.failNextCreate) {
      this.failNextCreate = false;
      return {
        success: false,
        gatewayRef: "",
        redirectUrl: "",
        message: "درگاه پرداخت در دسترس نیست",
        errorCode: "provider_unavailable",
      };
    }
    const gatewayRef = `GW_${randomUUID()}`;
    return {
      success: true,
      gatewayRef,
      redirectUrl: `/payment-gateway?txn=${gatewayRef}&amount=${input.amount}`,
      message: "پرداخت ایجاد شد",
      errorCode: "none",
    };
  }

  async verifyPayment(input: VerifyPaymentInput): Promise<VerifyPaymentResult> {
    if (!allowMockPaymentProvider()) {
      return {
        success: false,
        message: "در محیط تولید درگاه آزمایشی مجاز نیست",
        errorCode: "provider_unavailable",
      };
    }
    if (this.failNextVerify) {
      this.failNextVerify = false;
      return {
        success: false,
        message: "تایید پرداخت در درگاه ناموفق بود",
        errorCode: "verification_failed",
      };
    }
    // Mock: any created reference verifies successfully with the same amount.
    return {
      success: true,
      message: "پرداخت با موفقیت تایید شد",
      paidAmount: input.amount,
      errorCode: "none",
    };
  }

  async refundPayment(input: RefundPaymentInput): Promise<RefundPaymentResult> {
    if (!allowMockPaymentProvider()) {
      return { success: false, message: "در محیط تولید درگاه آزمایشی مجاز نیست", errorCode: "refund_failed" };
    }
    if (!input.idempotencyKey || !input.gatewayRef || !Number.isSafeInteger(input.amount) || input.amount <= 0) {
      return { success: false, message: "اطلاعات استرداد آزمایشی نامعتبر است", errorCode: "invalid_request" };
    }
    const synthetic = createHash("sha256").update(JSON.stringify([input.idempotencyKey, input.gatewayRef, input.amount])).digest("hex");
    return { success: true, message: "استرداد آزمایشی ثبت شد", providerReference: `mock-refund-${synthetic}`, errorCode: "none" };
  }

  async parseCallback(payload: GatewayCallbackPayload): Promise<CallbackParsedResult> {
    if (!allowMockPaymentProvider()) {
      return { gatewayRef: "", success: false, errorCode: "signature_invalid" };
    }
    // Mock callback shape mirrors the redirect query params.
    const gatewayRef = String(payload.txn ?? payload.gatewayRef ?? "");
    return {
      gatewayRef,
      success: payload.status !== "failed",
      paidAmount: payload.amount ? Number(payload.amount) : undefined,
      errorCode: payload.status === "failed" ? "verification_failed" : "none",
    };
  }
}
