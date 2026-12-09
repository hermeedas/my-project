// ─── KARIXO SPECIALIST DB SLICE HELPERS ────────────────────────────────────
// Shared query + serialization layer for the PostgreSQL-backed Specialist
// vertical slice (profile, portfolio, bank cards, earnings, withdrawals).
//
// Identity rules (same guarantees as the request/offer slice):
//   - the caller is resolved against the `users` table (never client input)
//   - the specialist profile is resolved from the session's user id
//   - wallet balances are only read here; mutations go through walletService
//   - financial figures are computed from escrows/transactions/settlements —
//     never from client-supplied numbers

import { and, count, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import {
  users,
  specialistProfiles,
  specialistPrivateProfiles,
  requests,
  offers,
  escrows,
  settlements,
  specialistPortfolio,
  specialistBankCards,
  verificationDocuments,
  clientProfiles,
  categories,
  services,
  specialistServices,
  specialistServiceQualifications,
  provinces,
  cities,
} from "@/db/schema";
import { walletService } from "@/services/wallet/wallet-service";
import { deriveIdentityLevel, isIdentityApproved } from "@/core/trust/qualification";
import { resolveRiskProfiles } from "@/db/catalog";
import { getServiceRequirementsWithRisk } from "@/db/service-requirements";
import { latestEffectiveByType } from "@/core/trust/documentValidity";
import {
  resolveVerificationPolicy,
  type VerificationPolicy,
  type VerificationPolicySnapshot,
} from "@/core/trust/verificationPolicy";
import type { CallerUser } from "./slice";
import { getSpecialistProfileForUser, type SpecialistRuntimeProfile } from "./slice";

// ─── Trust score ────────────────────────────────────────────────────────────

/**
 * Re-exported for existing importers of this slice helper. The formula lives in
 * exactly ONE pure module (`@/core/trust/marketplaceTrust`) shared with the
 * public explore list, the public specialist profile and the reviews writer —
 * it used to be re-implemented inline in all four, so a change to one silently
 * diverged the persisted score that gates the booking ladder.
 */
export { computeTrustScore } from "@/core/trust/marketplaceTrust";

// ─── Profile completion score (M14.1) ───────────────────────────────────────

/**
 * Re-exported for existing importers of this slice helper. The 8-item formula
 * lives in exactly ONE pure module (`@/core/specialist/profileCompletion`) and
 * its persisted value is written by `refreshProfileCompletionScore()` in
 * `@/core/specialist/profileCompletion-db` — the booking ladder reads that
 * column, so it must never be a hard-coded constant.
 */
export {
  computeProfileCompletion,
  PROFILE_COMPLETION_ITEMS,
  MIN_COMPLETION_FOR_BOOKING_TIER,
  type CompletionItem,
  type ProfileCompletion,
} from "@/core/specialist/profileCompletion";

import {
  computeProfileCompletion,
  type ProfileCompletion,
} from "@/core/specialist/profileCompletion";

// ─── Verification levels (M14.1) ────────────────────────────────────────────

export type VerificationLevel = "basic" | "verified" | "professional";

export interface VerificationLevelInfo {
  level: VerificationLevel;
  label: string;
  /** Progress toward the next level (0-100). */
  progress: number;
  requirements: Array<{ label: string; done: boolean }>;
}

/** Graduated identity levels — no external services, derived from the DB. */
export function computeVerificationLevel(input: {
  verificationStatus: string;
  nationalCardApproved: boolean;
  selfieApproved: boolean;
  licenseOrCertificateApproved: boolean;
}): VerificationLevelInfo {
  // Identity-level derivation is unified in the shared qualification engine —
  // this is the ONLY place mapping documents to an identity level, and all
  // consumers (profile serialization, dashboards, verification UI) get the
  // same result.
  return deriveIdentityLevel(input);
}

// ─── Context resolution ─────────────────────────────────────────────────────

export interface SpecialistContext {
  profile: SpecialistRuntimeProfile;
  user: typeof users.$inferSelect;
}

/** Resolves the caller's specialist profile + user row (or null). */
export async function getSpecialistContext(
  callerUser: CallerUser
): Promise<SpecialistContext | null> {
  // Self-healing: a `specialist` account without a profile row (registration
  // before automatic provisioning existed) gets one created on first use
  // instead of being locked out of its own workspace.
  const profile = await getSpecialistProfileForUser(callerUser.user.id);
  if (!profile) return null;
  return { profile, user: callerUser.user };
}

// ─── Offer expiry ───────────────────────────────────────────────────────────

/** Statuses that mean a request is no longer open for new offers. */
export const CLOSED_FOR_OFFERS = [
  "specialist_selected",
  "waiting_payment",
  "payment_confirmed",
  "contact_unlocked",
  "service_started",
  "service_completed",
  "customer_confirmed",
  "waiting_settlement",
  "settled",
  "disputed",
  "cancelled",
];

/**
 * Lazily marks a specialist's pending offers as `expired` when their request
 * has left the marketplace (another specialist selected / cancelled / …).
 * Read-time derivation keeps the DB truthful without a background job.
 */
export async function expireStaleOffers(specialistProfileId: string): Promise<void> {
  const stale = await db
    .select({ id: offers.id })
    .from(offers)
    .innerJoin(requests, eq(offers.requestId, requests.id))
    .where(
      and(
        eq(offers.specialistId, specialistProfileId),
        eq(offers.status, "pending"),
        inArray(requests.status, CLOSED_FOR_OFFERS as never[])
      )
    );
  if (stale.length === 0) return;
  for (const row of stale) {
    await db
      .update(offers)
      .set({ status: "expired", updatedAt: new Date() })
      .where(eq(offers.id, row.id));
  }
}

// ─── Profile serialization ──────────────────────────────────────────────────

export interface SpecialistProfileOutput {
  id: string;
  firstName: string | null;
  lastName: string | null;
  avatarUrl: string | null;
  phone: string | null;
  bio: string | null;
  skills: string[];
  experienceYears: number;
  minProjectPrice: number | null;
  hourlyRate: number | null;
  workHours: { days: string[]; start: string; end: string } | null;
  workHistory: Array<{ title: string; period: string; description: string }>;
  isAvailable: boolean;
  verificationStatus: string;
  rating: number;
  totalReviews: number;
  completedJobs: number;
  responseTimeMinutes: number | null;
  trustScore: number;
  provinceId: string | null;
  provinceName: string | null;
  cityId: string | null;
  cityName: string | null;
  address: string | null;
  maxTravelDistance: number | null;
  createdAt: string;
  // Stats derived live from the DB.
  stats: {
    offersCount: number;
    pendingOffers: number;
    acceptedOffers: number;
    activeProjects: number;
  };
  // M14.1: profile completion + graduated verification level.
  profileCompletion: ProfileCompletion;
  verificationLevel: VerificationLevelInfo;
  portfolio: Array<{
    id: string;
    title: string;
    description: string | null;
    categoryId: string | null;
    categoryName: string | null;
    imageUrl: string | null;
    projectDate: string | null;
    createdAt: string;
  }>;
  documents: Array<{
    id: string;
    documentType: string;
    fileUrl: string;
    status: string;
    reviewNote: string | null;
    expiresAt: string | null;
    createdAt: string;
  }>;
  bankCards: Array<{
    id: string;
    bankName: string;
    cardHolderName: string;
    maskedPan: string;
    iban: string;
    verificationStatus: string;
    isDefault: boolean;
    verifiedAt: string | null;
    createdAt: string;
  }>;
}

export async function fetchSpecialistProfile(
  ctx: SpecialistContext
): Promise<SpecialistProfileOutput> {
  const { profile, user } = ctx;

  const [privateProfile] = await db.select({ address: specialistPrivateProfiles.address })
    .from(specialistPrivateProfiles).where(eq(specialistPrivateProfiles.specialistId, profile.id)).limit(1);

  const [geo] = await db
    .select({
      provinceName: provinces.name,
      cityName: cities.name,
    })
    .from(specialistProfiles)
    .leftJoin(provinces, eq(specialistProfiles.provinceId, provinces.id))
    .leftJoin(cities, eq(specialistProfiles.cityId, cities.id))
    .where(eq(specialistProfiles.id, profile.id))
    .limit(1);

  const [portfolioRows, docRows, cardRows] = await Promise.all([
    db
      .select({
        item: {
          id: specialistPortfolio.id,
          title: specialistPortfolio.title,
          description: specialistPortfolio.description,
          categoryId: specialistPortfolio.categoryId,
          imageUrl: specialistPortfolio.imageUrl,
          projectDate: specialistPortfolio.projectDate,
          createdAt: specialistPortfolio.createdAt,
        },
        categoryName: categories.name,
      })
      .from(specialistPortfolio)
      .leftJoin(categories, eq(specialistPortfolio.categoryId, categories.id))
      .where(eq(specialistPortfolio.specialistId, profile.id))
      .orderBy(desc(specialistPortfolio.createdAt)),
    db
      .select({
        id: verificationDocuments.id,
        documentType: verificationDocuments.documentType,
        fileUrl: verificationDocuments.fileUrl,
        status: verificationDocuments.status,
        reviewNote: verificationDocuments.reviewNote,
        expiresAt: verificationDocuments.expiresAt,
        createdAt: verificationDocuments.createdAt,
      })
      .from(verificationDocuments)
      .where(eq(verificationDocuments.specialistId, profile.id))
      .orderBy(desc(verificationDocuments.submittedAt), desc(verificationDocuments.createdAt)),
    db
      .select({
        id: specialistBankCards.id,
        bankName: specialistBankCards.bankName,
        cardHolderName: specialistBankCards.cardHolderName,
        maskedPan: specialistBankCards.maskedPan,
        iban: specialistBankCards.iban,
        verificationStatus: specialistBankCards.verificationStatus,
        isDefault: specialistBankCards.isDefault,
        verifiedAt: specialistBankCards.verifiedAt,
        createdAt: specialistBankCards.createdAt,
      })
      .from(specialistBankCards)
      .where(eq(specialistBankCards.specialistId, profile.id))
      .orderBy(desc(specialistBankCards.isDefault), desc(specialistBankCards.createdAt)),
  ]);

  // Live offer stats.
  const [offersCountRow, pendingRow, acceptedRow] = await Promise.all([
    db
      .select({ value: count() })
      .from(offers)
      .where(eq(offers.specialistId, profile.id)),
    db
      .select({ value: count() })
      .from(offers)
      .where(and(eq(offers.specialistId, profile.id), eq(offers.status, "pending"))),
    db
      .select({ value: count() })
      .from(offers)
      .where(and(eq(offers.specialistId, profile.id), eq(offers.status, "accepted"))),
  ]);

  // Active projects = accepted offers whose request is still in progress.
  const activeRows = await db
    .select({ id: requests.id })
    .from(offers)
    .innerJoin(requests, eq(offers.requestId, requests.id))
    .where(
      and(
        eq(offers.specialistId, profile.id),
        eq(offers.status, "accepted"),
        inArray(requests.status, [
          "specialist_selected",
          "waiting_payment",
          "payment_confirmed",
          "contact_unlocked",
          "service_started",
          "service_completed",
          "customer_confirmed",
          "waiting_settlement",
        ])
      )
    );

  // Latest EFFECTIVE status per type — an approved-but-expired document no
  // longer counts as a usable certificate for the completion formula.
  const docsByType = new Map<string, string>(Object.entries(latestEffectiveByType(docRows)));
  const docApproved = (type: string) => docsByType.get(type) === "approved";
  const portfolioCount = portfolioRows.length;

  const profileCompletion = computeProfileCompletion({
    hasAvatar: Boolean(user.avatarUrl),
    hasBio: Boolean(profile.bio && profile.bio.trim().length > 0),
    hasSkills: (profile.skills ?? []).length > 0,
    hasPortfolio: portfolioCount > 0,
    hasCertificates: docApproved("certificate") || docApproved("license"),
    hasPricing: profile.minProjectPrice != null || profile.hourlyRate != null,
    hasWorkHours: Boolean(profile.workHours?.days?.length),
    isVerified: isIdentityApproved(profile.verificationStatus),
  });

  const verificationLevel = computeVerificationLevel({
    verificationStatus: profile.verificationStatus,
    nationalCardApproved: docApproved("national_card"),
    selfieApproved: docApproved("selfie"),
    licenseOrCertificateApproved: docApproved("license") || docApproved("certificate"),
  });

  return {
    id: profile.id,
    firstName: user.firstName,
    lastName: user.lastName,
    avatarUrl: user.avatarUrl,
    phone: user.phone,
    bio: profile.bio,
    skills: profile.skills,
    experienceYears: profile.experienceYears,
    minProjectPrice: profile.minProjectPrice == null ? null : Number(profile.minProjectPrice),
    hourlyRate: profile.hourlyRate == null ? null : Number(profile.hourlyRate),
    workHours: profile.workHours,
    workHistory: profile.workHistory,
    isAvailable: profile.isAvailable,
    verificationStatus: profile.verificationStatus,
    rating: Number(profile.rating),
    totalReviews: profile.totalReviews,
    completedJobs: profile.completedJobs,
    responseTimeMinutes: profile.responseTimeMinutes,
    trustScore: profile.trustScore,
    provinceId: profile.provinceId,
    provinceName: geo?.provinceName ?? null,
    cityId: profile.cityId,
    cityName: geo?.cityName ?? null,
    address: privateProfile?.address ?? null,
    maxTravelDistance: profile.maxTravelDistance,
    createdAt: profile.createdAt.toISOString(),
    stats: {
      offersCount: Number(offersCountRow[0]?.value ?? 0),
      pendingOffers: Number(pendingRow[0]?.value ?? 0),
      acceptedOffers: Number(acceptedRow[0]?.value ?? 0),
      activeProjects: activeRows.length,
    },
    profileCompletion,
    verificationLevel,
    portfolio: portfolioRows.map((row) => ({
      id: row.item.id,
      title: row.item.title,
      description: row.item.description,
      categoryId: row.item.categoryId,
      categoryName: row.categoryName ?? null,
      imageUrl: row.item.imageUrl,
      projectDate: row.item.projectDate?.toISOString() ?? null,
      createdAt: row.item.createdAt.toISOString(),
    })),
    documents: docRows.map((d) => ({
      id: d.id,
      documentType: d.documentType,
      fileUrl: d.fileUrl,
      status: d.status,
      reviewNote: d.reviewNote,
      expiresAt: d.expiresAt ? d.expiresAt.toISOString() : null,
      createdAt: d.createdAt.toISOString(),
    })),
    bankCards: cardRows.map((c) => ({
      id: c.id,
      bankName: c.bankName,
      cardHolderName: c.cardHolderName,
      maskedPan: c.maskedPan,
      iban: c.iban,
      verificationStatus: c.verificationStatus,
      isDefault: c.isDefault,
      verifiedAt: c.verifiedAt?.toISOString() ?? null,
      createdAt: c.createdAt.toISOString(),
    })),
  };
}

// ─── Verification policy (server-authoritative, derived from claimed services) ─
// The verification page used to render the global identity list for every
// specialist. This resolves the policy for the CURRENT account from its own
// active `specialist_services` rows: per-service risk/requirements come from
// the existing registry, and the page only renders the returned policy.

export async function buildVerificationPolicy(
  profile: SpecialistRuntimeProfile
): Promise<VerificationPolicy> {
  const [claims, docRows, qualificationRows, portfolioCountRow] = await Promise.all([
    db
      .select({
        serviceId: services.id,
        serviceSlug: services.slug,
        serviceName: services.name,
        categoryName: categories.name,
      })
      .from(specialistServices)
      .innerJoin(services, eq(specialistServices.serviceId, services.id))
      .leftJoin(categories, eq(services.categoryId, categories.id))
      .where(
        and(
          eq(specialistServices.specialistId, profile.id),
          eq(specialistServices.isActive, true)
        )
      )
      .orderBy(services.name),
    db
      .select({
        documentType: verificationDocuments.documentType,
        status: verificationDocuments.status,
        submittedAt: verificationDocuments.submittedAt,
        createdAt: verificationDocuments.createdAt,
        expiresAt: verificationDocuments.expiresAt,
      })
      .from(verificationDocuments)
      .where(eq(verificationDocuments.specialistId, profile.id))
      .orderBy(desc(verificationDocuments.submittedAt), desc(verificationDocuments.createdAt)),
    db
      .select({ evidenceSummary: specialistServiceQualifications.evidenceSummary })
      .from(specialistServiceQualifications)
      .where(eq(specialistServiceQualifications.specialistId, profile.id)),
    db
      .select({ value: count() })
      .from(specialistPortfolio)
      .where(eq(specialistPortfolio.specialistId, profile.id)),
  ]);

  // Latest EFFECTIVE status per type — the same rule the capability context
  // uses. An approved-but-expired document no longer satisfies any gate.
  const documentsByType = latestEffectiveByType(
    docRows.map((doc) => ({
      documentType: doc.documentType,
      status: doc.status,
      expiresAt: doc.expiresAt,
    }))
  );

  // Evidence recorded through qualification reviews is authoritative (the admin
  // review writes it into `evidence_summary`); profile counters are the
  // fallback. The same maxing rule the capability context uses keeps an
  // already-verified requirement satisfied after a new service is added.
  let workHistoryYears = Number(profile.experienceYears ?? 0);
  let referencesCount = 0;
  let completedOrders = Number(profile.completedJobs ?? 0);
  for (const row of qualificationRows) {
    const evidence = (row.evidenceSummary ?? {}) as Record<string, unknown>;
    workHistoryYears = Math.max(workHistoryYears, Number(evidence.workHistoryYears ?? 0));
    referencesCount = Math.max(referencesCount, Number(evidence.referencesCount ?? 0));
    completedOrders = Math.max(completedOrders, Number(evidence.completedOrders ?? 0));
  }

  // Risk + requirement resolution uses the SAME DB-aware rule everywhere:
  // an admin override (service_risk_overrides) wins over the seeded taxonomy
  // classifier; services with no rule fail CLOSED (needsSupport).
  const riskMap = await resolveRiskProfiles(
    db,
    claims.map((claim) => ({
      id: claim.serviceId,
      slug: claim.serviceSlug,
      name: claim.serviceName,
    }))
  );

  const snapshot: VerificationPolicySnapshot = {
    identityApproved: isIdentityApproved(profile.verificationStatus),
    documentsByType,
    history: {
      workHistoryYears,
      referencesCount,
      completedOrders,
    },
    profileFields: {
      portfolio: Number(portfolioCountRow[0]?.value ?? 0) > 0,
    },
  };

  return resolveVerificationPolicy(
    claims.map((claim) => {
      const resolved = riskMap.get(claim.serviceId);
      const riskProfile = resolved?.profile ?? null;
      // Requirements follow the DB-resolved profile (override or seeded rule)
      // — identical output for a seeded service, correct for an admin-created one.
      const requirements = riskProfile
        ? getServiceRequirementsWithRisk(claim.serviceId, riskProfile)
        : [];
      return {
        serviceId: claim.serviceId,
        serviceSlug: claim.serviceSlug,
        serviceName: claim.serviceName,
        categoryName: claim.categoryName,
        risk: riskProfile?.risk ?? null,
        requiresLicense: riskProfile?.requiresLicense ?? false,
        requirements,
      };
    }),
    snapshot
  );
}

// ─── Earnings & settlement summary ──────────────────────────────────────────

export interface EarningsOutput {
  wallet: { availableBalance: number; lockedBalance: number };
  totals: {
    /** Net earnings (settlement amounts) across non-cancelled escrows. */
    totalEarnings: number;
    /** Funds still held in escrow (not yet released). */
    escrowBalance: number;
    /** Withdrawal requests in flight (pending/processing). */
    pendingWithdrawals: number;
    /** Sum of completed withdrawals. */
    withdrawnAmount: number;
    /** Sum of platform commission on the specialist's escrows. */
    commissionTotal: number;
    /** Net earnings released in the last 30 days (dashboard KPI). */
    monthlyEarnings: number;
  };
  escrows: Array<{
    id: string;
    requestId: string;
    requestTitle: string | null;
    clientName: string | null;
    amount: number;
    commissionAmount: number;
    settlementAmount: number;
    status: string;
    releasedAt: string | null;
    createdAt: string;
  }>;
  withdrawals: Array<{
    id: string;
    amount: number;
    status: string;
    bankInfo: Record<string, unknown>;
    processedAt: string | null;
    createdAt: string;
  }>;
}

/** Financial center for a specialist, computed from PostgreSQL only. */
export async function fetchEarningsSummary(
  ctx: SpecialistContext
): Promise<EarningsOutput> {
  const { profile } = ctx;

  const escrowRows = await db
    .select({
      escrow: escrows,
      requestTitle: requests.title,
      clientFirstName: users.firstName,
      clientLastName: users.lastName,
    })
    .from(escrows)
    .innerJoin(requests, eq(escrows.requestId, requests.id))
    .leftJoin(clientProfiles, eq(escrows.clientId, clientProfiles.id))
    .leftJoin(users, eq(clientProfiles.userId, users.id))
    .where(eq(escrows.specialistId, profile.id))
    .orderBy(desc(escrows.createdAt));

  const activeEscrowStatuses = [
    "held_in_escrow",
    "service_completed",
    "release_requested",
    "settled",
  ];

  const totalEarnings = escrowRows
    .filter((r) => activeEscrowStatuses.includes(r.escrow.status))
    .reduce((sum, r) => sum + Number(r.escrow.settlementAmount), 0);
  const commissionTotal = escrowRows
    .filter((r) => activeEscrowStatuses.includes(r.escrow.status))
    .reduce((sum, r) => sum + Number(r.escrow.commissionAmount), 0);
  const escrowBalance = escrowRows
    .filter((r) => ["held_in_escrow", "service_completed", "release_requested"].includes(r.escrow.status))
    .reduce((sum, r) => sum + Number(r.escrow.settlementAmount), 0);

  // Released funds in the last 30 days (releasedAt set on settlement).
  const thirtyDaysAgo = new Date(Date.now() - 30 * 86400000);
  const monthlyEarnings = escrowRows
    .filter(
      (r) =>
        r.escrow.status === "settled" &&
        r.escrow.releasedAt &&
        r.escrow.releasedAt >= thirtyDaysAgo
    )
    .reduce((sum, r) => sum + Number(r.escrow.settlementAmount), 0);

  const withdrawalRows = await db
    .select()
    .from(settlements)
    .where(eq(settlements.specialistId, profile.id))
    .orderBy(desc(settlements.createdAt));

  const pendingWithdrawals = withdrawalRows
    .filter((s) => ["pending", "processing"].includes(s.status))
    .reduce((sum, s) => sum + Number(s.amount), 0);
  const withdrawnAmount = withdrawalRows
    .filter((s) => s.status === "completed")
    .reduce((sum, s) => sum + Number(s.amount), 0);

  const wallet = await walletService.getBalance(ctx.user.id);

  return {
    wallet: {
      availableBalance: wallet.availableBalance,
      lockedBalance: wallet.lockedBalance,
    },
    totals: {
      totalEarnings,
      escrowBalance,
      pendingWithdrawals,
      withdrawnAmount,
      commissionTotal,
      monthlyEarnings,
    },
    escrows: escrowRows.map((r) => ({
      id: r.escrow.id,
      requestId: r.escrow.requestId,
      requestTitle: r.requestTitle,
      clientName:
        `${r.clientFirstName ?? ""} ${r.clientLastName ?? ""}`.trim() || null,
      amount: Number(r.escrow.amount),
      commissionAmount: Number(r.escrow.commissionAmount),
      settlementAmount: Number(r.escrow.settlementAmount),
      status: r.escrow.status,
      releasedAt: r.escrow.releasedAt?.toISOString() ?? null,
      createdAt: r.escrow.createdAt.toISOString(),
    })),
    withdrawals: withdrawalRows.map((s) => ({
      id: s.id,
      amount: Number(s.amount),
      status: s.status,
      bankInfo: (s.bankInfo ?? {}) as Record<string, unknown>,
      processedAt: s.processedAt?.toISOString() ?? null,
      createdAt: s.createdAt.toISOString(),
    })),
  };
}

/** Dashboard KPI summary — one call for the whole specialist dashboard. */
export async function fetchSpecialistSummary(
  ctx: SpecialistContext
): Promise<{
  id: string;
  name: string | null;
  avatarUrl: string | null;
  isAvailable: boolean;
  verificationStatus: string;
  rating: number;
  totalReviews: number;
  completedJobs: number;
  responseTimeMinutes: number | null;
  trustScore: number;
  newOpportunities: number;
  activeOffers: number;
  activeProjects: number;
  monthlyEarnings: number;
  availableBalance: number;
  /** M14.1: profile completion score (0-100) for the dashboard CTA. */
  profileCompletionScore: number;
}> {
  const profile = ctx.profile;
  await expireStaleOffers(profile.id);

  const earnings = await fetchEarningsSummary(ctx);

  const [marketplaceCount] = await db
    .select({ value: count() })
    .from(requests)
    .where(inArray(requests.status, ["waiting_for_offers", "offers_received"]));
  const [pendingCount] = await db
    .select({ value: count() })
    .from(offers)
    .where(and(eq(offers.specialistId, profile.id), eq(offers.status, "pending")));
  const activeRows = await db
    .select({ id: requests.id })
    .from(offers)
    .innerJoin(requests, eq(offers.requestId, requests.id))
    .where(
      and(
        eq(offers.specialistId, profile.id),
        eq(offers.status, "accepted"),
        inArray(requests.status, [
          "specialist_selected",
          "waiting_payment",
          "payment_confirmed",
          "contact_unlocked",
          "service_started",
          "service_completed",
          "customer_confirmed",
          "waiting_settlement",
        ])
      )
    );

  // M14.1: completion score (same 8 items as the profile endpoint).
  const [portfolioRow] = await db
    .select({ value: count() })
    .from(specialistPortfolio)
    .where(eq(specialistPortfolio.specialistId, profile.id));
  const [certRow] = await db
    .select({ value: count() })
    .from(verificationDocuments)
    .where(
      and(
        eq(verificationDocuments.specialistId, profile.id),
        eq(verificationDocuments.status, "approved"),
        inArray(verificationDocuments.documentType, ["certificate", "license"])
      )
    );

  const profileCompletionScore = computeProfileCompletion({
    hasAvatar: Boolean(ctx.user.avatarUrl),
    hasBio: Boolean(profile.bio && profile.bio.trim().length > 0),
    hasSkills: (profile.skills ?? []).length > 0,
    hasPortfolio: Number(portfolioRow?.value ?? 0) > 0,
    hasCertificates: Number(certRow?.value ?? 0) > 0,
    hasPricing: profile.minProjectPrice != null || profile.hourlyRate != null,
    hasWorkHours: Boolean(profile.workHours?.days?.length),
    isVerified: isIdentityApproved(profile.verificationStatus),
  }).score;

  return {
    id: profile.id,
    name: `${ctx.user.firstName ?? ""} ${ctx.user.lastName ?? ""}`.trim() || null,
    avatarUrl: ctx.user.avatarUrl,
    isAvailable: profile.isAvailable,
    verificationStatus: profile.verificationStatus,
    rating: Number(profile.rating),
    totalReviews: profile.totalReviews,
    completedJobs: profile.completedJobs,
    responseTimeMinutes: profile.responseTimeMinutes,
    trustScore: profile.trustScore,
    newOpportunities: Number(marketplaceCount?.value ?? 0),
    activeOffers: Number(pendingCount?.value ?? 0),
    activeProjects: activeRows.length,
    monthlyEarnings: earnings.totals.monthlyEarnings,
    availableBalance: earnings.wallet.availableBalance,
    profileCompletionScore,
  };
}
