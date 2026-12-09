// ─── SPECIALIST BOOKING PERMISSION SYSTEM — PHASE 1 ───────────────────────
// New Specialist, Verified Specialist, Trusted Specialist levels.
// Does NOT replace Trust Score — sits on top.

import { isIdentityApproved } from "@/core/trust/qualification";
import { MIN_COMPLETION_FOR_BOOKING_TIER } from "@/core/specialist/profileCompletion";

export type PermissionLevel = "new" | "verified" | "trusted";

/**
 * Minimum marketplace trust score for the `verified` tier.
 *
 * Exported (rather than left as the literal `60` inline below) because the
 * capability layer renders this bar as a structured prerequisite — "trust 45/60"
 * — and a second copy of the number would drift the moment the ladder moves.
 */
export const MIN_TRUST_SCORE_FOR_VERIFIED_TIER = 60;

export interface PermissionCheck {
  level: PermissionLevel;
  canEnableBooking: boolean;
  canDirectBooking: boolean;
  canApprovalBooking: boolean;
  reason?: string;
  badgeLabelFa: string;
}

export interface SpecialistForPermission {
  verificationStatus: string; // raw specialist_profiles value — normalized by isIdentityApproved()
  trustScore: number;
  completedJobs: number;
  totalReviews: number;
  rating: number;
  responseTimeMinutes?: number | null;
  noShowCount?: number;
  cancelledBySpecialist?: number;
  isAvailable: boolean;
  profileCompletionScore?: number;
}

export function getSpecialistPermissionLevel(spec: SpecialistForPermission): PermissionCheck {
  const trustScore = Number(spec.trustScore || 0);
  const completedJobs = spec.completedJobs || 0;
  const rating = Number(spec.rating || 0);
  const noShow = spec.noShowCount || 0;
  const cancelled = spec.cancelledBySpecialist || 0;

  // Trusted Specialist: high trust, successful projects, good rating, no no-show
  if (
    isIdentityApproved(spec.verificationStatus) &&
    trustScore >= 75 &&
    completedJobs >= 10 &&
    rating >= 4.0 &&
    noShow === 0 &&
    cancelled <= 1
  ) {
    // Check for 90+ for top trusted
    if (trustScore >= 90 && completedJobs >= 20 && rating >= 4.5) {
      return {
        level: "trusted",
        canEnableBooking: true,
        canDirectBooking: true,
        canApprovalBooking: true,
        badgeLabelFa: "متخصص قابل اعتماد عالی — رزرو مستقیم",
      };
    }
    return {
      level: "trusted",
      canEnableBooking: true,
      canDirectBooking: true,
      canApprovalBooking: true,
      badgeLabelFa: "متخصص قابل اعتماد — رزرو مستقیم",
    };
  }

  // Verified Specialist: identity verified, profile complete, min trust, no violations
  //
  // A MISSING completion score now fails closed (`?? 0`). It used to default to
  // `|| 70`, which silently satisfied the ≥60 bar — combined with both call
  // sites passing a hard-coded 70, the completion requirement was decorative.
  // The score is resolved server-side by `./permissionContext`.
  if (
    isIdentityApproved(spec.verificationStatus) &&
    trustScore >= MIN_TRUST_SCORE_FOR_VERIFIED_TIER &&
    (spec.profileCompletionScore ?? 0) >= MIN_COMPLETION_FOR_BOOKING_TIER
  ) {
    return {
      level: "verified",
      canEnableBooking: true,
      canDirectBooking: false, // Verified can enable booking but direct limited to approval unless trusted
      canApprovalBooking: true,
      badgeLabelFa: "متخصص تایید شده — رزرو با تایید",
    };
  }

  // New Specialist: only project requests, direct limited/off
  return {
    level: "new",
    canEnableBooking: false,
    canDirectBooking: false,
    canApprovalBooking: false,
    reason: "متخصص جدید: ابتدا باید احراز هویت، تکمیل پروفایل، حداقل Trust Score 60 و بدون No Show داشته باشید",
    badgeLabelFa: "متخصص جدید — فقط درخواست پروژه",
  };
}

export function canSpecialistEnableDirectBooking(permission: PermissionCheck): { allowed: boolean; message?: string } {
  if (permission.canDirectBooking) return { allowed: true };
  if (permission.level === "verified") {
    return { allowed: false, message: "متخصص تایید شده فقط می‌تواند رزرو با تایید فعال کند — برای رزرو مستقیم به سطح Trusted نیاز دارید (Trust Score بالا، 10+ پروژه موفق، بدون No Show)" };
  }
  return { allowed: false, message: permission.reason || "متخصص جدید نمی‌تواند رزرو مستقیم فعال کند" };
}
