// ─── BOOKING DEPOSIT SYSTEM — PHASE 2 ─────────────────────────────────────
// Deposit arithmetic + refund policy for services where a customer cancellation
// costs the specialist real money.
//
// The QUESTION "does this service need a deposit?" is NOT answered here any
// more. It used to be two hand-written lists in this file
// (`DEPOSIT_REQUIRED_CATEGORIES`, `DEPOSIT_KEYWORDS`) whose category slugs did
// not exist in `taxonomy.ts` and whose keyword scan ran against the service's
// Persian display name. That policy now lives in `@/db/service-deposit`,
// derived from the canonical taxonomy + the shared risk classifier.

export interface DepositConfig {
  isDepositRequired: boolean;
  depositPercentage: number; // 0-100
  depositAmount?: number; // fixed amount override
  serviceCategory?: string; // appointment, consultation, etc
}

export interface DepositCalculation {
  depositAmount: number;
  remainingAmount: number;
  totalPrice: number;
  isDepositRequired: boolean;
  percentage: number;
}

// Re-exported so existing importers of this module keep working, but the
// derivation is the taxonomy-based one — it takes a service SLUG or `svc_` id,
// never a display name. Signature changed on purpose: the old
// `shouldRequireDepositByDefault(serviceName, bookingServiceCategory)` compared
// a Persian display name and a booking ENUM against a list of imaginary
// category slugs, so it could not return a correct answer for any input.
export {
  shouldRequireDepositForService,
  getDefaultDepositPercentage,
  depositReasonFa,
  DEFAULT_DEPOSIT_PERCENTAGE,
  DEPOSIT_CATEGORY_POLICY,
} from "@/db/service-deposit";

export function calculateDeposit(
  totalPrice: number,
  config: DepositConfig
): DepositCalculation {
  if (!config.isDepositRequired) {
    return {
      depositAmount: 0,
      remainingAmount: totalPrice,
      totalPrice,
      isDepositRequired: false,
      percentage: 0,
    };
  }

  let depositAmount = 0;
  if (config.depositAmount && config.depositAmount > 0) {
    depositAmount = config.depositAmount;
  } else if (config.depositPercentage > 0) {
    depositAmount = Math.round((totalPrice * config.depositPercentage) / 100);
  } else {
    // Default 30% for risky services
    depositAmount = Math.round((totalPrice * 30) / 100);
  }

  // Ensure deposit not exceeding total
  depositAmount = Math.min(depositAmount, totalPrice);

  return {
    depositAmount,
    remainingAmount: totalPrice - depositAmount,
    totalPrice,
    isDepositRequired: true,
    percentage: config.depositPercentage || Math.round((depositAmount / totalPrice) * 100),
  };
}

export function getDepositRefundPolicy(bookingStatus: string, hoursBefore: number): { refundAmount: number; shouldRefundDeposit: boolean; message: string } {
  // Reuse cancellation policy logic but for deposit
  if (hoursBefore >= 24) {
    return { refundAmount: 100, shouldRefundDeposit: true, message: "بازگشت کامل ودیعه" };
  } else if (hoursBefore >= 6) {
    return { refundAmount: 50, shouldRefundDeposit: true, message: "بازگشت 50% ودیعه" };
  } else {
    return { refundAmount: 0, shouldRefundDeposit: false, message: "ودیعه غیرقابل بازگشت — لغو کمتر از 6 ساعت" };
  }
}
