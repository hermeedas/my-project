// ─── CAPABILITY RESOLVER — the single answer to "what may this specialist do?" ─
// Phase 2 (§I.1). PURE and TOTAL: for any (key, ctx) it returns exactly one
// state, never undefined and never a throw. It performs no I/O — the context is
// assembled server-side by ./context.ts, which is what makes the same
// implementation safe to use for both rendering (client) and authorizing
// (server), with the server call being the only gate (§G.2).
//
// Deterministic resolution order (§I.1 — first match wins):
//
//   1. role !== 'specialist'                        → hidden  ROLE_MISMATCH
//   2. feature flag off for this capability          → hidden  FEATURE_DISABLED
//   3. not applicable to ANY claimed service's
//      workflow profile                              → hidden  NOT_APPLICABLE
//   4. baseline capability (§G.2 rows 1-10, 16)      → enabled
//   5. account suspended / deleted / unusable        → locked  ACCOUNT_BLOCKED
//   6. identityState !== 'approved'                  → locked  VERIFICATION_REQUIRED
//   7. service-scoped: eligibility per claimed service
//   8. tier-scoped: the one booking ladder
//   9. resource-scoped: approved bank card
//  10. otherwise                                     → enabled
//
// Order matters and is deliberate: steps 1–3 are HIDDEN (this capability is not
// part of this specialist's product at all), step 4 short-circuits the eleven
// baseline capabilities so a brand-new account always has something to do, and
// only then do the LOCKED gates apply — because a lock is a conversion surface
// and must never be shown for something that does not apply.
//
// §I.3.1 is enforced here by construction: `hidden` is a RENDER decision only.
// requireCapability refuses hidden exactly as it refuses locked, so hiding a
// module in the UI can never be mistaken for permitting it.
// ─────────────────────────────────────────────────────────────────────────────

import {
  CAPABILITY_REGISTRY,
  CODE_REASON_FA,
  NEXT_ACTION_FOR_CODE,
  getCapabilityDefinition,
  type CapabilityCode,
  type CapabilityDefinition,
  type CapabilityKey,
  type CapabilityStatus,
} from "./registry";
import {
  evaluateRequirements,
  getIdentityRequirements,
  getServiceRequirementsWithRisk,
  type Requirement,
  type RequirementSnapshot,
} from "@/db/service-requirements";
import type {
  ServiceWorkflowCategory,
} from "@/db/service-workflow";
import {
  getServiceEligibility,
  type EligibilityCode,
  type QualificationRowLike,
} from "@/core/trust/qualification";
import type { ServiceRiskProfile } from "@/db/service-risk";
import { MIN_TRUST_SCORE_FOR_VERIFIED_TIER } from "@/core/booking/permissionSystem";
import { MIN_COMPLETION_FOR_BOOKING_TIER } from "@/core/specialist/profileCompletion";

// ─── Context (server-built only) ────────────────────────────────────────────

/**
 * Everything the resolver needs, pre-resolved from the database.
 *
 * No field here may come from a request body, a query param or a URL segment:
 * §I.3.2 requires that no client input can raise a state. `context.ts` is the
 * only producer and it reads exclusively from owned rows.
 */
export interface CapabilityContext {
  /** `users.role` of the session holder. */
  role: string | null;
  /** Suspended / deleted / otherwise unusable account. */
  accountBlocked: boolean;
  /** Normalized identity state — never a raw `verification_status` string. */
  identityApproved: boolean;
  /** `new` | `verified` | `trusted` from the ONE booking ladder. */
  permissionLevel: "new" | "verified" | "trusted";
  trustScore: number;
  /** Real computed score; a missing score is 0 (fail closed), never 70. */
  profileCompletion: number;
  noShowCount: number;
  /** document_type → latest status, for the prerequisite checklists. */
  documentsByType: Record<string, string>;
  /** Evidence inputs for the risk-tier requirements. */
  history: {
    workHistoryYears: number;
    referencesCount: number;
    completedOrders: number;
  };
  /** Profile-field presence, for `profile_field_present` requirements. */
  profileFields: {
    avatar: boolean;
    bio: boolean;
    skills: boolean;
    portfolio: boolean;
    pricing: boolean;
    workHours: boolean;
  };
  /** Canonical `svc_*` ids the specialist has claimed. */
  claimedServiceIds: string[];
  /** serviceId → qualification row. */
  qualificationsByService: Record<string, QualificationRowLike | null>;
  /**
   * Server-resolved risk profile per service id (admin override → seeded
   * classifier → fail closed). Optional in the TYPE for hand-built fixtures,
   * but when absent (or a service is missing from the map) every risk-gated
   * decision FAILS CLOSED — the pure resolver never consults the static
   * taxonomy at runtime. The context builder always sets it: it maps each
   * claimed service id to its DB-resolved profile (or null).
   */
  riskByServiceId?: Record<string, ServiceRiskProfile | null>;
  /** serviceId → persisted workflow category (server-derived in Phase 1). */
  serviceCategoriesByService: Record<string, ServiceWorkflowCategory | null>;
  /** Count of bank cards whose verification status is approved. */
  approvedBankCards: number;
  /** Booking switched off by the no-show / abuse policy. */
  bookingDisabledBySystem: boolean;
  /** Registered flag key → resolved enabled state (already role/rollout applied). */
  flags: Record<string, boolean>;
  now?: Date;
}

// ─── Output ─────────────────────────────────────────────────────────────────

/** One structured prerequisite line: what is needed, and is it done. */
export interface CapabilityPrerequisite {
  /** Stable machine key (a requirement key, or a tier/resource key). */
  key: string;
  labelFa: string;
  done: boolean;
  /** Optional "x of y" style detail for numeric prerequisites. */
  detailFa?: string | null;
  href?: string | null;
}

export interface CapabilityState {
  key: CapabilityKey;
  labelFa: string;
  descriptionFa: string;
  status: CapabilityStatus;
  code: CapabilityCode;
  reasonFa: string;
  /** The page this capability renders; null when it lives inside another page. */
  href: string | null;
  /** Structured checklist — never empty for a locked capability (§I.3.3). */
  prerequisites: CapabilityPrerequisite[];
  /** The single next action. Never null for a locked capability (§I.3.3). */
  nextAction: { labelFa: string; href: string } | null;
  progress: { total: number; done: number; percent: number };
  /**
   * The service this state was decided by, when service-scoped. Lets the UI say
   * «تاییدیه «تعمیر کولر گازی» صادر نشده» instead of a generic lock.
   */
  decidedByServiceId: string | null;
}

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * When no claimed service is eligible, which lock do we report?
 *
 * Ranked by how much of the unlock the specialist can do ALONE, so the surface
 * always points at the nearest self-serviceable step rather than at a lock that
 * needs an admin:
 *   expired licence (just re-upload) > missing licence (upload)
 *     > missing qualification (submit evidence) > suspended (needs review)
 * Deterministic and total; ties break on the sorted service id.
 */
const CODE_RANK: Record<EligibilityCode, number> = {
  OK: 100,
  LICENSE_REQUIRED: 40,
  QUALIFICATION_REQUIRED: 30,
  QUALIFICATION_SUSPENDED: 20,
  VERIFICATION_REQUIRED: 10,
};

/**
 * `getServiceEligibility` folds an EXPIRED licence into `LICENSE_REQUIRED` (it
 * answers "may they transact?", and the answer is no either way). §I.1 step 7
 * wants the two distinguished, because the specialist's next action differs:
 * an expired licence is a re-upload, a missing one is a first upload.
 *
 * This refines the PRESENTATION on top of the single authority — it never
 * re-decides eligibility, and it can only ever produce a code that is equally
 * not-allowed.
 */
function refineEligibilityCode(
  code: EligibilityCode,
  qualification: QualificationRowLike | null | undefined,
  now: Date
): CapabilityCode {
  if (code !== "LICENSE_REQUIRED") return code;
  const expiresAt = qualification?.expiresAt;
  if (expiresAt && new Date(expiresAt) <= now) return "LICENSE_EXPIRED";
  return code;
}

function snapshotFrom(ctx: CapabilityContext): RequirementSnapshot {
  return {
    identityApproved: ctx.identityApproved,
    documentsByType: ctx.documentsByType,
    qualificationStatus: null,
    profileFields: ctx.profileFields,
    history: ctx.history,
  };
}

function prerequisitesFromRequirements(
  requirements: Requirement[],
  ctx: CapabilityContext
): CapabilityPrerequisite[] {
  const progress = evaluateRequirements(requirements, snapshotFrom(ctx));
  return progress.items.map(({ requirement, done }) => ({
    key: requirement.key,
    labelFa: requirement.labelFa,
    done,
    detailFa: requirement.evidenceHintFa,
  }));
}

function summarize(items: CapabilityPrerequisite[]) {
  const total = items.length;
  const done = items.filter((i) => i.done).length;
  return { total, done, percent: total === 0 ? 100 : Math.round((done / total) * 100) };
}

function state(
  definition: CapabilityDefinition,
  status: CapabilityStatus,
  code: CapabilityCode,
  prerequisites: CapabilityPrerequisite[],
  decidedByServiceId: string | null = null
): CapabilityState {
  // §I.3.3: a locked state without a next action is a bug, so it is filled in
  // from the code table here rather than left to each call site to remember.
  const nextAction =
    code === "OK" ? null : (NEXT_ACTION_FOR_CODE[code] ?? null);
  return {
    key: definition.key,
    labelFa: definition.labelFa,
    descriptionFa: definition.descriptionFa,
    status,
    code,
    reasonFa: CODE_REASON_FA[code],
    href: definition.href,
    prerequisites,
    nextAction,
    progress: summarize(prerequisites),
    decidedByServiceId,
  };
}

/**
 * The workflow category a claimed service actually uses: ONLY the persisted,
 * server-derived value from `service_booking_configs`. The context builder
 * (context.ts) fills this map for every claimed service — from the persisted
 * config when present, otherwise from the DB row the claim joins against — so
 * this never consults the static seed at runtime. A service with no category
 * (its row vanished) scopes to nothing: workflow-gated capabilities hide
 * rather than guess.
 */
function workflowOf(ctx: CapabilityContext, serviceId: string): ServiceWorkflowCategory | null {
  return ctx.serviceCategoriesByService[serviceId] ?? null;
}

// ─── The resolver ───────────────────────────────────────────────────────────

/** Resolve ONE capability. Total: never throws, never returns undefined. */
export function resolveCapability(
  key: CapabilityKey,
  ctx: CapabilityContext
): CapabilityState {
  const definition = getCapabilityDefinition(key);
  const now = ctx.now ?? new Date();

  // ── 1. Role ────────────────────────────────────────────────────────────
  if (ctx.role !== "specialist") {
    return state(definition, "hidden", "ROLE_MISMATCH", []);
  }

  // ── 2. Feature flag ────────────────────────────────────────────────────
  // A capability with no declared flag is never flag-gated. No EXISTING
  // capability declares one on purpose: gating a module that already has a live
  // page behind an off-by-default flag would 403 a working feature the moment
  // the resolver was wired in. `feature.capability_engine` gates the central
  // dashboard's capability PRESENTATION (surfaced on the API response), not
  // these states.
  if (definition.featureFlag && ctx.flags[definition.featureFlag] !== true) {
    return state(definition, "hidden", "FEATURE_DISABLED", []);
  }

  // ── 3. Workflow applicability ──────────────────────────────────────────
  if (definition.appliesToWorkflows && definition.appliesToWorkflows.length > 0) {
    const wanted = new Set<string>(definition.appliesToWorkflows);
    const applicable = ctx.claimedServiceIds.some((id) => {
      const category = workflowOf(ctx, id);
      return category !== null && wanted.has(category);
    });
    if (!applicable) return state(definition, "hidden", "NOT_APPLICABLE", []);
  }

  // ── 4. Baseline ────────────────────────────────────────────────────────
  // Enabled at registration. This is what makes onboarding a ladder rather than
  // a wall: a specialist with nothing approved still has eleven things to do.
  if (definition.baseline) {
    return state(definition, "enabled", "OK", []);
  }

  // ── 5. Account blocked ─────────────────────────────────────────────────
  if (ctx.accountBlocked) {
    return state(definition, "locked", "ACCOUNT_BLOCKED", []);
  }

  // ── 6. Identity ────────────────────────────────────────────────────────
  // The identity checklist is the same structured requirement list the
  // verification form renders, so the lock and the form can never disagree.
  const identityReqs = getIdentityRequirements();
  const identityPrereqs = prerequisitesFromRequirements(identityReqs, ctx);
  if (!ctx.identityApproved) {
    return state(definition, "locked", "VERIFICATION_REQUIRED", identityPrereqs);
  }

  // ── 7. Service scope ───────────────────────────────────────────────────
  let focusServiceId: string | null = null;
  if (definition.requiresEligibleService) {
    // Sorted for determinism: the same context must always produce the same
    // reported service, or the UI would flicker between two locks.
    const ids = [...ctx.claimedServiceIds].sort();
    if (ids.length === 0) {
      // Nothing claimed yet: the ladder's first real step. The prerequisite list
      // is the identity list (all done) plus the explicit "claim a service" step.
      return state(definition, "locked", "QUALIFICATION_REQUIRED", [
        ...identityPrereqs,
        {
          key: "claim_service",
          labelFa: "حداقل یک خدمت را انتخاب کنید",
          done: false,
          href: "/specialist/services",
        },
      ]);
    }

    let bestCode: CapabilityCode = "QUALIFICATION_REQUIRED";
    let bestRank = -1;
    let anyOk = false;
    for (const id of ids) {
      // Risk comes exclusively from the context's DB-resolved map
      // (service_risk_overrides → seeded classifier → fail closed), assembled
      // by the context builder. No static fallback at runtime.
      const risk = ctx.riskByServiceId?.[id] ?? null;
      if (!risk) {
        // Unclassifiable service: fail CLOSED. It cannot confer eligibility, and
        // it never becomes the reported focus (a lock the specialist cannot act
        // on is a dead-end) unless it is the only thing they claimed.
        if (focusServiceId === null) focusServiceId = id;
        if (CODE_RANK.QUALIFICATION_REQUIRED > bestRank) {
          bestRank = CODE_RANK.QUALIFICATION_REQUIRED;
          bestCode = "QUALIFICATION_REQUIRED";
        }
        continue;
      }
      const eligibility = getServiceEligibility({
        identityApproved: ctx.identityApproved,
        risk,
        qualification: ctx.qualificationsByService[id] ?? null,
        now,
      });
      if (eligibility.allowed) {
        anyOk = true;
        focusServiceId = id;
        break;
      }
      const rank = CODE_RANK[eligibility.code] ?? 0;
      if (rank > bestRank) {
        bestRank = rank;
        bestCode = refineEligibilityCode(
          eligibility.code,
          ctx.qualificationsByService[id] ?? null,
          now
        );
        focusServiceId = id;
      }
    }

    if (!anyOk) {
      // Report the per-service requirement checklist for the focus service, so
      // the specialist sees the concrete evidence still missing for a service
      // they actually claimed — not a generic "not qualified".
      const focusProfile =
        focusServiceId ? ctx.riskByServiceId?.[focusServiceId] ?? null : null;
      // Requirements exist only for a service whose risk the DB could
      // classify — never from the static taxonomy.
      const reqs =
        focusServiceId && focusProfile
          ? getServiceRequirementsWithRisk(focusServiceId, focusProfile)
          : null;
      const prereqs = [
        ...identityPrereqs,
        ...(reqs
          ? prerequisitesFromRequirements(
              reqs.filter((r) => !identityReqs.some((i) => i.key === r.key)),
              ctx
            )
          : []),
      ];
      return state(definition, "locked", bestCode, prereqs, focusServiceId);
    }
  }

  // ── 8. Tier scope ──────────────────────────────────────────────────────
  if (definition.requiresTier) {
    // The tier bar is reported from the ladder's own exported thresholds — one
    // definition, so the checklist cannot drift from the gate that enforces it.
    const tierPrereqs: CapabilityPrerequisite[] = [
      ...identityPrereqs,
      {
        key: "tier:trust",
        labelFa: `امتیاز اعتماد حداقل ${MIN_TRUST_SCORE_FOR_VERIFIED_TIER}`,
        done: ctx.trustScore >= MIN_TRUST_SCORE_FOR_VERIFIED_TIER,
        detailFa: `${Math.round(ctx.trustScore)} از ${MIN_TRUST_SCORE_FOR_VERIFIED_TIER}`,
        href: "/specialist/trust",
      },
      {
        key: "tier:completion",
        labelFa: `تکمیل پروفایل حداقل ${MIN_COMPLETION_FOR_BOOKING_TIER}٪`,
        done: ctx.profileCompletion >= MIN_COMPLETION_FOR_BOOKING_TIER,
        detailFa: `${Math.round(ctx.profileCompletion)} از ${MIN_COMPLETION_FOR_BOOKING_TIER}`,
        href: "/specialist/profile",
      },
      {
        key: "tier:no_show",
        labelFa: "بدون مورد عدم‌حضور",
        done: ctx.noShowCount === 0,
        detailFa: `${ctx.noShowCount} مورد عدم‌حضور`,
        href: "/specialist/trust",
      },
    ];
    if (ctx.permissionLevel === "new") {
      return state(definition, "locked", "TIER_REQUIRED", tierPrereqs, focusServiceId);
    }
    // The ladder says the specialist is verified/trusted, but the abuse policy
    // can still have switched booking off — a distinct, explainable lock.
    if (definition.key === "booking" && ctx.bookingDisabledBySystem) {
      return state(definition, "locked", "BOOKING_DISABLED_BY_SYSTEM", tierPrereqs, focusServiceId);
    }
    return state(definition, "enabled", "OK", tierPrereqs, focusServiceId);
  }

  // ── 9. Resource scope ──────────────────────────────────────────────────
  if (definition.requiresApprovedBankCard) {
    const prereqs: CapabilityPrerequisite[] = [
      ...identityPrereqs,
      {
        key: "resource:bank_card",
        labelFa: "حساب بانکی تاییدشده",
        done: ctx.approvedBankCards > 0,
        detailFa: ctx.approvedBankCards > 0 ? `${ctx.approvedBankCards} حساب تاییدشده` : "هنوز حسابی تایید نشده است",
        href: "/specialist/bank-cards",
      },
    ];
    if (ctx.approvedBankCards <= 0) {
      return state(definition, "locked", "BANK_CARD_REQUIRED", prereqs, focusServiceId);
    }
    return state(definition, "enabled", "OK", prereqs, focusServiceId);
  }

  // Identity-only capabilities (e.g. `pricing`) land here.
  return state(definition, "enabled", "OK", identityPrereqs, focusServiceId);
}

/** Resolve EVERY registered capability, in registry order. */
export function resolveCapabilities(ctx: CapabilityContext): CapabilityState[] {
  return CAPABILITY_REGISTRY.map((definition) => resolveCapability(definition.key, ctx));
}

/**
 * The server-side gate. Returns true only for `enabled`.
 *
 * §I.3.1: `hidden` is NOT permitted. A capability hidden because it does not
 * apply to this specialist's services is refused exactly like a locked one —
 * otherwise "hide it in the UI" would silently become "allow it by URL".
 */
export function isCapabilityEnabled(key: CapabilityKey, ctx: CapabilityContext): boolean {
  return resolveCapability(key, ctx).status === "enabled";
}
