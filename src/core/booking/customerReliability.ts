// ─── CUSTOMER RELIABILITY SCORE — PHASE 4 ───────────────────────────────────
// Protects specialists from problematic customers. Parallel to specialist reliability.

export interface CustomerStats {
  totalBookings: number;
  completedBookings: number;
  cancelledByCustomer: number;
  noShowCount: number;
  fakeBookingsCount?: number;
  totalSpent?: number;
  avgRating?: number;
  totalReviews?: number;
  activeBookingsCount?: number;
}

export interface CustomerReliabilityResult {
  reliabilityScore: number; // 0-100
  trustLevel: "trusted" | "reliable" | "normal" | "limited" | "blocked";
  trustLabelFa: string;
  completionRate: number;
  cancellationRate: number;
  noShowRate: number;
}

export function calculateCustomerReliability(stats: CustomerStats): CustomerReliabilityResult {
  const {
    totalBookings,
    completedBookings,
    cancelledByCustomer,
    noShowCount,
    fakeBookingsCount = 0,
  } = stats;

  if (totalBookings === 0) {
    return {
      reliabilityScore: 85, // new customer default fairly high
      trustLevel: "normal",
      trustLabelFa: "مشتری جدید",
      completionRate: 100,
      cancellationRate: 0,
      noShowRate: 0,
    };
  }

  const completionRate = Math.round((completedBookings / totalBookings) * 100);
  const cancellationRate = Math.round((cancelledByCustomer / totalBookings) * 100);
  const noShowRate = Math.round((noShowCount / totalBookings) * 100);
  const fakeRate = Math.round((fakeBookingsCount / totalBookings) * 100);

  // Base 100, subtract penalties
  let score = 100;
  score -= cancellationRate * 0.8; // each % cancellation -0.8
  score -= noShowRate * 2; // heavy penalty for no-show
  score -= fakeRate * 3; // very heavy for fake
  score -= (totalBookings - completedBookings - cancelledByCustomer) * 1; // incomplete

  score = Math.max(0, Math.min(100, Math.round(score)));

  let trustLevel: "trusted" | "reliable" | "normal" | "limited" | "blocked" = "normal";
  let trustLabelFa = "معمولی";

  if (score >= 90) {
    trustLevel = "trusted";
    trustLabelFa = "مشتری قابل اعتماد عالی";
  } else if (score >= 75) {
    trustLevel = "reliable";
    trustLabelFa = "مشتری قابل اعتماد";
  } else if (score >= 50) {
    trustLevel = "normal";
    trustLabelFa = "مشتری معمولی";
  } else if (score >= 25) {
    trustLevel = "limited";
    trustLabelFa = "مشتری پرریسک — نیاز به ودیعه";
  } else {
    trustLevel = "blocked";
    trustLabelFa = "مشتری مسدود — بررسی بیشتر";
  }

  return {
    reliabilityScore: score,
    trustLevel,
    trustLabelFa,
    completionRate,
    cancellationRate,
    noShowRate,
  };
}

export function shouldRequireDepositForCustomer(customerScore: number): boolean {
  return customerScore < 50; // Low reliability => mandatory deposit
}

export function getCustomerBookingLimit(customerScore: number): number {
  if (customerScore < 25) return 1; // blocked level — max 1
  if (customerScore < 50) return 2; // limited — max 2
  if (customerScore < 75) return 3; // normal — max 3
  return 5; // trusted/reliable — max 5
}

export function shouldBlockCustomer(customerStats: CustomerStats): { blocked: boolean; reason?: string } {
  if (customerStats.fakeBookingsCount && customerStats.fakeBookingsCount >= 3) {
    return { blocked: true, reason: "3 رزرو جعلی — حساب مسدود" };
  }
  if (customerStats.noShowCount >= 5) {
    return { blocked: true, reason: "5 No Show — حساب نیاز به بررسی" };
  }
  if (customerStats.cancelledByCustomer >= 10) {
    return { blocked: true, reason: "10 لغو مکرر — حساب محدود" };
  }
  return { blocked: false };
}
