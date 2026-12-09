import { minorToNumber, PLATFORM_CURRENCY, toMinor, toMinorAllowZero } from "./money";
import type { FeeQuote } from "./feeEngine";

/** A versioned read model, NOT a persisted intent or permission to charge. */
export function buildPaymentIntentPreview(input: {
  subject: { kind: "marketplace_request" | "direct_booking"; id: string };
  source: "contract_snapshot" | "accepted_offer_quote" | "booking_price_preview";
  quote: FeeQuote;
}) {
  const q = input.quote;
  if (q.currency !== PLATFORM_CURRENCY || !Number.isSafeInteger(q.feePolicyVersion) || q.feePolicyVersion < 1 ||
      q.contractAmountMinor <= 0n || q.customerFeeMinor < 0n || q.specialistFeeMinor < 0n || q.specialistNetMinor < 0n ||
      q.contractAmountMinor + q.customerFeeMinor !== q.customerPayableMinor ||
      q.contractAmountMinor - q.specialistFeeMinor !== q.specialistNetMinor ||
      q.customerFeeMinor + q.specialistFeeMinor !== q.platformFeeMinor ||
      q.specialistNetMinor + q.platformFeeMinor !== q.customerPayableMinor) throw new Error("PAYMENT_PREVIEW_INCONSISTENT");
  // The collection path accepts bounded integer amounts; don't advertise a
  // quote outside that range, even when policy fee math can represent it.
  toMinor(q.customerPayableMinor.toString());
  return {
    version: 1 as const,
    kind: "payment_intent_preview" as const,
    subject: input.subject,
    quoteSource: input.source,
    currency: q.currency,
    feePolicyVersion: q.feePolicyVersion,
    terms: {
      serviceAmount: minorToNumber(q.contractAmountMinor),
      customerFee: minorToNumber(q.customerFeeMinor),
      specialistFee: minorToNumber(q.specialistFeeMinor),
      platformFee: minorToNumber(q.platformFeeMinor),
      totalPayable: minorToNumber(q.customerPayableMinor),
      specialistNet: minorToNumber(q.specialistNetMinor),
    },
    chargeAuthorized: false as const,
  };
}

export function readBookingPrincipal(input: { price: string; depositAmount: string; remainingAmount: string; isDepositRequired: boolean }) {
  const principal = toMinor(input.price);
  const deposit = toMinorAllowZero(input.depositAmount);
  if (input.isDepositRequired || deposit !== 0n) return { kind: "deposit_not_supported" as const };
  if (toMinorAllowZero(input.remainingAmount) !== principal) throw new Error("BOOKING_PRICE_INCONSISTENT");
  return { kind: "full" as const, principal };
}
