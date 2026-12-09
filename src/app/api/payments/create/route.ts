import { NextRequest, NextResponse } from "next/server";
import { withCallerUser } from "../../_lib/slice";
import { createPaymentForRequest } from "../../_lib/payments";
import { enforceRateLimit } from "../../_lib/rate-limit";
import { RATE_LIMITS } from "@/core/security/rateLimiter";

export async function POST(req: NextRequest) {
  return withCallerUser(req, async (auth) => {

  // Rate limit: 10 payment creations per hour per user
  const rateLimitResponse = await enforceRateLimit(
    req,
    "payment:create",
    RATE_LIMITS.paymentCreate,
    auth.callerUser.user.id
  );
  if (rateLimitResponse) return rateLimitResponse;

  try {
    const body = await req.json();
    const requestId = String(body.requestId ?? "");

    if (!requestId) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "شناسه درخواست الزامی است" },
        { status: 400 }
      );
    }

    // Amount is NEVER accepted from the client — the server derives it from
    // the persisted accepted offer.
    const result = await createPaymentForRequest(auth.callerUser, requestId);
    if (!result.ok) {
      return NextResponse.json(
        { error: result.error, message: result.message },
        { status: result.status }
      );
    }

    return NextResponse.json({
      success: true,
      message: "پرداخت ایجاد شد",
      data: {
        transaction: result.payment,
        gatewayUrl: result.gatewayUrl,
      },
    });
  } catch (error) {
    const code = error instanceof Error ? error.message : "PAYMENT_ERROR";
    if (code === "PAYMENT_BELOW_MINIMUM") {
      return NextResponse.json({ error: code, message: "مبلغ پیشنهاد کمتر از حداقل مبلغ سیاست پرداخت است" }, { status: 400 });
    }
    if (code === "UNSUPPORTED_PAYMENT_MODE") {
      return NextResponse.json({ error: code, message: "سیاست پرداخت این درخواست هنوز پشتیبانی نمی‌شود" }, { status: 409 });
    }
    return NextResponse.json(
      { error: "PAYMENT_ERROR", message: "خطا در ایجاد پرداخت" },
      { status: 400 }
    );
  }
  });
}
