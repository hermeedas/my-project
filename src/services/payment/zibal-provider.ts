// ─── KARIXO ZIBAL PAYMENT GATEWAY PROVIDER (v1 REST API) ───────────────────
// Connects Karixo to Shaparak via Zibal official gateway API with escrow support.
// Request: https://gateway.zibal.ir/v1/request
// StartPay: https://gateway.zibal.ir/start/{trackId}
// Verify:  https://gateway.zibal.ir/v1/verify

import { TOMAN_TO_RIAL, toMinor } from "@/core/finance/money";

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

export interface ZibalConfig {
  merchantKey: string;
  callbackUrl?: string;
  identityReportToken?: string;
}

export class ZibalProvider implements PaymentProvider {
  readonly name = "zibal";
  private merchantKey: string;
  private callbackUrl: string;
  private readonly identityReportToken?: string;

  constructor(config: ZibalConfig) {
    this.identityReportToken=config.identityReportToken;
    this.merchantKey = config.merchantKey || process.env.ZIBAL_MERCHANT_KEY || "";
    this.callbackUrl =
      config.callbackUrl ||
      process.env.ZIBAL_CALLBACK_URL ||
      `${process.env.NEXT_PUBLIC_SITE_URL || "https://karixo.ir"}/api/payments/verify`;
  }

  async createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult> {
    try {
      // Zibal accepts Rials (1 Toman = 10 Rials). Reject values which would
      // lose integer precision before serializing a monetary amount.
      const amountInRials = input.amount * 10;
      if (!Number.isSafeInteger(input.amount) || input.amount <= 0 || !Number.isSafeInteger(amountInRials)) {
        return {
          success: false,
          gatewayRef: "",
          redirectUrl: "",
          message: "مبلغ درخواست پرداخت معتبر نیست",
          errorCode: "invalid_request",
        };
      }
      const res = await fetch("https://gateway.zibal.ir/v1/request", {redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8_000),
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          merchant: this.merchantKey,
          amount: amountInRials,
          callbackUrl: input.callbackUrl || `${this.callbackUrl}${this.callbackUrl.includes("?") ? "&" : "?"}requestId=${encodeURIComponent(input.requestId)}`,
          description: input.description || `کاریکسو - سفارش ${input.requestId}`,
          orderId: input.attemptId || input.requestId,
        }),
      });

      const json: unknown = await res.json();
      const body = json && typeof json === "object" && !Array.isArray(json)
        ? json as Record<string, unknown>
        : null;
      const trackId = body?.trackId;
      if (res.status === 200 && body?.result === 100 && typeof trackId === "number" &&
          Number.isSafeInteger(trackId) && trackId > 0) {
        return {
          success: true,
          gatewayRef: String(trackId),
          redirectUrl: `https://gateway.zibal.ir/start/${trackId}`,
          message: "هدایت به درگاه پرداخت زیبال",
          errorCode: "none",
        };
      }

      return {
        success: false,
        gatewayRef: "",
        redirectUrl: "",
          message: typeof body?.message === "string" ? body.message : `خطای درگاه زیبال (کد ${String(body?.result ?? "نامشخص")})`,
        errorCode: "provider_unavailable",
      };
    } catch {
      return {
        success: false,
        gatewayRef: "",
        redirectUrl: "",
        message: "خطا در ارتباط با درگاه پرداخت زیبال",
        errorCode: "provider_unavailable",
      };
    }
  }

  async verifyPayment(input: VerifyPaymentInput): Promise<VerifyPaymentResult> {
    // Marketplace creation already sends the persisted attempt id as orderId.
    // Share the strict provider-evidence parser with specialist billing.
    if (!input.attemptId) return {success:false,message:"شناسه سفارش ثبت‌شده برای تطبیق زیبال لازم است",errorCode:"verification_failed"};
    try {
      const proof=await this.verifyIdentityCheckout(input.gatewayRef,input.attemptId,input.amount);
      if (proof.kind==="confirmed") return {success:true,paidAmount:proof.paidAmount,message:"پرداخت در زیبال تأیید شد",errorCode:"none"};
      return {success:false,message:"پرداخت هنوز با سند کامل زیبال تأیید نشده است",
        errorCode:proof.kind==="retry"?"provider_unavailable":"verification_failed"};
    } catch {
      return {success:false,message:"سند پرداخت زیبال قابل تأیید نیست",errorCode:"verification_failed"};
    }
  }

  // The identity request path stays separate; Verify shares the same proof
  // contract for both marketplace and specialist billing.
  async createIdentityCheckout(id: string, amount: number, callbackUrl: string): Promise<string|null> {
    const data = await this.identityRequest("request", { amount: Number(toMinor(amount)*TOMAN_TO_RIAL), orderId:id, callbackUrl,
      description:"هزینه استعلام پرونده کاریکسو" });
    return data?.result===100 && typeof data.trackId==="number" && Number.isSafeInteger(data.trackId) && data.trackId>0 ? String(data.trackId) : null;
  }

  async verifyIdentityCheckout(track: string, id: string, amount: number): Promise<{kind:"confirmed";reference:string;paidAmount:number}|{kind:"retry"|"review"|"unpaid"}> {
    const trackId=Number(track);
    if (!Number.isSafeInteger(trackId) || trackId<=0 || String(trackId)!==track) return {kind:"review"};
    let expectedRial: bigint;
    try { expectedRial=toMinor(amount)*TOMAN_TO_RIAL; } catch { return {kind:"review"}; }
    if (!id || expectedRial>BigInt(Number.MAX_SAFE_INTEGER)) return {kind:"review"};
    const data=await this.identityRequest("verify",{trackId});
    if (data?.result===202) return {kind:data.status===1||data.status===2 ? "review" : "unpaid"};
    if (!data || (data.result!==100 && data.result!==201)) return {kind:"retry"};
    const reference=typeof data.refNumber==="number" && Number.isSafeInteger(data.refNumber) ? String(data.refNumber) : data.refNumber;
    if (data.status!==1 || data.orderId!==id || typeof data.amount!=="number" || !Number.isSafeInteger(data.amount) ||
        BigInt(data.amount)!==expectedRial || typeof reference!=="string" || !/^[1-9]\d{0,29}$/.test(reference)) return {kind:"review"};
    return {kind:"confirmed",reference,paidAmount:Number(BigInt(data.amount)/TOMAN_TO_RIAL)};
  }

  get identityRecoveryEnabled() { return !!this.identityReportToken; }

  async matchIdentityReport(track:string,id:string,amount:number):Promise<boolean> {
    const trackId=Number(track), token=this.identityReportToken;
    if(!token||!Number.isSafeInteger(trackId)||trackId<=0||String(trackId)!==track)return false;
    // Read-only official platform report, scoped to this merchant and order.
    // Preflight is needed: Verify itself may settle a mistyped transaction.
    const rial=Number(toMinor(amount)*TOMAN_TO_RIAL);
    const report=await this.identityJson("https://api.zibal.ir/v1/gateway/report/transaction",
      { merchantId:this.merchantKey, orderId:id, trackId, amount:rial, page:1, size:2, verbose:false },token);
    if(report?.result!==1||report.total!==1||!Array.isArray(report.data)||report.data.length!==1)return false;
    const row=report.data[0];
    return !!(row && row.trackId===trackId && row.orderId===id && row.amount===rial && (row.status===1||row.status===2));
  }

  private identityRequest(endpoint:"request"|"verify", data:object) {
    return this.merchantKey ? this.identityJson(`https://gateway.zibal.ir/v1/${endpoint}`,{merchant:this.merchantKey,...data}) : Promise.resolve(null);
  }

  private async identityJson(url:string,data:object,token?:string): Promise<Record<string,unknown>|null> {
    try {
      const response=await fetch(url,{method:"POST",redirect:"error",cache:"no-store",
        headers:{"Content-Type":"application/json",...(token?{Authorization:`Bearer ${token}`}:{})},body:JSON.stringify(data),signal:AbortSignal.timeout(8000)});
      const reader=response.body?.getReader();
      if (!reader) return null;
      let size=0,text="";const decoder=new TextDecoder("utf-8",{fatal:true});
      try {
        if (response.status!==200) return null;
        for(;;){const part=await reader.read();if(part.done) break;size+=part.value.byteLength;if(size>16_384)return null;text+=decoder.decode(part.value,{stream:true});}
        const body:unknown=JSON.parse(text+decoder.decode());
        return body && typeof body==="object" && !Array.isArray(body) ? body as Record<string,unknown> : null;
      } finally {void reader.cancel().catch(()=>undefined);}
    } catch {return null;}
  }

  async refundPayment(_input: RefundPaymentInput): Promise<RefundPaymentResult> {
    // Fail closed until an approved Zibal refund API contract is implemented.
    return {
      success: false,
      message: "استرداد خودکار زیبال در این نسخه پیکربندی نشده است",
      errorCode: "refund_failed",
    };
  }

  async parseCallback(payload: GatewayCallbackPayload): Promise<CallbackParsedResult> {
    const trackId = String(payload.trackId || payload.gatewayRef || "");
    const success = payload.success === "1" || payload.status === "2";

    return {
      gatewayRef: trackId,
      success,
      errorCode: success ? "none" : "verification_failed",
    };
  }
}
