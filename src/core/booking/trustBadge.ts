// ─── TRUST BADGE INTEGRATION — PHASE 6 ──────────────────────────────────────
// Ready for Marketplace: profile, widget, search ranking.

import { deriveIdentityState, isIdentityApproved } from "@/core/trust/qualification";

export type BadgeType =
  | "verified_identity"
  | "successful_projects"
  | "fast_response"
  | "high_satisfaction"
  | "no_recent_cancellation"
  | "trusted_booking"
  | "reliable_booking"
  | "top_rated";

export interface TrustBadge {
  type: BadgeType;
  label: string;
  labelFa: string;
  icon?: string;
  isEarned: boolean;
  earnedAt?: Date;
  metadata?: Record<string, any>;
}

export interface SpecialistForBadge {
  verificationStatus: string;
  completedJobs: number;
  totalReviews: number;
  rating: number;
  responseTimeMinutes?: number | null;
  trustScore: number;
  cancelledJobs?: number;
  bookingReliabilityScore?: number;
  noShowCount?: number;
  lastCancellationAt?: Date | null;
}

export function generateTrustBadges(spec: SpecialistForBadge): TrustBadge[] {
  const badges: TrustBadge[] = [];

  // Verified Identity
  badges.push({
    type: "verified_identity",
    label: "Verified Identity",
    labelFa: "تایید هویت",
    icon: "shield-check",
    isEarned: isIdentityApproved(spec.verificationStatus),
    // Normalized identity state, NOT the raw column value: the badge is consumed
    // by the marketplace UI and by logging, and echoing the legacy "verified"
    // spelling here would invite the next consumer to branch on it and re-split
    // the vocabulary this module was just unified around. `identityState` is
    // always one of the strict IdentityState values ("approved" for both
    // historical spellings).
    metadata: {
      identityState: deriveIdentityState(spec.verificationStatus),
    },
  });

  // Successful Projects
  const successfulProjectsEarned = spec.completedJobs >= 10;
  badges.push({
    type: "successful_projects",
    label: `${spec.completedJobs} Successful Projects`,
    labelFa: `${spec.completedJobs} پروژه موفق`,
    icon: "briefcase",
    isEarned: successfulProjectsEarned,
    metadata: { completedJobs: spec.completedJobs },
  });

  // Fast Response
  const fastResponse = spec.responseTimeMinutes != null && spec.responseTimeMinutes <= 60;
  badges.push({
    type: "fast_response",
    label: "Fast Response",
    labelFa: "پاسخ سریع",
    icon: "clock",
    isEarned: fastResponse,
    metadata: { responseTimeMinutes: spec.responseTimeMinutes },
  });

  // High Satisfaction
  const highSatisfaction = spec.rating >= 4.5 && spec.totalReviews >= 5;
  badges.push({
    type: "high_satisfaction",
    label: "High Satisfaction",
    labelFa: "رضایت مشتری بالا",
    icon: "star",
    isEarned: highSatisfaction,
    metadata: { rating: spec.rating, totalReviews: spec.totalReviews },
  });

  // No Recent Cancellation
  const noRecentCancellation = (spec.cancelledJobs || 0) <= 2;
  badges.push({
    type: "no_recent_cancellation",
    label: "No Recent Cancellation",
    labelFa: "بدون لغو اخیر",
    icon: "check-circle",
    isEarned: noRecentCancellation,
    metadata: { cancelledJobs: spec.cancelledJobs },
  });

  // Trusted Booking (reliability >=90)
  const trustedBooking = (spec.bookingReliabilityScore || 0) >= 90 && (spec.noShowCount || 0) === 0;
  badges.push({
    type: "trusted_booking",
    label: "Trusted Booking Specialist",
    labelFa: "متخصص قابل اعتماد عالی",
    icon: "award",
    isEarned: trustedBooking,
    metadata: { reliabilityScore: spec.bookingReliabilityScore, noShowCount: spec.noShowCount },
  });

  // Reliable Booking (75+)
  const reliableBooking = (spec.bookingReliabilityScore || 0) >= 75;
  badges.push({
    type: "reliable_booking",
    label: "Reliable Booking",
    labelFa: "رزرو قابل اعتماد",
    icon: "shield",
    isEarned: reliableBooking,
    metadata: { reliabilityScore: spec.bookingReliabilityScore },
  });

  // Top Rated
  const topRated = spec.rating >= 4.8 && spec.totalReviews >= 10;
  badges.push({
    type: "top_rated",
    label: "Top Rated",
    labelFa: "دارای بالاترین امتیاز",
    icon: "trophy",
    isEarned: topRated,
    metadata: { rating: spec.rating, totalReviews: spec.totalReviews },
  });

  return badges;
}

export function getEarnedBadges(spec: SpecialistForBadge): TrustBadge[] {
  return generateTrustBadges(spec).filter(b => b.isEarned);
}

export function generateBadgeSummary(spec: SpecialistForBadge): string {
  const earned = getEarnedBadges(spec);
  if (earned.length === 0) return "متخصص جدید";
  const labels = earned.map(b => b.labelFa).slice(0, 3).join("، ");
  return `✓ ${labels}`;
}

// For search ranking boost
export function getRankingBoostFromBadges(badges: TrustBadge[]): number {
  let boost = 0;
  for (const badge of badges) {
    if (!badge.isEarned) continue;
    switch (badge.type) {
      case "trusted_booking": boost += 20; break;
      case "reliable_booking": boost += 10; break;
      case "top_rated": boost += 15; break;
      case "verified_identity": boost += 5; break;
      case "fast_response": boost += 5; break;
      case "high_satisfaction": boost += 10; break;
      case "successful_projects": boost += 5; break;
      case "no_recent_cancellation": boost += 5; break;
    }
  }
  return Math.min(boost, 50); // max 50% boost
}
