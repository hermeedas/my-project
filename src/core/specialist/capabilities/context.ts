// ─── CAPABILITY CONTEXT — the ONLY producer of resolver input ────────────────
// Phase 2 (§I.3.2). The resolver in ./resolveCapabilities is pure; this module
// is what turns database rows into its input.
//
// SECURITY CONTRACT
//   Every field here is read from rows the session owns. NOTHING is taken from a
//   request body, a query param, a URL segment or a header. That is the whole
//   point of the split: because the resolver is pure and this is its only
//   producer, "no client input can raise a capability state" is a property of
//   one file instead of a hope spread across twenty endpoints.
//
// REUSE, NOT RE-IMPLEMENTATION
//   The ladder inputs come from `resolveSpecialistPermission` (the single
//   server-side ladder resolver built in Phase 0) and the profile-field
//   booleans from `resolveProfileCompletion` (the single 8-item formula). This
//   module deliberately re-reads nothing those already own, so the capability
//   layer cannot drift from the engines it delegates to.
//
// Server-only: imports `@/db` and Drizzle. Never import this from a client
// component — call the API route instead.

import { APPROVED_PAYOUT_BANK_CARD } from "@/core/finance/bank-card-status";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import {
  serviceBookingConfigs,
  services,
  specialistBankCards,
  specialistPortfolio,
  specialistProfiles,
  specialistServiceQualifications,
  specialistServices,
  users,
  verificationDocuments,
} from "@/db/schema";
import { isIdentityApproved } from "@/core/trust/identityStatus";
import { latestEffectiveByType } from "@/core/trust/documentValidity";
import { resolveRiskProfiles, fetchServiceCategoryChain } from "@/db/catalog";
import { resolveSpecialistPermission } from "@/core/booking/permissionContext";
import { resolveProfileCompletion } from "@/core/specialist/profileCompletion-db";
import { getFeatureFlags } from "@/core/config/feature-flags-db";
import { CAPABILITY_REGISTRY } from "./registry";
import type { CapabilityContext } from "./resolveCapabilities";
import type { QualificationRowLike } from "@/core/trust/qualification";
import type { ServiceWorkflowCategory } from "@/db/service-workflow";
import { classifyServiceWorkflow } from "@/db/service-workflow";

type Db = NodePgDatabase;

/** Feature flags the capability surface needs resolved for this caller. */
const RELEVANT_FLAGS = [
  ...new Set(
    CAPABILITY_REGISTRY.map((definition) => definition.featureFlag).filter(
      (flag): flag is string => typeof flag === "string"
    )
  ),
  // Surfaced on the API response so the dashboard can decide whether to render
  // the capability panels at all (presentation, never authorization).
  "feature.capability_engine",
  "feature.central_dashboard",
];

function toNumber(value: unknown, fallback = 0): number {
  const n = typeof value === "string" ? Number(value) : (value as number);
  return Number.isFinite(n) ? (n as number) : fallback;
}

/**
 * Build the resolver context for one specialist.
 *
 * @param db            the Drizzle handle (passed in so callers control the
 *                      transaction; tests can hand it a mock)
 * @param specialistId  `specialist_profiles.id` — resolved from the SESSION by
 *                      the caller, never from the request
 * @param role          `users.role` of the session holder
 * @returns null when the specialist profile does not exist
 */
export async function buildCapabilityContext(
  db: Db,
  specialistId: string,
  role: string | null
): Promise<CapabilityContext | null> {
  const [profile] = await db
    .select({
      id: specialistProfiles.id,
      userId: specialistProfiles.userId,
      verificationStatus: specialistProfiles.verificationStatus,
      experienceYears: specialistProfiles.experienceYears,
      completedJobs: specialistProfiles.completedJobs,
    })
    .from(specialistProfiles)
    .where(eq(specialistProfiles.id, specialistId))
    .limit(1);
  if (!profile) return null;

  const [account] = await db
    .select({ deletedAt: users.deletedAt, suspendedAt: users.suspendedAt })
    .from(users)
    .where(eq(users.id, profile.userId))
    .limit(1);

  // Ladder + completion: delegated, never re-read here.
  const [permission, completion, flags] = await Promise.all([
    resolveSpecialistPermission(db, specialistId),
    resolveProfileCompletion(db, specialistId),
    getFeatureFlags(RELEVANT_FLAGS, { userId: profile.userId, role }),
  ]);

  // Latest status per document type. A specialist may re-upload after a
  // rejection, so the newest submission wins — otherwise a stale `rejected` row
  // would keep a capability locked forever after the fix was approved.
  const docs = await db
    .select({
      documentType: verificationDocuments.documentType,
      status: verificationDocuments.status,
      submittedAt: verificationDocuments.submittedAt,
      createdAt: verificationDocuments.createdAt,
      expiresAt: verificationDocuments.expiresAt,
    })
    .from(verificationDocuments)
    .where(eq(verificationDocuments.specialistId, specialistId))
    .orderBy(desc(verificationDocuments.submittedAt), desc(verificationDocuments.createdAt));

  // Latest EFFECTIVE status per type — an approved-but-expired document is
  // reported as "expired" and satisfies no gate.
  const documentsByType: Record<string, string> = latestEffectiveByType(docs);

  // Only ACTIVE claims count: a service the specialist switched off is not a
  // capability they hold.
  const claims = await db
    .select({ serviceId: specialistServices.serviceId })
    .from(specialistServices)
    .where(
      and(
        eq(specialistServices.specialistId, specialistId),
        eq(specialistServices.isActive, true)
      )
    );

  // Join the claim ids to the catalog rows once — risk resolution (override →
  // seeded classifier) needs slug/name and must not guess.
  const claimedServiceRows = claims.length
    ? await db
        .select({
          id: services.id,
          slug: services.slug,
          name: services.name,
          categoryId: services.categoryId,
        })
        .from(services)
        .where(inArray(services.id, claims.map((c) => c.serviceId)))
    : [];

  // The claim join's category chains — used to derive a workflow category for
  // claimed services that have no `service_booking_configs` row yet, from the
  // DB rows themselves. Depth-aware (group → subcategory → top); the resolver
  // never falls back to the static seed.
  const claimedChains = new Map(
    await Promise.all(
      [...new Set(claimedServiceRows.map((r) => r.categoryId))].map(
        async (categoryId) => [categoryId, await fetchServiceCategoryChain(db, categoryId)] as const
      )
    )
  );

  const qualificationRows = await db
    .select()
    .from(specialistServiceQualifications)
    .where(eq(specialistServiceQualifications.specialistId, specialistId));

  const qualificationsByService: Record<string, QualificationRowLike | null> = {};
  const serviceCategoriesByService: Record<string, ServiceWorkflowCategory | null> = {};
  for (const row of qualificationRows) {
    qualificationsByService[row.serviceId] = {
      status: row.status,
      path: row.path,
      expiresAt: row.expiresAt,
      evidenceSummary: row.evidenceSummary as Record<string, unknown> | null,
    };
  }

  const configs = await db
    .select({
      serviceId: serviceBookingConfigs.serviceId,
      serviceCategory: serviceBookingConfigs.serviceCategory,
    })
    .from(serviceBookingConfigs)
    .where(eq(serviceBookingConfigs.specialistId, specialistId));
  for (const config of configs) {
    serviceCategoriesByService[config.serviceId] =
      (config.serviceCategory as ServiceWorkflowCategory | null) ?? null;
  }
  // Gap-fill from the DB rows: a claim with no booking-config row still gets
  // the workflow category derived from its service row + category tree — the
  // same derivation the bookings path uses (classifyServiceWorkflow on the DB
  // row). The seeded taxonomy is not consulted.
  for (const svc of claimedServiceRows) {
    if (svc.id in serviceCategoriesByService) continue;
    const chain = claimedChains.get(svc.categoryId);
    const topSlug = chain?.top?.slug ?? "";
    const subSlug = chain?.sub?.slug ?? chain?.top?.slug ?? "";
    serviceCategoriesByService[svc.id] = classifyServiceWorkflow({
      slug: svc.slug,
      name: svc.name,
      categorySlug: topSlug,
      subcategorySlug: subSlug,
    });
  }

  const [cardRow, portfolioRow] = await Promise.all([
    db
      .select({ value: sql<number>`count(*)`.mapWith(Number) })
      .from(specialistBankCards)
      .where(
        and(
          eq(specialistBankCards.specialistId, specialistId),
          eq(specialistBankCards.verificationStatus, APPROVED_PAYOUT_BANK_CARD)
        )
      )
      .then((r) => r[0]),
    db
      .select({ value: sql<number>`count(*)`.mapWith(Number) })
      .from(specialistPortfolio)
      .where(eq(specialistPortfolio.specialistId, specialistId))
      .then((r) => r[0]),
  ]);

  // Evidence history: the richest recorded snapshot across the specialist's
  // qualifications, falling back to the profile's own counters. This feeds the
  // risk-tier requirements (work history ≥ N years, ≥ M references) — the same
  // numbers an admin review writes into `evidence_summary`.
  let workHistoryYears = toNumber(profile.experienceYears);
  let referencesCount = 0;
  let completedOrders = toNumber(profile.completedJobs);
  for (const row of qualificationRows) {
    const evidence = (row.evidenceSummary ?? {}) as Record<string, unknown>;
    workHistoryYears = Math.max(workHistoryYears, toNumber(evidence.workHistoryYears));
    referencesCount = Math.max(referencesCount, toNumber(evidence.referencesCount));
    completedOrders = Math.max(completedOrders, toNumber(evidence.completedOrders));
  }

  const input = completion?.input;

  return {
    role,
    accountBlocked: Boolean(account?.deletedAt || account?.suspendedAt),
    identityApproved: isIdentityApproved(profile.verificationStatus),
    permissionLevel: permission?.permission.level ?? "new",
    trustScore: permission?.input.trustScore ?? 0,
    // A missing score is 0, never a constant — Phase 0 removed the hard-coded
    // 70 that silently satisfied the ≥60 bar.
    profileCompletion: permission?.profileCompletionScore ?? completion?.score ?? 0,
    noShowCount: permission?.input.noShowCount ?? 0,
    documentsByType,
    history: { workHistoryYears, referencesCount, completedOrders },
    profileFields: {
      avatar: Boolean(input?.hasAvatar),
      bio: Boolean(input?.hasBio),
      skills: Boolean(input?.hasSkills),
      portfolio: Boolean(input?.hasPortfolio) || Number(portfolioRow?.value ?? 0) > 0,
      pricing: Boolean(input?.hasPricing),
      workHours: Boolean(input?.hasWorkHours),
    },
    claimedServiceIds: claims.map((c) => c.serviceId),
    riskByServiceId: Object.fromEntries(
      [...(await resolveRiskProfiles(db, claimedServiceRows)).entries()].map(
        ([id, resolved]) => [id, resolved.profile]
      )
    ),
    qualificationsByService,
    serviceCategoriesByService,
    approvedBankCards: Number(cardRow?.value ?? 0),
    bookingDisabledBySystem: Boolean(permission?.isBookingDisabledBySystem),
    flags,
  };
}
