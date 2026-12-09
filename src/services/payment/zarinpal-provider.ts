// ─── KARIXO ZARINPAL PAYMENT GATEWAY PROVIDER (v4 REST API) ────────────────
// Connects Karixo to Shaparak via ZarinPal official v4 JSON API.
// Endpoint: https://payment.zarinpal.com/pg/v4/payment/request.json
// StartPay: https://payment.zarinpal.com/pg/StartPay/{authority}
// Verify:   https://payment.zarinpal.com/pg/v4/payment/verify.json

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
} from "./payment-provider";

// Internal Karixo amounts are whole Toman. Send IRR explicitly on create;
// verify takes IRR too (no currency field). Avoid an implicit 10x mismatch.
function rialAmount(toman: number): number | null {
  const rial = toman * 10;
  return Number.isSafeInteger(toman) && toman > 0 && Number.isSafeInteger(rial) ? rial : null;
}
const validAuthority = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9]{36}$/.test(value);
const requestOptions = () => ({ redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8_000) } as const);

export interface ZarinPalConfig {
  merchantId: string;
  sandbox?: boolean;
  callbackUrl?: string;
}

export class ZarinPalProvider implements PaymentProvider {
  readonly name = "zarinpal";
  private merchantId: string;
  private isSandbox: boolean;
  private callbackUrl: string;

  constructor(config: ZarinPalConfig) {
    this.merchantId = config.merchantId || process.env.ZARINPAL_MERCHANT_ID || "";
    this.isSandbox = config.sandbox ?? (process.env.ZARINPAL_SANDBOX === "true");
    this.callbackUrl =
      config.callbackUrl ||
      process.env.ZARINPAL_CALLBACK_URL ||
      `${process.env.NEXT_PUBLIC_SITE_URL || "https://karixo.ir"}/api/payments/verify`;
  }

  private get baseUrl(): string {
    return this.isSandbox
      ? "https://sandbox.zarinpal.com/pg/v4/payment"
      : "https://payment.zarinpal.com/pg/v4/payment";
  }

  private get startPayUrl(): string {
    return this.isSandbox
      ? "https://sandbox.zarinpal.com/pg/StartPay/"
      : "https://payment.zarinpal.com/pg/StartPay/";
  }

  async createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult> {
    const amount = rialAmount(input.amount);
    if (!this.merchantId || amount === null) {
      return {
        success: false,
        gatewayRef: "",
        redirectUrl: "",
        message: "پیکربندی یا مبلغ درخواست پرداخت نامعتبر است",
        errorCode: "invalid_request",
      };
    }

    try {
      const res = await fetch(`${this.baseUrl}/request.json`, {
        ...requestOptions(), method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          merchant_id: this.merchantId,
          amount,
          currency: "IRR",
          callback_url: input.callbackUrl || `${this.callbackUrl}${this.callbackUrl.includes("?") ? "&" : "?"}requestId=${encodeURIComponent(input.requestId)}`,
          description: input.description || `پرداخت امن پروژه کاریکسو - شناسه: ${input.requestId}`,
          metadata: {
            order_id: input.requestId,
          },
        }),
      });

      const json = await res.json();
      const code = json.data?.code;
      const authority = json.data?.authority;

      if (res.ok && code === 100 && validAuthority(authority)) {
        return {
          success: true,
          gatewayRef: authority,
          redirectUrl: `${this.startPayUrl}${authority}`,
          message: "هدایت به درگاه امن شاپرک / زرین‌پال",
          errorCode: "none",
        };
      }

      return {
        success: false,
        gatewayRef: "",
        redirectUrl: "",
        message: "درخواست پرداخت در زرین‌پال تأیید نشد",
        errorCode: "provider_unavailable",
      };
    } catch {
      return {
        success: false,
        gatewayRef: "",
        redirectUrl: "",
        message: "خطا در برقراری ارتباط با درگاه زرین‌پال",
        errorCode: "provider_unavailable",
      };
    }
  }

  async verifyPayment(input: VerifyPaymentInput): Promise<VerifyPaymentResult> {
    const amount = rialAmount(input.amount);
    if (!this.merchantId || amount === null || !validAuthority(input.gatewayRef)) {
      return {
        success: false,
        message: "اطلاعات درخواست تأیید پرداخت نامعتبر است",
        errorCode: "invalid_request",
      };
    }

    try {
      const res = await fetch(`${this.baseUrl}/verify.json`, {
        ...requestOptions(), method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          merchant_id: this.merchantId,
          amount,
          authority: input.gatewayRef,
        }),
      });

      const json = await res.json();
      const code = json.data?.code;

      // 100 = success first time, 101 = verified previously
      if (res.ok && (code === 100 || code === 101)) {
        return {
          success: true,
          // The v4 verify request is bound to this authority and the expected
          // amount. A successful verification response (100, or 101 for an
          // already-verified payment) therefore proves the submitted amount;
          // it is not an amount copied from callback input or response data.
          paidAmount: input.amount,
          message: "درخواست تأیید پرداخت پذیرفته شد",
          errorCode: "none",
        };
      }

      return {
        success: false,
        message: "تأیید پرداخت در زرین‌پال ناموفق بود",
        errorCode: !res.ok && (res.status === 429 || res.status >= 500) ? "provider_unavailable" : "verification_failed",
      };
    } catch {
      return {
        success: false,
        message: "ارتباط با زرین‌پال قطع شد؛ وضعیت پرداخت نامشخص است",
        errorCode: "provider_unavailable",
      };
    }
  }

  async refundPayment(_input: RefundPaymentInput): Promise<RefundPaymentResult> {
    // Fail closed until an approved ZarinPal refund API contract is implemented.
    return {
      success: false,
      message: "استرداد خودکار زرین‌پال در این نسخه پیکربندی نشده است",
      errorCode: "refund_failed",
    };
  }

  async parseCallback(payload: GatewayCallbackPayload): Promise<CallbackParsedResult> {
    const authority = String(payload.Authority || payload.authority || payload.gatewayRef || "");
    const status = String(payload.Status || payload.status || "");
    const isOk = validAuthority(authority) && (status.toUpperCase() === "OK" || status === "success");

    return {
      gatewayRef: authority,
      success: isOk,
      errorCode: isOk ? "none" : "verification_failed",
    };
  }
}
