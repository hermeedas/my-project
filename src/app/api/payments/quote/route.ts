import { NextRequest, NextResponse } from "next/server";
import { withCallerUser } from "../../_lib/slice";
import { buildQuoteForRequest } from "../../_lib/payments";
import { DEFAULT_PAYMENT_POLICY, disputePolicySummary, refundPolicySummary } from "@/core/finance/paymentPolicy";
import { buildPaymentIntentPreview } from "@/core/finance/payment-intent-preview";
import { minorToNumber } from "@/core/finance/money";

export async function GET(req: NextRequest) {
  return withCallerUser(req, async (auth) => {

  const requestId = new URL(req.url).searchParams.get("requestId") ?? "";
  if (!requestId) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "شناسه درخواست الزامی است" },
      { status: 400 }
    );
  }

  const isStaff = ["admin", "super_admin", "financial_manager"].includes(auth.callerUser.user.role);
  let built: Awaited<ReturnType<typeof buildQuoteForRequest>>;
  try {
    built = await buildQuoteForRequest(requestId, isStaff ? { staff: true } : { ownerUserId: auth.callerUser.user.id });
  } catch (error) {
    if (error instanceof Error && error.message === "PAYMENT_BELOW_MINIMUM") {
      return NextResponse.json({ error: "PAYMENT_BELOW_MINIMUM", message: "مبلغ پیشنهاد کمتر از حداقل مبلغ سیاست پرداخت است" }, { status: 400 });
    }
    return NextResponse.json({ error: "PAYMENT_POLICY_ERROR", message: "سیاست پرداخت برای این درخواست قابل اعمال نیست" }, { status: 409 });
  }
  if (!built) {
    return NextResponse.json({ error: "NOT_FOUND", message: "درخواست یافت نشد" }, { status: 404 });
  }

  if (!built.quote) {
    return NextResponse.json(
      { error: "NO_OFFER", message: "پیشنهاد پذیرفته‌شده‌ای برای محاسبه مبلغ وجود ندارد" },
      { status: 409 }
    );
  }

  const policy = built.paymentPolicy ?? DEFAULT_PAYMENT_POLICY;

  let preview;
  try {
    preview = buildPaymentIntentPreview({
      subject: { kind: "marketplace_request", id: requestId },
      source: built.contract ? "contract_snapshot" : "accepted_offer_quote",
      quote: built.quote,
    });
  } catch {
    return NextResponse.json({ error: "PAYMENT_PREVIEW_INCONSISTENT", message: "مبلغ قابل نمایش نیست" }, { status: 409 });
  }

  return NextResponse.json({
    success: true,
    data: {
      ...preview.terms,
      currency: preview.currency,
      feePolicyVersion: preview.feePolicyVersion,
      intentPreview: preview,
      rateLabel: built.quote.rateLabel,
      paymentMode: policy.paymentMode,
      contactUnlockRule: policy.contactUnlockRule,
      minPayment: minorToNumber(policy.minPaymentMinor),
      refundPolicySummary: refundPolicySummary(policy.refundPolicyVersion),
      disputePolicySummary: disputePolicySummary(policy.disputeWindowHours),
    },
  }, { headers: { "Cache-Control": "private, no-store" } });
  });
}
