/** These actions need a dedicated server workflow, not a browser PATCH. */
const serverOwned = new Set(["request", "request_payment", "confirm_payment", "request_settlement", "settle", "auto_release"]);
const closing = new Set(["cancel_by_client", "cancel_by_specialist", "expire", "reject", "mark_no_show"]);

export function isServerOwnedBookingAction(action: string): boolean {
  return serverOwned.has(action);
}

export function bookingPaymentBoundary(action: string, booking: {
  isDepositRequired: boolean;
  depositAmount: string;
  depositPaid: boolean;
  isPaid: boolean;
  paymentId: string | null;
  transactionId: string | null;
  escrowId: string | null;
  requestId: string | null;
  offerId: string | null;
  status: string;
}): "SERVER_OWNED_ACTION" | "BOOKING_PAYMENT_REVIEW_REQUIRED" | null {
  if (isServerOwnedBookingAction(action)) return "SERVER_OWNED_ACTION";
  const needsFinancialReview = booking.isPaid || booking.depositPaid || booking.paymentId !== null ||
    booking.transactionId !== null || booking.escrowId !== null || booking.requestId !== null || booking.offerId !== null ||
    booking.status === "paid" || booking.status === "payment_pending";
  // References and legacy status flags are not evidence of funds. Leave
  // potentially funded bookings to a dedicated financial review workflow.
  if (closing.has(action) && needsFinancialReview) return "BOOKING_PAYMENT_REVIEW_REQUIRED";
  if (action === "start_service" && (needsFinancialReview || booking.isDepositRequired ||
      !/^0(?:\.0+)?$/.test(booking.depositAmount))) return "BOOKING_PAYMENT_REVIEW_REQUIRED";
  return null;
}
