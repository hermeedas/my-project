// ─── BOOKING RISK ENGINE — PHASE 5 ──────────────────────────────────────────
// Assesses risk before confirming booking, based on customer and specialist risk.

import type { BookingStats } from "./bookingReliability";
import type { CustomerStats } from "./customerReliability";

export type RiskLevel = "LOW" | "MEDIUM" | "HIGH";

export interface RiskAssessment {
  customerRiskScore: number; // 0-100, higher = riskier
  specialistRiskScore: number; // 0-100
  overallRiskScore: number; // 0-100
  overallRiskLevel: RiskLevel;
  customerReasons: string[];
  specialistReasons: string[];
  actionTaken: "allow" | "require_approval" | "require_deposit" | "limit" | "block";
  messageFa: string;
}

export function assessBookingRisk(
  customerStats: CustomerStats | null,
  specialistStats: BookingStats | null
): RiskAssessment {
  const customerReasons: string[] = [];
  const specialistReasons: string[] = [];

  let customerRiskScore = 0;
  let specialistRiskScore = 0;

  // ── Customer Risk ───────────────────────────────────────────────────────
  if (!customerStats || customerStats.totalBookings === 0) {
    customerRiskScore = 20; // new customer slight risk
    customerReasons.push("مشتری جدید");
  } else {
    const cancelRate = (customerStats.cancelledByCustomer / customerStats.totalBookings) * 100;
    const noShowRate = (customerStats.noShowCount / customerStats.totalBookings) * 100;
    const fakeRate = ((customerStats.fakeBookingsCount || 0) / customerStats.totalBookings) * 100;

    if (cancelRate > 30) {
      customerRiskScore += 30;
      customerReasons.push(`نرخ لغو بالا: ${Math.round(cancelRate)}%`);
    } else if (cancelRate > 15) {
      customerRiskScore += 15;
      customerReasons.push(`لغوهای مکرر: ${Math.round(cancelRate)}%`);
    }

    if (noShowRate > 20) {
      customerRiskScore += 40;
      customerReasons.push(`No Show زیاد: ${Math.round(noShowRate)}%`);
    } else if (noShowRate > 5) {
      customerRiskScore += 20;
      customerReasons.push(`No Show: ${Math.round(noShowRate)}%`);
    }

    if (fakeRate > 0) {
      customerRiskScore += 50;
      customerReasons.push(`رزرو جعلی: ${fakeRate}%`);
    }

    if (customerStats.activeBookingsCount && customerStats.activeBookingsCount >= 5) {
      customerRiskScore += 20;
      customerReasons.push(`رزروهای فعال زیاد: ${customerStats.activeBookingsCount}`);
    }
  }

  // ── Specialist Risk ─────────────────────────────────────────────────────
  if (!specialistStats || specialistStats.totalBookings === 0) {
    specialistRiskScore = 10; // new specialist low risk
  } else {
    const cancelRate = (specialistStats.cancelledBySpecialist / specialistStats.totalBookings) * 100;
    const noShowRate = (specialistStats.noShowCount / specialistStats.totalBookings) * 100;
    const completionRate = (specialistStats.completedBookings / specialistStats.totalBookings) * 100;

    if (cancelRate > 20) {
      specialistRiskScore += 30;
      specialistReasons.push(`لغو توسط متخصص بالا: ${Math.round(cancelRate)}%`);
    }
    if (noShowRate > 10) {
      specialistRiskScore += 40;
      specialistReasons.push(`عدم حضور متخصص: ${Math.round(noShowRate)}%`);
    }
    if (completionRate < 70) {
      specialistRiskScore += 20;
      specialistReasons.push(`درصد تکمیل پایین: ${Math.round(completionRate)}%`);
    }
    if (specialistStats.avgResponseMinutes > 120) {
      specialistRiskScore += 10;
      specialistReasons.push(`پاسخگویی کند: ${specialistStats.avgResponseMinutes} دقیقه`);
    }
  }

  const overallRiskScore = Math.round((customerRiskScore * 0.6) + (specialistRiskScore * 0.4));

  let overallRiskLevel: RiskLevel = "LOW";
  let actionTaken: RiskAssessment["actionTaken"] = "allow";
  let messageFa = "رزرو عادی — ریسک پایین";

  if (overallRiskScore >= 60) {
    overallRiskLevel = "HIGH";
    actionTaken = "block";
    messageFa = "ریسک بالا — رزرو محدود یا نیاز به بررسی توسط پشتیبانی";
  } else if (overallRiskScore >= 35) {
    overallRiskLevel = "MEDIUM";
    // For medium risk, require approval and possibly deposit
    if (customerRiskScore > specialistRiskScore) {
      actionTaken = "require_deposit";
      messageFa = "ریسک متوسط — نیاز به ودیعه و تایید متخصص";
    } else {
      actionTaken = "require_approval";
      messageFa = "ریسک متوسط — نیاز به تایید متخصص";
    }
  } else {
    overallRiskLevel = "LOW";
    actionTaken = "allow";
    messageFa = "ریسک پایین — رزرو عادی";
  }

  return {
    customerRiskScore: Math.min(100, customerRiskScore),
    specialistRiskScore: Math.min(100, specialistRiskScore),
    overallRiskScore: Math.min(100, overallRiskScore),
    overallRiskLevel,
    customerReasons,
    specialistReasons,
    actionTaken,
    messageFa,
  };
}
