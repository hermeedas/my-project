import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { specialistPrivateProfiles, specialistBookingStats, verificationEvents, reputationEvents, specialistTrustBadges, verificationDocuments } from "@/db/schema";
import { eq, desc } from "drizzle-orm";
import { requireCallerUser, getSpecialistProfileForUser } from "../../../_lib/slice";
import { calculateTrustScore } from "@/core/trust/trustEngine";
import { generateTrustBadges } from "@/core/booking/trustBadge";
import { resolveProfileCompletion } from "@/core/specialist/profileCompletion-db";
import { deriveIdentityState } from "@/core/trust/identityStatus";
import { latestEffectiveByType } from "@/core/trust/documentValidity";
import { computeVerificationLevel } from "../../../_lib/specialist";

// ─── SPECIALIST TRUST CENTER — SERVER-SIDE TRUST ──────────────────────────
// All calculations server-side, no client-controlled score.

export async function GET(req: NextRequest) {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;
  if (auth.callerUser.user.role !== "specialist") {
    return NextResponse.json({ error: "FORBIDDEN", message: "مخصوص متخصصین" }, { status: 403 });
  }

  const profile = await getSpecialistProfileForUser(auth.callerUser.user.id);
  if (!profile) return NextResponse.json({ error: "NOT_FOUND", message: "پروفایل یافت نشد" }, { status: 404 });

  const [[bookingStats], [privateState], documentRows] = await Promise.all([
    db.select().from(specialistBookingStats).where(eq(specialistBookingStats.specialistId, profile.id)).limit(1),
    db.select({ lastVerificationAt: specialistPrivateProfiles.lastVerificationAt }).from(specialistPrivateProfiles)
      .where(eq(specialistPrivateProfiles.specialistId, profile.id)).limit(1),
    db.select({
      documentType: verificationDocuments.documentType,
      status: verificationDocuments.status,
      submittedAt: verificationDocuments.submittedAt,
      createdAt: verificationDocuments.createdAt,
      expiresAt: verificationDocuments.expiresAt,
    }).from(verificationDocuments)
      .where(eq(verificationDocuments.specialistId, profile.id))
      .orderBy(desc(verificationDocuments.submittedAt), desc(verificationDocuments.createdAt)),
  ]);

  // Match /me/qualifications and capability gates: newest effective evidence
  // is authoritative, and an expired approval is not presented as current.
  const effectiveDocuments = latestEffectiveByType(documentRows);
  const verificationLevel = computeVerificationLevel({
    verificationStatus: profile.verificationStatus,
    nationalCardApproved: effectiveDocuments.national_card === "approved",
    selfieApproved: effectiveDocuments.selfie === "approved",
    licenseOrCertificateApproved:
      effectiveDocuments.license === "approved" || effectiveDocuments.certificate === "approved",
  });
  const trustVerificationLevel = verificationLevel.level === "professional"
    ? "PROFESSIONALLY_VERIFIED"
    : verificationLevel.level.toUpperCase() as "BASIC" | "VERIFIED";

  // Profile completion — the SAME 8-item score the profile endpoint returns and
  // the booking ladder gates on. This used to be a separate 5-factor formula
  // here (including the tautological `!!profile.userId`), so the trust page
  // showed a number that agreed with nothing else on the platform.
  const profileCompletionScore =
    (await resolveProfileCompletion(db, profile.id))?.score ?? 0;

  const accountAgeDays = Math.floor((Date.now() - new Date(profile.createdAt).getTime()) / (1000*60*60*24));

  // Trust factors
  const totalJobs = (profile.completedJobs || 0) + (profile.cancelledJobs || 0);
  const completionRate = totalJobs > 0 ? Math.round((profile.completedJobs / totalJobs) * 100) : 100;
  const cancellationRate = totalJobs > 0 ? Math.round(((profile.cancelledJobs || 0) / totalJobs) * 100) : 0;

  const trustCalc = calculateTrustScore({
    verificationLevel: trustVerificationLevel,
    verificationStatus: profile.verificationStatus,
    profileCompletionScore,
    accountAgeDays,
    completedJobs: profile.completedJobs || 0,
    completedBookings: bookingStats?.completedBookings || 0,
    totalJobs,
    completionRate,
    cancellationRate,
    noShowRate: bookingStats ? Math.round(((bookingStats.noShowCount || 0) / Math.max(1, bookingStats.totalBookings)) * 100) : 0,
    delayedStartRate: bookingStats ? Math.round(((bookingStats as any).delayedStartCount || 0) / Math.max(1, bookingStats.totalBookings) * 100) : 0,
    avgResponseMinutes: profile.responseTimeMinutes || 60,
    avgRating: Number(profile.rating || 0),
    totalReviews: profile.totalReviews || 0,
    customerSatisfaction: Number(profile.rating || 0) * 20,
    bookingReliabilityScore: bookingStats?.bookingReliabilityScore || 70,
    disputeCount: (bookingStats as any)?.disputeCount || 0,
    disputeFaultRate: 0,
    paymentReliability: 90,
    recentCancellations: 0,
    recentNoShows: bookingStats?.noShowCount || 0,
  });

  // Badges
  const badges = generateTrustBadges({
    verificationStatus: profile.verificationStatus,
    completedJobs: profile.completedJobs || 0,
    totalReviews: profile.totalReviews || 0,
    rating: Number(profile.rating || 0),
    responseTimeMinutes: profile.responseTimeMinutes,
    trustScore: trustCalc.score,
    cancelledJobs: profile.cancelledJobs || 0,
    bookingReliabilityScore: bookingStats?.bookingReliabilityScore || 0,
    noShowCount: bookingStats?.noShowCount || 0,
  });

  // Recent reputation events
  const recentEvents = await db.select().from(reputationEvents)
    .where(eq(reputationEvents.specialistId, profile.id))
    .orderBy(desc(reputationEvents.createdAt))
    .limit(20);

  // Verification events
  const verifEvents = await db.select().from(verificationEvents)
    .where(eq(verificationEvents.specialistId, profile.id))
    .orderBy(desc(verificationEvents.createdAt))
    .limit(10);

  return NextResponse.json({
    success: true,
    data: {
      trustScore: trustCalc.score,
      trustLevel: trustCalc.level,
      trustLabelFa: trustCalc.labelFa,
      verificationStatus: profile.verificationStatus,
      identityState: deriveIdentityState(profile.verificationStatus),
      identityDocuments: {
        nationalCard: effectiveDocuments.national_card ?? "not_submitted",
        selfie: effectiveDocuments.selfie ?? "not_submitted",
        license: effectiveDocuments.license ?? "not_submitted",
        certificate: effectiveDocuments.certificate ?? "not_submitted",
      },
      verificationLevel: trustVerificationLevel,
      verificationLevelLabel: verificationLevel.label,
      verificationLevelProgress: verificationLevel.progress,
      verificationRequirements: verificationLevel.requirements,
      profileCompletionScore,
      accountAgeDays,
      lastVerificationAt: privateState?.lastVerificationAt ?? null,
      badges: badges.map(b => ({
        type: b.type,
        labelFa: b.labelFa,
        isEarned: b.isEarned,
        earnedAt: null,
      })),
      stats: {
        completedJobs: profile.completedJobs || 0,
        completedBookings: bookingStats?.completedBookings || 0,
        totalReviews: profile.totalReviews || 0,
        rating: Number(profile.rating || 0),
        cancelledJobs: profile.cancelledJobs || 0,
        noShowCount: bookingStats?.noShowCount || 0,
        avgResponseMinutes: profile.responseTimeMinutes || 0,
        trustScore: trustCalc.score,
        bookingReliabilityScore: bookingStats?.bookingReliabilityScore || 0,
      },
      recentEvents: recentEvents.map(e => ({
        id: e.id,
        eventType: e.eventType,
        titleFa: e.titleFa,
        createdAt: e.createdAt.toISOString(),
        isPublic: e.isPublic,
      })),
      verificationEvents: verifEvents.map(e => ({
        fromStatus: e.fromStatus,
        toStatus: e.toStatus,
        reason: e.reason,
        createdAt: e.createdAt.toISOString(),
      })),
      restrictions: {
        isLimited: (bookingStats as any)?.isBookingLimited || false,
        isDisabled: (bookingStats as any)?.isBookingDisabled || false,
        reason: (bookingStats as any)?.limitedReason || null,
      },
      factors: trustCalc.factors,
      explanations: trustCalc.explanationFa,
    }
  });
}
