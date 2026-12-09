// ─── BOOKING RELIABILITY SCORE — PRODUCTION HARDENED TRUST ENGINE ─────────
// Calculates trust and reliability for booking system.
// Based on: successful bookings, completion %, specialist/client cancellations,
// No Show, delay in service start, customer rating, response speed.
// Does NOT damage main trustScore — separate Booking Reliability Score.

export interface BookingStats {
  totalBookings: number;
  completedBookings: number;
  cancelledBySpecialist: number;
  cancelledByClient: number;
  noShowCount: number;
  delayedStartCount?: number;
  avgResponseMinutes: number; // lower is better
  rating?: number; // 0-5 customer rating for bookings
  avgRating?: number;
  totalReviews?: number;
}

export interface ReliabilityScores {
  completionRate: number; // 0-100
  onTimeRate: number; // 0-100
  responseRate: number; // 0-100
  ratingScore: number; // 0-100
  delayRate: number; // 0-100 (inverse of delay)
  reliabilityScore: number; // 0-100 weighted
  trustLevel: "trusted" | "reliable" | "normal" | "limited";
  trustLabelFa: string;
}

export function calculateReliability(stats: BookingStats): ReliabilityScores {
  const {
    totalBookings,
    completedBookings,
    cancelledBySpecialist,
    cancelledByClient,
    noShowCount,
    delayedStartCount = 0,
    avgResponseMinutes,
    rating,
    avgRating,
  } = stats;

  const effectiveRating = rating ?? avgRating ?? 0;

  if (totalBookings === 0) {
    return {
      completionRate: 100,
      onTimeRate: 100,
      responseRate: 100,
      ratingScore: effectiveRating ? (effectiveRating / 5) * 100 : 80,
      delayRate: 100,
      reliabilityScore: 80, // default for new specialists
      trustLevel: "normal",
      trustLabelFa: "معمولی - جدید",
    };
  }

  const completionRate = Math.round((completedBookings / totalBookings) * 100);
  const onTimeRate = Math.max(0, 100 - ((cancelledBySpecialist + noShowCount) / totalBookings) * 100);
  
  // responseRate: <15 min = 100, <30 = 90, <60 = 75, <120 = 50, <240 = 25, >240 = 10
  let responseRate = 100;
  if (avgResponseMinutes > 15) responseRate = 90;
  if (avgResponseMinutes > 30) responseRate = 75;
  if (avgResponseMinutes > 60) responseRate = 50;
  if (avgResponseMinutes > 120) responseRate = 25;
  if (avgResponseMinutes > 240) responseRate = 10;

  const ratingScore = Math.round((effectiveRating / 5) * 100);
  const delayRate = Math.max(0, 100 - (delayedStartCount / totalBookings) * 100 * 1.5);

  // Weighted formula (hardened):
  // 35% completion + 20% onTime + 15% response + 15% rating + 10% noShow inverse + 5% delay inverse
  const noShowInverse = Math.max(0, 100 - (noShowCount / totalBookings) * 100 * 2);
  const reliabilityScore = Math.round(
    0.35 * completionRate +
    0.20 * onTimeRate +
    0.15 * responseRate +
    0.15 * (ratingScore || 70) +
    0.10 * noShowInverse +
    0.05 * delayRate
  );

  const { level, labelFa } = getTrustLevel(reliabilityScore);

  return {
    completionRate: Math.min(100, Math.max(0, completionRate)),
    onTimeRate: Math.min(100, Math.max(0, Math.round(onTimeRate))),
    responseRate,
    ratingScore: ratingScore || 70,
    delayRate: Math.round(delayRate),
    reliabilityScore: Math.min(100, Math.max(0, reliabilityScore)),
    trustLevel: level,
    trustLabelFa: labelFa,
  };
}

export type TrustLevel = "trusted" | "reliable" | "normal" | "limited";

export function getTrustLevel(score: number): { level: TrustLevel; label: string; labelFa: string } {
  if (score >= 90) return { level: "trusted", label: "Trusted Booking Specialist", labelFa: "متخصص قابل اعتماد عالی" };
  if (score >= 75) return { level: "reliable", label: "Reliable", labelFa: "قابل اعتماد" };
  if (score >= 50) return { level: "normal", label: "Normal", labelFa: "معمولی" };
  return { level: "limited", label: "Limited Booking", labelFa: "رزرو محدود" };
}

export function getReliabilityBadge(score: number): { label: string; color: string; level: TrustLevel } {
  const { level, labelFa } = getTrustLevel(score);
  const colorMap: Record<TrustLevel, string> = {
    trusted: "green",
    reliable: "blue",
    normal: "yellow",
    limited: "red",
  };
  return { label: labelFa, color: colorMap[level], level };
}

export function shouldLimitBooking(score: number): boolean {
  return score < 50; // Limited Booking if <50 (was 40, hardened to 50)
}

export function calculateDailyCapacityAdjustment(baseCapacity: number, reliabilityScore: number): number {
  if (reliabilityScore < 50) return Math.max(1, Math.floor(baseCapacity * 0.5)); // Limited
  if (reliabilityScore < 75) return Math.max(2, Math.floor(baseCapacity * 0.75)); // Normal
  if (reliabilityScore >= 90) return Math.min(baseCapacity + 2, baseCapacity * 1.2); // Trusted bonus
  return baseCapacity;
}

// Anti-abuse: check active bookings limit per customer (max 5 active)
export function checkCustomerActiveBookingLimit(activeCount: number, maxActive: number = 5): { allowed: boolean; message?: string } {
  if (activeCount >= maxActive) {
    return { allowed: false, message: `شما حداکثر ${maxActive} رزرو فعال همزمان می‌توانید داشته باشید` };
  }
  return { allowed: true };
}

// Detect abnormal behavior: too many bookings in short time (spam)
export function detectSpamBooking(recentBookingsCount: number, windowHours: number = 1, threshold: number = 3): { isSpam: boolean; message?: string } {
  if (recentBookingsCount >= threshold) {
    return { isSpam: true, message: `رفتار غیرعادی: ${recentBookingsCount} رزرو در ${windowHours} ساعت اخیر — لطفا کمی صبر کنید` };
  }
  return { isSpam: false };
}
