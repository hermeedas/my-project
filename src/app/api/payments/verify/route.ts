import { NextRequest, NextResponse } from "next/server";
import { withCallerUser } from "../../_lib/slice";
import { confirmPaymentForRequest, notifyPaymentConfirmed } from "../../_lib/payments";
import { enforceRateLimit } from "../../_lib/rate-limit";
import { RATE_LIMITS } from "@/core/security/rateLimiter";

export async function POST(req: NextRequest) {
  return withCallerUser(req, async (auth) => {

  // Rate limit: 10 payment verifications per hour per user
  const rateLimitResponse = await enforceRateLimit(
    req,
    "payment:verify",
    RATE_LIMITS.paymentVerify,
    auth.callerUser.user.id
  );
  if (rateLimitResponse) return rateLimitResponse;

  try {
    const body = await req.json();
    const paymentId = typeof body.transactionId === "string"
      ? body.transactionId.trim()
      : typeof body.paymentId === "string" ? body.paymentId.trim() : "";
    const gatewayRef = typeof body.gatewayRef === "string" ? body.gatewayRef.trim() : "";

    if (!paymentId || !gatewayRef || gatewayRef.length > 255 || /[|\p{Cc}]/u.test(gatewayRef)) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "شناسه تراکنش و ارجاع معتبر درگاه الزامی هستند" },
        { status: 400 }
      );
    }

    const result = await confirmPaymentForRequest(auth.callerUser, paymentId, gatewayRef);
    if (!result.ok) {
      return NextResponse.json(
        { error: result.error, message: result.message },
        { status: result.status }
      );
    }

    if (!result.idempotent && result.specialistUserId !== undefined) {
      // Fire-and-forget notifications (never block the confirm response).
      void notifyPaymentConfirmed({
        actorUserId: auth.callerUser.user.id,
        paymentId,
        customerUserId: auth.callerUser.user.id,
        specialistUserId: result.specialistUserId ?? null,
        requestId: result.requestId ?? "",
        requestTitle: result.requestTitle ?? "",
      });
    }

    return NextResponse.json({
      success: true,
      message: result.message,
      data: {
        transactionId: paymentId,
        gatewayRef,
        status: "paid",
        paidAt: new Date().toISOString(),
        idempotent: result.idempotent,
      },
    });
  } catch {
    return NextResponse.json(
      { error: "PAYMENT_ERROR", message: "خطا در تایید پرداخت" },
      { status: 400 }
    );
  }
  });
}
