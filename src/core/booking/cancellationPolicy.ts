// ─── CANCELLATION & NO SHOW POLICY — PRODUCTION HARDENED ──────────────────

export interface CancellationPolicy {
  hoursBefore: number;
  feePercentage: number; // 0-100 fee kept
  description?: string;
}

// Default policies (can be overridden by specialist)
export const DEFAULT_CUSTOMER_POLICIES: CancellationPolicy[] = [
  { hoursBefore: 24, feePercentage: 0, description: "بیش از 24 ساعت: بازگشت کامل وجه" },
  { hoursBefore: 6, feePercentage: 50, description: "6 تا 24 ساعت: بازگشت 50% وجه" },
  { hoursBefore: 0, feePercentage: 80, description: "کمتر از 6 ساعت: بازگشت 20% وجه (80% جریمه)" },
];

export const DEFAULT_SPECIALIST_POLICIES = {
  firstWarning: 1,
  reliabilityImpact: 10, // reduce reliability by 10 points per specialist cancellation
  limitThreshold: 3, // after 3 cancellations, limit booking
  blockThreshold: 5, // after 5, block booking creation temporarily
};

export function calculateRefundAmount(
  originalPrice: number,
  bookingDate: string, // YYYY-MM-DD
  startTime: string, // HH:MM
  policies: CancellationPolicy[] = DEFAULT_CUSTOMER_POLICIES
): { refundAmount: number; feeAmount: number; feePercentage: number; policy: CancellationPolicy } {
  const bookingDateTime = new Date(`${bookingDate}T${startTime}:00`);
  const now = new Date();
  const hoursDiff = (bookingDateTime.getTime() - now.getTime()) / (1000 * 60 * 60);

  // Sort policies by hoursBefore descending
  const sorted = [...policies].sort((a, b) => b.hoursBefore - a.hoursBefore);
  let applicable = sorted[sorted.length - 1]; // default to most strict
  for (const p of sorted) {
    if (hoursDiff >= p.hoursBefore) {
      applicable = p;
      break;
    }
  }

  const feeAmount = Math.round((originalPrice * applicable.feePercentage) / 100);
  const refundAmount = originalPrice - feeAmount;

  return {
    refundAmount,
    feeAmount,
    feePercentage: applicable.feePercentage,
    policy: applicable,
  };
}

export function shouldLimitSpecialistAfterCancellation(
  cancelledBySpecialistCount: number
): { limited: boolean; blocked: boolean; message?: string } {
  if (cancelledBySpecialistCount >= DEFAULT_SPECIALIST_POLICIES.blockThreshold) {
    return { limited: true, blocked: true, message: "به دلیل لغوهای مکرر، قابلیت رزرو شما به طور موقت محدود شده است" };
  }
  if (cancelledBySpecialistCount >= DEFAULT_SPECIALIST_POLICIES.limitThreshold) {
    return { limited: true, blocked: false, message: "لغوهای مکرر — ظرفیت روزانه شما کاهش یافت" };
  }
  return { limited: false, blocked: false };
}

// No Show handling
export interface NoShowResult {
  shouldRefund: boolean;
  refundPercentage: number;
  reliabilityImpact: number;
  shouldDispute: boolean;
}

export function handleNoShow(isSpecialistNoShow: boolean): NoShowResult {
  if (isSpecialistNoShow) {
    // Specialist didn't show — full refund to customer, heavy reliability impact
    return {
      shouldRefund: true,
      refundPercentage: 100,
      reliabilityImpact: 15,
      shouldDispute: true,
    };
  } else {
    // Customer no-show — partial refund, no reliability impact on specialist
    return {
      shouldRefund: false,
      refundPercentage: 0,
      reliabilityImpact: 0,
      shouldDispute: false,
    };
  }
}
