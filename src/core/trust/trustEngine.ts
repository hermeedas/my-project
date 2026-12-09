// ─── KARIXO UNIFIED TRUST ENGINE — SERVER-SIDE, DETERMINISTIC, EXPLAINABLE ─
// Calculates Trust Score 0-100 from many factors, avoids double-counting.
// All decisions server-side, no client-controlled score.

import { isIdentityApproved } from "./identityStatus";

export interface TrustFactors {
  // Base
  verificationLevel: "BASIC" | "VERIFIED" | "PROFESSIONALLY_VERIFIED" | "TRUSTED";
  verificationStatus: string;
  profileCompletionScore: number; // 0-100
  accountAgeDays: number;

  // Project/Booking history
  completedJobs: number;
  completedBookings: number;
  totalJobs: number; // completed + cancelled + ...

  // Rates
  completionRate: number; // 0-100
  cancellationRate: number; // 0-100
  noShowRate: number; // 0-100
  delayedStartRate: number; // 0-100

  // Performance
  avgResponseMinutes: number;
  avgRating: number; // 0-5
  totalReviews: number;
  customerSatisfaction: number; // 0-100 from rating

  // Booking reliability
  bookingReliabilityScore: number; // 0-100

  // Dispute
  disputeCount: number;
  disputeFaultRate: number; // % where specialist at fault

  // Payment reliability
  paymentReliability: number; // 0-100, e.g. refund rate, chargeback

  // Recent activity
  recentCancellations: number; // last 30 days
  recentNoShows: number;
}

export interface TrustCalculation {
  score: number; // 0-100
  level: "NEW" | "NORMAL" | "RELIABLE" | "TRUSTED" | "LIMITED" | "SUSPENDED";
  labelFa: string;
  factors: Record<string, { value: number; weight: number; contribution: number; descriptionFa: string }>;
  explanationFa: string[];
}

const WEIGHTS = {
  verification: 15,
  profileCompletion: 5,
  accountAge: 5,
  completionRate: 20,
  cancellation: 10,
  noShow: 15,
  delayedStart: 5,
  responseTime: 5,
  rating: 10,
  bookingReliability: 5,
  dispute: 5,
};

export function calculateTrustScore(f: TrustFactors): TrustCalculation {
  const factors: TrustCalculation["factors"] = {};
  let totalScore = 0;
  const explanations: string[] = [];

  // 1. Verification Level (15)
  let verificationScore = 0;
  switch (f.verificationLevel) {
    case "TRUSTED": verificationScore = 100; break;
    case "PROFESSIONALLY_VERIFIED": verificationScore = 85; break;
    case "VERIFIED": verificationScore = 70; break;
    case "BASIC": verificationScore = 40; break;
  }
  if (!isIdentityApproved(f.verificationStatus)) {
    verificationScore = Math.min(verificationScore, 50);
  }
  factors["verification"] = {
    value: verificationScore,
    weight: WEIGHTS.verification,
    contribution: (verificationScore * WEIGHTS.verification) / 100,
    descriptionFa: `سطح احراز هویت: ${f.verificationLevel}`,
  };
  totalScore += factors["verification"].contribution;

  // 2. Profile Completion (5)
  const profileScore = Math.min(100, f.profileCompletionScore);
  factors["profileCompletion"] = {
    value: profileScore,
    weight: WEIGHTS.profileCompletion,
    contribution: (profileScore * WEIGHTS.profileCompletion) / 100,
    descriptionFa: `تکمیل پروفایل: ${profileScore}%`,
  };
  totalScore += factors["profileCompletion"].contribution;

  // 3. Account Age (5) — max 100 after 365 days
  const ageScore = Math.min(100, (f.accountAgeDays / 365) * 100);
  factors["accountAge"] = {
    value: Math.round(ageScore),
    weight: WEIGHTS.accountAge,
    contribution: (ageScore * WEIGHTS.accountAge) / 100,
    descriptionFa: `سابقه حساب: ${f.accountAgeDays} روز`,
  };
  totalScore += factors["accountAge"].contribution;

  // 4. Completion Rate (20) — avoid double-counting with bookingReliability
  const completionScore = Math.min(100, f.completionRate);
  factors["completionRate"] = {
    value: completionScore,
    weight: WEIGHTS.completionRate,
    contribution: (completionScore * WEIGHTS.completionRate) / 100,
    descriptionFa: `نرخ تکمیل: ${f.completionRate}%`,
  };
  totalScore += factors["completionRate"].contribution;
  if (f.completionRate >= 90) explanations.push("نرخ تکمیل بالا — امتیاز افزایش یافت");
  if (f.completionRate < 70) explanations.push("نرخ تکمیل پایین — نیاز به بهبود");

  // 5. Cancellation Rate (10) — inverse
  const cancellationScore = Math.max(0, 100 - f.cancellationRate * 2);
  factors["cancellation"] = {
    value: Math.round(cancellationScore),
    weight: WEIGHTS.cancellation,
    contribution: (cancellationScore * WEIGHTS.cancellation) / 100,
    descriptionFa: `نرخ لغو: ${f.cancellationRate}%`,
  };
  totalScore += factors["cancellation"].contribution;
  if (f.cancellationRate > 20) explanations.push("لغوهای مکرر — امتیاز کاهش یافت");
  if (f.recentCancellations > 2) explanations.push(`لغو اخیر: ${f.recentCancellations} مورد در 30 روز اخیر`);

  // 6. No Show Rate (15) — heavy penalty
  const noShowScore = Math.max(0, 100 - f.noShowRate * 5);
  factors["noShow"] = {
    value: Math.round(noShowScore),
    weight: WEIGHTS.noShow,
    contribution: (noShowScore * WEIGHTS.noShow) / 100,
    descriptionFa: `عدم حضور: ${f.noShowRate}%`,
  };
  totalScore += factors["noShow"].contribution;
  if (f.noShowRate > 0) explanations.push("عدم حضور ثبت شده — تاثیر منفی بر اعتماد");

  // 7. Delayed Start (5)
  const delayedScore = Math.max(0, 100 - f.delayedStartRate * 2);
  factors["delayedStart"] = {
    value: Math.round(delayedScore),
    weight: WEIGHTS.delayedStart,
    contribution: (delayedScore * WEIGHTS.delayedStart) / 100,
    descriptionFa: `تاخیر شروع: ${f.delayedStartRate}%`,
  };
  totalScore += factors["delayedStart"].contribution;

  // 8. Response Time (5)
  let responseScore = 100;
  if (f.avgResponseMinutes > 15) responseScore = 90;
  if (f.avgResponseMinutes > 30) responseScore = 75;
  if (f.avgResponseMinutes > 60) responseScore = 50;
  if (f.avgResponseMinutes > 120) responseScore = 25;
  if (f.avgResponseMinutes > 240) responseScore = 10;
  factors["responseTime"] = {
    value: responseScore,
    weight: WEIGHTS.responseTime,
    contribution: (responseScore * WEIGHTS.responseTime) / 100,
    descriptionFa: `میانگین پاسخگویی: ${f.avgResponseMinutes} دقیقه`,
  };
  totalScore += factors["responseTime"].contribution;
  if (responseScore < 50) explanations.push("پاسخگویی کند — نیاز به بهبود");

  // 9. Rating / Customer Satisfaction (10)
  const ratingScore = (f.avgRating / 5) * 100;
  const satisfactionScore = f.customerSatisfaction || ratingScore;
  factors["rating"] = {
    value: Math.round(ratingScore),
    weight: WEIGHTS.rating,
    contribution: (ratingScore * WEIGHTS.rating) / 100,
    descriptionFa: `امتیاز مشتریان: ${f.avgRating.toFixed(1)} از 5 (${f.totalReviews} نظر)`,
  };
  totalScore += factors["rating"].contribution;
  if (f.avgRating >= 4.5 && f.totalReviews >= 5) explanations.push("رضایت مشتری بالا — امتیاز افزایش یافت");

  // 10. Booking Reliability (5) — to avoid double-counting, we use it as small weight, not duplicate completion
  const bookingRelScore = f.bookingReliabilityScore || 70;
  factors["bookingReliability"] = {
    value: bookingRelScore,
    weight: WEIGHTS.bookingReliability,
    contribution: (bookingRelScore * WEIGHTS.bookingReliability) / 100,
    descriptionFa: `قابلیت اطمینان رزرو: ${bookingRelScore}`,
  };
  totalScore += factors["bookingReliability"].contribution;

  // 11. Dispute (5)
  const disputeScore = Math.max(0, 100 - f.disputeCount * 20 - f.disputeFaultRate * 1);
  factors["dispute"] = {
    value: Math.round(disputeScore),
    weight: WEIGHTS.dispute,
    contribution: (disputeScore * WEIGHTS.dispute) / 100,
    descriptionFa: `اختلافات: ${f.disputeCount} مورد، تقصیر ${f.disputeFaultRate}%`,
  };
  totalScore += factors["dispute"].contribution;
  if (f.disputeCount > 0) explanations.push(`اختلاف ثبت شده: ${f.disputeCount} مورد`);

  totalScore = Math.round(Math.min(100, Math.max(0, totalScore)));

  // Determine level — configurable thresholds, but default:
  // NEW < 30? Actually NEW is for new accounts with low history
  let level: TrustCalculation["level"] = "NEW";
  let labelFa = "جدید";

  if (totalScore >= 90) {
    level = "TRUSTED";
    labelFa = "قابل اعتماد عالی";
  } else if (totalScore >= 75) {
    level = "RELIABLE";
    labelFa = "قابل اعتماد";
  } else if (totalScore >= 50) {
    level = "NORMAL";
    labelFa = "معمولی";
  } else if (totalScore >= 25) {
    level = "LIMITED";
    labelFa = "محدود";
  } else {
    level = "SUSPENDED";
    labelFa = "مسدود موقت";
  }

  // New account with low jobs should be NEW even if score medium
  if (f.totalJobs < 3 && totalScore < 75) {
    level = "NEW";
    labelFa = "جدید";
  }

  if (explanations.length === 0) explanations.push("سابقه شما در حال بررسی است — با تکمیل پروژه‌های موفق امتیاز افزایش می‌یابد");

  return {
    score: totalScore,
    level,
    labelFa,
    factors,
    explanationFa: explanations,
  };
}

// Configurable thresholds from system_settings
export function getTrustThresholdsFromSettings(settings: Record<string, any>): Record<string, number> {
  return {
    trusted: settings["trust.level_trusted_threshold"] || 90,
    reliable: settings["trust.level_reliable_threshold"] || 75,
    normal: settings["trust.level_normal_threshold"] || 50,
    limited: settings["trust.level_limited_threshold"] || 25,
  };
}
