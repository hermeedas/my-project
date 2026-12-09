import assert from "node:assert/strict";
import test from "node:test";
import { bookingPaymentBoundary } from "../../src/core/booking/booking-payment-boundary";
import { buildPaymentIntentPreview, readBookingPrincipal } from "../../src/core/finance/payment-intent-preview";
import { DEFAULT_FEE_POLICY, quoteFees } from "../../src/core/finance/feeEngine";

const noFunds = { depositAmount: "0.00", isDepositRequired: false, depositPaid: false, isPaid: false, paymentId: null,
  transactionId: null, escrowId: null, requestId: null, offerId: null, status: "confirmed" } as const;
test("the generic booking PATCH cannot create or finalize a financial transition", () => {
  for (const action of ["request", "request_payment", "confirm_payment", "request_settlement", "settle", "auto_release"]) {
    assert.equal(bookingPaymentBoundary(action, noFunds), "SERVER_OWNED_ACTION");
  }
  assert.equal(bookingPaymentBoundary("cancel_by_client", { ...noFunds, paymentId: "pending" }), "BOOKING_PAYMENT_REVIEW_REQUIRED");
  assert.equal(bookingPaymentBoundary("start_service", { ...noFunds, isDepositRequired: true }), "BOOKING_PAYMENT_REVIEW_REQUIRED");
  assert.equal(bookingPaymentBoundary("start_service", { ...noFunds, depositAmount: "1000" }), "BOOKING_PAYMENT_REVIEW_REQUIRED");
  assert.equal(bookingPaymentBoundary("start_service", { ...noFunds, status: "paid" }), "BOOKING_PAYMENT_REVIEW_REQUIRED");
  assert.equal(bookingPaymentBoundary("cancel_by_client", noFunds), null);
});

test("preview uses a common v1 read model and rejects unsupported or inconsistent quotes", () => {
  const q = quoteFees(120_000n, DEFAULT_FEE_POLICY);
  const marketplace = buildPaymentIntentPreview({ subject: { kind: "marketplace_request", id: "req" }, source: "contract_snapshot", quote: q });
  const booking = buildPaymentIntentPreview({ subject: { kind: "direct_booking", id: "bk" }, source: "booking_price_preview", quote: q });
  assert.equal(booking.version, 1);
  assert.equal(marketplace.chargeAuthorized, false);
  assert.deepEqual(booking.terms, marketplace.terms);
  for (const quote of [{ ...q, specialistNetMinor: 1n }, { ...q, currency: "IRR" as const }, { ...q, feePolicyVersion: -1 }]) {
    assert.throws(() => buildPaymentIntentPreview({ subject: booking.subject, source: booking.quoteSource, quote }), /PREVIEW_INCONSISTENT/);
  }
});

test("booking quote accepts only an exact and internally consistent server price without deposit", () => {
  const snapshot = { price: "120000.00", remainingAmount: "120000", depositAmount: "0.00", isDepositRequired: false };
  assert.deepEqual(readBookingPrincipal(snapshot), { kind: "full", principal: 120_000n });
  assert.equal(readBookingPrincipal({ ...snapshot, depositAmount: "1" }).kind, "deposit_not_supported");
  assert.equal(readBookingPrincipal({ ...snapshot, isDepositRequired: true }).kind, "deposit_not_supported");
  for (const invalid of [{ price: "120000.01" }, { remainingAmount: "50" }, { price: "0" }, { price: "1000000001" }]) {
    assert.throws(() => readBookingPrincipal({ ...snapshot, ...invalid }));
  }
});
