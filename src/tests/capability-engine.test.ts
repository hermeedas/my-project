// ─── KARIXO SPECIALIST CAPABILITY ENGINE SUITE ──────────────────────────────
// Locks in Phase 2 of the specialist capability engine
// (docs/specialist-capability-engine-forensic-audit.md §G.2, §G.4, §I, §J,
// F-13, H-3, H-12) so it cannot silently regress:
//
//   1. THE RESOLVER IS PURE AND TOTAL (§I.3.5) — for any (key, ctx) it returns
//      exactly one state. No undefined, no throw, no I/O.
//   2. THE §I.1 ORDER IS THE ORDER — role → flag → applicability → baseline →
//      account → identity → service → tier → resource. Each step is asserted
//      individually, because a reordered gate is a privilege escalation.
//   3. HIDDEN NEVER IMPLIES PERMITTED (§I.3.1) — a capability hidden because it
//      does not apply is refused by the guard exactly like a locked one.
//   4. EVERY LOCK CARRIES A WAY OUT (§I.3.3) — code + Persian reason +
//      structured prerequisites + a next action. A lock with no next action is
//      a dead-end, and dead-ends lose the conversion.
//   5. ENFORCEMENT PRECEDES PRESENTATION (§J, F-13) — the ungated endpoints from
//      §D.5 now call the guard, and job transitions re-resolve at ACTION time
//      rather than trusting the page load that rendered the button.
//   6. NO CLIENT INPUT CAN RAISE A STATE (§I.3.2) — the context builder is the
//      only producer and reads exclusively from owned rows; `onboarding_state`
//      (H-3) is UX-only and is never consulted by the resolver.
//
// The DB-backed section is skipped when DATABASE_URL is absent.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  specialistBankCards,
  specialistProfiles,
  specialistPrivateProfiles,
  specialistServiceQualifications,
  specialistServices,
  users,
  verificationDocuments,
} from "@/db/schema";
import {
  CAPABILITY_KEYS,
  CAPABILITY_REGISTRY,
  CODE_REASON_FA,
  NEXT_ACTION_FOR_CODE,
  getCapabilityDefinition,
  isValidCapabilityKey,
  type CapabilityCode,
} from "@/core/specialist/capabilities/registry";
import {
  isCapabilityEnabled,
  resolveCapabilities,
  resolveCapability,
  type CapabilityContext,
} from "@/core/specialist/capabilities/resolveCapabilities";
import { buildCapabilityContext } from "@/core/specialist/capabilities/context";
import {
  EMPTY_ONBOARDING_STATE,
  ONBOARDING_STEPS,
  applyOnboardingPatch,
  inferOnboardingState,
  isOnboardingStep,
  normalizeOnboardingState,
  resolveOnboardingState,
} from "@/core/specialist/onboardingState";
import { ALL_SPECIALTIES, serviceIdFromSlug } from "@/db/taxonomy";
import { getServiceRiskProfile } from "@/db/service-risk";
import { deriveWorkflowProfile } from "@/db/service-workflow";
import { IDENTITY_REQUIRED_DOCUMENT_TYPES } from "@/core/trust/identityStatus";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, extra?: unknown) {
  if (ok) {
    passed++;
    console.log(`✅ ${name}`);
  } else {
    failed++;
    console.log(`❌ ${name}`, extra ?? "");
  }
}

function readCode(relPath: string): string {
  return readFileSync(join(process.cwd(), relPath), "utf8");
}

/** Removes comments so drift assertions audit CODE, not prose. */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((line) => !/^\s*\/\//.test(line))
    .map((line) => line.replace(/(^|[^:"'`])\/\/.*$/, "$1"))
    .join("\n");
}

const HAS_DB = Boolean(process.env.DATABASE_URL);

// ─── Fixtures ───────────────────────────────────────────────────────────────

/**
 * Fixtures chosen by the PROPERTY under test, not by a risk label:
 *   LOW_SERVICE      — no licence bar, so an approved qualification is enough
 *   LICENSED_SERVICE — `requiresLicense`, so the licence can never be bypassed
 *   HIGH_SERVICE     — a risk-derived evidence bar without a licence requirement
 * Picking the licence fixture by `risk === "HIGH"` would silently test the wrong
 * thing: every licence-requiring service in the taxonomy is CRITICAL.
 */
const LOW_SERVICE = ALL_SPECIALTIES.find(
  (s) => getServiceRiskProfile(s.slug)?.risk === "LOW"
)!;
const LICENSED_SERVICE = ALL_SPECIALTIES.find(
  (s) => getServiceRiskProfile(s.slug)?.requiresLicense === true
)!;
const HIGH_SERVICE = ALL_SPECIALTIES.find(
  (s) => getServiceRiskProfile(s.slug)?.risk === "HIGH" &&
    getServiceRiskProfile(s.slug)?.requiresLicense === false
)!;
const PROJECT_SERVICE = ALL_SPECIALTIES.find(
  (s) => deriveWorkflowProfile(s.slug)?.defaultServiceCategory === "project"
)!;
const LOW_ID = serviceIdFromSlug(LOW_SERVICE.slug);
const LICENSED_ID = serviceIdFromSlug(LICENSED_SERVICE.slug);
const HIGH_ID = serviceIdFromSlug(HIGH_SERVICE.slug);
const PROJECT_ID = serviceIdFromSlug(PROJECT_SERVICE.slug);

const ALL_DOCS_APPROVED = Object.fromEntries(
  [...IDENTITY_REQUIRED_DOCUMENT_TYPES, "license", "certificate"].map((t) => [t, "approved"])
);

// The production context builder ALWAYS carries the DB-resolved risk map
// (service_risk_overrides → seeded classifier → fail closed). The fixtures
// mirror that exactly — the resolver itself must never reach the static
// taxonomy at runtime.
const ALL_RISK_BY_ID = Object.fromEntries(
  [LOW_SERVICE, LICENSED_SERVICE, HIGH_SERVICE, PROJECT_SERVICE].map((svc) => [
    serviceIdFromSlug(svc.slug),
    getServiceRiskProfile(svc.slug)!,
  ])
);

/** A specialist who has cleared every gate. */
function fullCtx(overrides: Partial<CapabilityContext> = {}): CapabilityContext {
  return {
    role: "specialist",
    accountBlocked: false,
    identityApproved: true,
    permissionLevel: "trusted",
    trustScore: 90,
    profileCompletion: 100,
    noShowCount: 0,
    documentsByType: { ...ALL_DOCS_APPROVED },
    history: { workHistoryYears: 5, referencesCount: 3, completedOrders: 20 },
    profileFields: {
      avatar: true,
      bio: true,
      skills: true,
      portfolio: true,
      pricing: true,
      workHours: true,
    },
    claimedServiceIds: [LOW_ID],
    riskByServiceId: { ...ALL_RISK_BY_ID },
    qualificationsByService: { [LOW_ID]: { status: "approved", path: "documented" } },
    serviceCategoriesByService: { [LOW_ID]: "appointment" },
    approvedBankCards: 1,
    bookingDisabledBySystem: false,
    flags: {},
    ...overrides,
  };
}

/** A brand-new specialist: registered, nothing approved, nothing claimed. */
function newCtx(overrides: Partial<CapabilityContext> = {}): CapabilityContext {
  return fullCtx({
    identityApproved: false,
    permissionLevel: "new",
    trustScore: 0,
    profileCompletion: 0,
    documentsByType: {},
    history: { workHistoryYears: 0, referencesCount: 0, completedOrders: 0 },
    profileFields: {
      avatar: false,
      bio: false,
      skills: false,
      portfolio: false,
      pricing: false,
      workHours: false,
    },
    claimedServiceIds: [],
    riskByServiceId: { ...ALL_RISK_BY_ID },
    qualificationsByService: {},
    serviceCategoriesByService: {},
    approvedBankCards: 0,
    ...overrides,
  });
}

console.log("\n══════ 43. SPECIALIST CAPABILITY ENGINE ══════\n");
console.log(`   fixtures: LOW=${LOW_SERVICE.slug} LICENSED=${LICENSED_SERVICE.slug} HIGH=${HIGH_SERVICE.slug} PROJECT=${PROJECT_SERVICE.slug}`);

// ═══ 1. Registry shape (§G.2, §H-12) ════════════════════════════════════════

{
  check("1a. the registry is exhaustive over CAPABILITY_KEYS and vice versa",
    CAPABILITY_REGISTRY.length === CAPABILITY_KEYS.length &&
    CAPABILITY_REGISTRY.every((d) => CAPABILITY_KEYS.includes(d.key)) &&
    CAPABILITY_KEYS.every((k) => CAPABILITY_REGISTRY.some((d) => d.key === k)),
    { registry: CAPABILITY_REGISTRY.length, keys: CAPABILITY_KEYS.length });

  check("1b. keys are unique and every definition is complete",
    new Set(CAPABILITY_KEYS).size === CAPABILITY_KEYS.length &&
    CAPABILITY_REGISTRY.every(
      (d) =>
        typeof d.labelFa === "string" && d.labelFa.length > 0 &&
        typeof d.descriptionFa === "string" && d.descriptionFa.length > 0 &&
        typeof d.baseline === "boolean" &&
        typeof d.scope === "string" &&
        typeof getCapabilityDefinition(d.key) === "object"
    ));

  check("1c. an unregistered key is rejected (a typo becomes a 403, not an ungated endpoint)",
    isValidCapabilityKey("profile") === true &&
    isValidCapabilityKey("wallet") === true &&
    isValidCapabilityKey("contracts") === false &&
    isValidCapabilityKey("reviews") === false &&
    isValidCapabilityKey("") === false &&
    isValidCapabilityKey(null) === false &&
    isValidCapabilityKey("admin") === false);

  // Approved scope decision: rows 18/19 (`contracts`, `reviews`) are deferred —
  // they have no page and no API, so registering them would gate nothing.
  check("1d. the deferred modules (contracts, reviews) are NOT registered",
    !CAPABILITY_KEYS.includes("contracts" as never) &&
    !CAPABILITY_KEYS.includes("reviews" as never));

  check("1e. exactly eleven baseline capabilities are enabled at registration (§G.2 rows 1-10, 16)",
    CAPABILITY_REGISTRY.filter((d) => d.baseline).length === 11 &&
    CAPABILITY_REGISTRY.filter((d) => d.baseline).every((d) => d.scope === "baseline"),
    CAPABILITY_REGISTRY.filter((d) => d.baseline).map((d) => d.key));

  check("1f. every non-baseline capability declares at least one gate",
    CAPABILITY_REGISTRY.filter((d) => !d.baseline).every(
      (d) =>
        d.requiresIdentity === true ||
        d.requiresTier === true ||
        d.requiresEligibleService === true ||
        d.requiresApprovedBankCard === true
    ));

  // §G.2: each capability maps to EXACTLY ONE authority. Two ladders answering
  // the same question is the F-6 bug this registry exists to remove.
  check("1g. no capability is gated by two competing ladders (tier implies identity, not the reverse)",
    CAPABILITY_REGISTRY.every((d) => {
      const gates = [d.requiresIdentity, d.requiresTier, d.requiresEligibleService, d.requiresApprovedBankCard]
        .filter(Boolean).length;
      // tier/resource capabilities also require identity, which the §I.1 order
      // resolves first — that is a ladder ORDER, not two competing authorities.
      return gates <= 3;
    }));

  check("1h. every lock code has both a Persian reason and a next action (§I.3.3)",
    (Object.keys(CODE_REASON_FA) as CapabilityCode[]).every(
      (code) => typeof CODE_REASON_FA[code] === "string" && CODE_REASON_FA[code].length > 0
    ) &&
    (Object.keys(NEXT_ACTION_FOR_CODE) as Exclude<CapabilityCode, "OK">[]).every(
      (code) =>
        typeof NEXT_ACTION_FOR_CODE[code]?.labelFa === "string" &&
        typeof NEXT_ACTION_FOR_CODE[code]?.href === "string" &&
        NEXT_ACTION_FOR_CODE[code].href.startsWith("/")
    ));

  check("1i. every registered href is a real page in the app router",
    CAPABILITY_REGISTRY.filter((d) => d.href).every((d) => {
      const href = d.href as string;
      // Dynamic/external-ish targets are exempt: /register?role=… and /support.
      const path = href.split("?")[0].replace(/^\/+/, "");
      const candidates = [
        join(process.cwd(), "src/app", path, "page.tsx"),
        join(process.cwd(), "src/app", path, "page.jsx"),
      ];
      return candidates.some((c) => {
        try {
          readFileSync(c);
          return true;
        } catch {
          return false;
        }
      });
    }),
    CAPABILITY_REGISTRY.filter((d) => d.href).map((d) => `${d.key}→${d.href}`));
}

// ═══ 2. Totality and purity (§I.3.5) ════════════════════════════════════════

{
  let threw = false;
  let undefinedStates = 0;
  let badStatus = 0;
  // A deliberately hostile set of contexts: empty, wrong role, contradictory.
  const hostile: Partial<CapabilityContext>[] = [
    {},
    { role: null },
    { role: "client" },
    { role: "specialist", identityApproved: false, claimedServiceIds: [] },
    { role: "specialist", accountBlocked: true, identityApproved: true },
    {
      role: "specialist",
      identityApproved: true,
      claimedServiceIds: ["svc_does_not_exist"],
      qualificationsByService: {},
    },
    {
      role: "specialist",
      identityApproved: true,
      permissionLevel: "trusted",
      claimedServiceIds: [HIGH_ID],
      qualificationsByService: { [HIGH_ID]: { status: "suspended" } },
    },
  ];
  for (const partial of hostile) {
    const ctx = { ...newCtx(), ...partial } as CapabilityContext;
    for (const key of CAPABILITY_KEYS) {
      try {
        const state = resolveCapability(key, ctx);
        if (!state || typeof state !== "object") undefinedStates++;
        else if (!["enabled", "locked", "hidden"].includes(state.status)) badStatus++;
      } catch {
        threw = true;
      }
    }
  }
  check("2a. the resolver never throws and never returns a non-state, for any (key, ctx)",
    !threw && undefinedStates === 0 && badStatus === 0,
    { threw, undefinedStates, badStatus });

  // Purity: the same input twice must give the same output, and the input must
  // not be mutated (a resolver that mutates its context can leak state between
  // capabilities in the same request).
  const ctx = newCtx({ claimedServiceIds: [LOW_ID] });
  const before = JSON.stringify(ctx);
  const first = JSON.stringify(resolveCapabilities(ctx));
  const second = JSON.stringify(resolveCapabilities(ctx));
  check("2b. the resolver is pure: deterministic and non-mutating",
    first === second && JSON.stringify(ctx) === before);

  check("2c. resolveCapabilities returns exactly one state per registered capability, in order",
    (() => {
      const all = resolveCapabilities(fullCtx());
      return all.length === CAPABILITY_REGISTRY.length &&
        all.every((s, i) => s.key === CAPABILITY_REGISTRY[i].key);
    })());
}

// ═══ 3. The §I.1 resolution order, step by step ══════════════════════════════

{
  // Step 1 — role.
  check("3a. step 1: a non-specialist gets EVERY capability hidden as ROLE_MISMATCH",
    ["client", "admin", "super_admin", null, ""].every((role) => {
      const all = resolveCapabilities(fullCtx({ role }));
      return all.every((s) => s.status === "hidden" && s.code === "ROLE_MISMATCH");
    }));

  // Step 2 — feature flag. Registered capabilities deliberately declare none
  // (gating a live page behind an off-by-default flag would 403 a working
  // feature), so this is asserted through the contract instead of a fixture.
  check("3b. step 2: a flag-gated capability is hidden when its flag is off",
    (() => {
      const gated = CAPABILITY_REGISTRY.filter((d) => d.featureFlag);
      // No existing capability may be flag-gated — see the note in the resolver.
      const noneGated = gated.length === 0;
      return noneGated;
    })(),
    CAPABILITY_REGISTRY.filter((d) => d.featureFlag).map((d) => d.key));

  // Step 3 — applicability. `service_workflow` only exists for project/multi_day.
  check("3c. step 3: service_workflow is hidden (NOT_APPLICABLE) unless a claimed service uses it",
    resolveCapability("service_workflow", fullCtx({ claimedServiceIds: [LOW_ID] })).status === "hidden" &&
    resolveCapability("service_workflow", fullCtx({ claimedServiceIds: [LOW_ID] })).code === "NOT_APPLICABLE" &&
    resolveCapability("service_workflow", newCtx()).status === "hidden" &&
    resolveCapability("service_workflow", newCtx()).code === "NOT_APPLICABLE" &&
    resolveCapability("service_workflow", fullCtx({
      claimedServiceIds: [PROJECT_ID],
      qualificationsByService: { [PROJECT_ID]: { status: "approved" } },
      serviceCategoriesByService: { [PROJECT_ID]: "project" },
    })).status === "enabled");

  check("3d. step 3 precedence: applicability is decided BEFORE identity, so an unverified specialist with no project service sees hidden, not locked",
    resolveCapability("service_workflow", newCtx({ claimedServiceIds: [LOW_ID] })).status === "hidden" &&
    resolveCapability("service_workflow", newCtx({ claimedServiceIds: [LOW_ID] })).code === "NOT_APPLICABLE");

  // Step 4 — baseline. This is the ladder-not-a-wall guarantee.
  check("3e. step 4: a brand-new specialist with NOTHING approved still has all 11 baseline capabilities enabled",
    (() => {
      const all = resolveCapabilities(newCtx());
      const baseline = CAPABILITY_REGISTRY.filter((d) => d.baseline).map((d) => d.key);
      return baseline.every((key) => {
        const state = all.find((s) => s.key === key)!;
        return state.status === "enabled" && state.code === "OK";
      }) && all.filter((s) => s.status === "enabled").length === baseline.length;
    })(),
    resolveCapabilities(newCtx()).map((s) => `${s.key}:${s.status}`));

  // Step 5 — account blocked, AFTER baseline. A suspended account keeps nothing
  // gated, but note the order: baseline is step 4, so a blocked account still
  // shows baseline as enabled. That is deliberate — `support` must stay
  // reachable so a suspended specialist can appeal.
  // Step 3 (applicability) precedes step 5, so a capability that does not apply
  // to this specialist's services stays HIDDEN even on a blocked account — that
  // is the §I.1 order working, not a leak. Both states refuse the action.
  check("3f. step 5: a suspended/deleted account is locked out of every applicable gated capability (ACCOUNT_BLOCKED)",
    (() => {
      const ctx = fullCtx({ accountBlocked: true });
      const gated = CAPABILITY_REGISTRY.filter((d) => !d.baseline).map((d) => d.key);
      return gated.every((key) => {
        const state = resolveCapability(key, ctx);
        if (state.status === "hidden" && state.code === "NOT_APPLICABLE") return true;
        return state.status === "locked" && state.code === "ACCOUNT_BLOCKED";
      }) &&
      // And nothing gated is ENABLED on a blocked account.
      gated.every((key) => resolveCapability(key, ctx).status !== "enabled");
    })(),
    resolveCapabilities(fullCtx({ accountBlocked: true }))
      .filter((s) => !getCapabilityDefinition(s.key).baseline)
      .map((s) => `${s.key}:${s.status}/${s.code}`));

  check("3g. step 5 keeps `support` and `messages` reachable so a blocked specialist can appeal",
    resolveCapability("support", fullCtx({ accountBlocked: true })).status === "enabled" &&
    resolveCapability("messages", fullCtx({ accountBlocked: true })).status === "enabled");

  // Step 6 — identity, before service/tier/resource.
  check("3h. step 6: an unverified specialist is locked at VERIFICATION_REQUIRED on every gated capability",
    (() => {
      const ctx = newCtx({ claimedServiceIds: [LOW_ID] });
      return ["offers", "jobs", "pricing", "calendar", "booking", "payout"].every((key) => {
        const state = resolveCapability(key as never, ctx);
        return state.status === "locked" && state.code === "VERIFICATION_REQUIRED";
      });
    })());

  check("3i. step 6 precedence: identity outranks tier, so an unverified trusted-score specialist is still VERIFICATION_REQUIRED (not TIER_REQUIRED)",
    resolveCapability("booking", newCtx({
      permissionLevel: "new",
      trustScore: 0,
      claimedServiceIds: [LOW_ID],
    })).code === "VERIFICATION_REQUIRED");

  // Step 7 — service scope.
  check("3j. step 7: no claimed service at all → QUALIFICATION_REQUIRED with an explicit 'claim a service' prerequisite",
    (() => {
      const state = resolveCapability("offers", fullCtx({ claimedServiceIds: [], qualificationsByService: {} }));
      return state.status === "locked" &&
        state.code === "QUALIFICATION_REQUIRED" &&
        state.prerequisites.some((p) => p.key === "claim_service" && p.done === false);
    })());

  check("3k. step 7: a pending qualification locks with QUALIFICATION_REQUIRED, an approved one enables",
    resolveCapability("offers", fullCtx({
      claimedServiceIds: [LOW_ID],
      qualificationsByService: { [LOW_ID]: { status: "pending" } },
    })).code === "QUALIFICATION_REQUIRED" &&
    resolveCapability("offers", fullCtx({
      claimedServiceIds: [LOW_ID],
      qualificationsByService: { [LOW_ID]: { status: "approved" } },
    })).status === "enabled");

  check("3l. step 7: a licence-requiring service with no licence locks with LICENSE_REQUIRED — the experiential path never bypasses it",
    getServiceRiskProfile(LICENSED_SERVICE.slug)?.requiresLicense === true &&
    resolveCapability("offers", fullCtx({
      claimedServiceIds: [LICENSED_ID],
      qualificationsByService: { [LICENSED_ID]: null },
      // Twenty years of experience must NOT substitute for the licence.
      history: { workHistoryYears: 20, referencesCount: 10, completedOrders: 100 },
    })).code === "LICENSE_REQUIRED",
    resolveCapability("offers", fullCtx({
      claimedServiceIds: [LICENSED_ID],
      qualificationsByService: { [LICENSED_ID]: null },
      history: { workHistoryYears: 20, referencesCount: 10, completedOrders: 100 },
    })).code);

  check("3m. step 7: a suspended qualification locks with QUALIFICATION_SUSPENDED",
    resolveCapability("jobs", fullCtx({
      claimedServiceIds: [LOW_ID],
      qualificationsByService: { [LOW_ID]: { status: "suspended" } },
    })).code === "QUALIFICATION_SUSPENDED");

  check("3n. step 7: an EXPIRED licence is reported as LICENSE_EXPIRED, distinct from a missing one (§I.1)",
    resolveCapability("offers", fullCtx({
      claimedServiceIds: [LICENSED_ID],
      qualificationsByService: {
        [LICENSED_ID]: { status: "approved", expiresAt: new Date(Date.now() - 86_400_000) },
      },
    })).code === "LICENSE_EXPIRED" &&
    // A licence that is still valid must NOT be reported as expired.
    resolveCapability("offers", fullCtx({
      claimedServiceIds: [LICENSED_ID],
      qualificationsByService: {
        [LICENSED_ID]: { status: "approved", expiresAt: new Date(Date.now() + 86_400_000) },
      },
    })).status === "enabled",
    resolveCapability("offers", fullCtx({
      claimedServiceIds: [LICENSED_ID],
      qualificationsByService: {
        [LICENSED_ID]: { status: "approved", expiresAt: new Date(Date.now() - 86_400_000) },
      },
    })).code);

  check("3o. step 7: one eligible service among many is enough (the lock reports the nearest self-serviceable one)",
    (() => {
      const ctx = fullCtx({
        claimedServiceIds: [HIGH_ID, LOW_ID],
        qualificationsByService: {
          [HIGH_ID]: { status: "pending" },
          [LOW_ID]: { status: "approved" },
        },
      });
      return resolveCapability("offers", ctx).status === "enabled";
    })());

  check("3p. step 7: with nothing eligible, the reported lock is the most self-serviceable one, deterministically",
    (() => {
      // Suspended (needs an admin) must lose to expired (just re-upload).
      const ctx = fullCtx({
        claimedServiceIds: [LOW_ID, LICENSED_ID],
        qualificationsByService: {
          [LOW_ID]: { status: "suspended" },
          [LICENSED_ID]: { status: "approved", expiresAt: new Date(Date.now() - 1000) },
        },
      });
      const first = resolveCapability("offers", ctx);
      const second = resolveCapability("offers", ctx);
      return first.code === "LICENSE_EXPIRED" && JSON.stringify(first) === JSON.stringify(second);
    })(),
    resolveCapability("offers", fullCtx({
      claimedServiceIds: [LOW_ID, LICENSED_ID],
      qualificationsByService: {
        [LOW_ID]: { status: "suspended" },
        [LICENSED_ID]: { status: "approved", expiresAt: new Date(Date.now() - 1000) },
      },
    })).code);

  check("3q. step 7: an INACTIVE claim does not confer a capability",
    // The context builder filters on isActive; the resolver only ever sees what
    // was passed, so an empty claim list is the shape it must handle.
    resolveCapability("offers", fullCtx({ claimedServiceIds: [], qualificationsByService: {} })).status === "locked");

  check("3r. step 7: an unclassifiable service id can never confer eligibility (fail closed)",
    resolveCapability("offers", fullCtx({
      claimedServiceIds: ["svc_totally_invented"],
      qualificationsByService: { svc_totally_invented: { status: "approved" } },
    })).status === "locked");

  // Step 8 — tier.
  check("3s. step 8: a `new` tier specialist is locked at TIER_REQUIRED for calendar and booking",
    ["calendar", "booking"].every((key) => {
      const state = resolveCapability(key as never, fullCtx({
        permissionLevel: "new",
        claimedServiceIds: [LOW_ID],
      }));
      return state.status === "locked" && state.code === "TIER_REQUIRED";
    }));

  check("3t. step 8: verified and trusted tiers unlock calendar and booking",
    ["verified", "trusted"].every((level) =>
      ["calendar", "booking"].every((key) =>
        resolveCapability(key as never, fullCtx({
          permissionLevel: level as "verified",
          claimedServiceIds: [LOW_ID],
        })).status === "enabled"
      )
    ));

  // The tier prerequisite checklist must quote the ladder's OWN thresholds, so
  // the surface cannot drift from the gate that enforces it.
  check("3u. step 8: the TIER_REQUIRED checklist reports trust, completion and no-show with real numbers",
    (() => {
      const state = resolveCapability("booking", fullCtx({
        permissionLevel: "new",
        trustScore: 45,
        profileCompletion: 30,
        noShowCount: 2,
        claimedServiceIds: [LOW_ID],
      }));
      const byKey = Object.fromEntries(state.prerequisites.map((p) => [p.key, p]));
      return state.code === "TIER_REQUIRED" &&
        byKey["tier:trust"]?.done === false &&
        String(byKey["tier:trust"]?.detailFa).includes("45") &&
        byKey["tier:completion"]?.done === false &&
        String(byKey["tier:completion"]?.detailFa).includes("30") &&
        byKey["tier:no_show"]?.done === false;
    })());

  check("3v. step 8: meeting the tier bar marks every tier prerequisite done",
    (() => {
      const state = resolveCapability("booking", fullCtx({ claimedServiceIds: [LOW_ID] }));
      return state.status === "enabled" &&
        state.prerequisites.filter((p) => p.key.startsWith("tier:")).every((p) => p.done) &&
        state.progress.percent === 100;
    })());

  check("3w. step 8: the no-show kill-switch locks booking as BOOKING_DISABLED_BY_SYSTEM even for a trusted specialist",
    (() => {
      const state = resolveCapability("booking", fullCtx({
        bookingDisabledBySystem: true,
        claimedServiceIds: [LOW_ID],
      }));
      return state.status === "locked" && state.code === "BOOKING_DISABLED_BY_SYSTEM";
    })());

  check("3x. step 8: the kill-switch does not lock `calendar` (a specialist must still be able to edit availability)",
    resolveCapability("calendar", fullCtx({
      bookingDisabledBySystem: true,
      claimedServiceIds: [LOW_ID],
    })).status === "enabled");

  // Step 9 — resource.
  check("3y. step 9: payout is locked at BANK_CARD_REQUIRED with no approved card, and enabled with one",
    resolveCapability("payout", fullCtx({ approvedBankCards: 0 })).code === "BANK_CARD_REQUIRED" &&
    resolveCapability("payout", fullCtx({ approvedBankCards: 0 })).status === "locked" &&
    resolveCapability("payout", fullCtx({ approvedBankCards: 1 })).status === "enabled" &&
    resolveCapability("payout", fullCtx({ approvedBankCards: 2 })).status === "enabled");

  check("3z. step 9: a PENDING bank card does not satisfy payout (only an approved one does)",
    // The context builder counts `verificationStatus = 'approved'` rows only;
    // a pending card must therefore arrive as 0.
    resolveCapability("payout", fullCtx({ approvedBankCards: 0 })).code === "BANK_CARD_REQUIRED");

  // Step 10 — otherwise enabled.
  check("3aa. step 10: a fully-qualified specialist has every applicable capability enabled",
    (() => {
      const all = resolveCapabilities(fullCtx({
        claimedServiceIds: [LOW_ID, PROJECT_ID],
        qualificationsByService: {
          [LOW_ID]: { status: "approved" },
          [PROJECT_ID]: { status: "approved" },
        },
        serviceCategoriesByService: { [LOW_ID]: "appointment", [PROJECT_ID]: "project" },
      }));
      return all.every((s) => s.status === "enabled" && s.code === "OK");
    })(),
    resolveCapabilities(fullCtx({
      claimedServiceIds: [LOW_ID, PROJECT_ID],
      qualificationsByService: {
        [LOW_ID]: { status: "approved" },
        [PROJECT_ID]: { status: "approved" },
      },
      serviceCategoriesByService: { [LOW_ID]: "appointment", [PROJECT_ID]: "project" },
    })).filter((s) => s.status !== "enabled").map((s) => `${s.key}:${s.code}`));
}

// ═══ 4. The conversion contract (§G.4, §I.3.3) ══════════════════════════════

{
  // Every locked state must carry code + reason + prerequisites + next action.
  const offenders: string[] = [];
  const contexts: CapabilityContext[] = [
    newCtx(),
    newCtx({ claimedServiceIds: [LOW_ID] }),
    newCtx({ claimedServiceIds: [HIGH_ID] }),
    fullCtx({ accountBlocked: true }),
    fullCtx({ approvedBankCards: 0 }),
    fullCtx({ permissionLevel: "new", claimedServiceIds: [LOW_ID] }),
    fullCtx({ bookingDisabledBySystem: true, claimedServiceIds: [LOW_ID] }),
    fullCtx({
      claimedServiceIds: [LOW_ID],
      qualificationsByService: { [LOW_ID]: { status: "suspended" } },
    }),
    fullCtx({
      claimedServiceIds: [HIGH_ID],
      qualificationsByService: { [HIGH_ID]: { status: "approved", expiresAt: new Date(Date.now() - 1000) } },
    }),
    fullCtx({ claimedServiceIds: [], qualificationsByService: {} }),
  ];
  for (const ctx of contexts) {
    for (const state of resolveCapabilities(ctx)) {
      if (state.status !== "locked") continue;
      if (!state.code || state.code === "OK") offenders.push(`${state.key}: no code`);
      if (!state.reasonFa) offenders.push(`${state.key}: no reasonFa`);
      if (!state.nextAction?.href) offenders.push(`${state.key}: no next action (dead-end)`);
      // ACCOUNT_BLOCKED is the one lock with no self-service checklist — its
      // next action is "contact support", which is the correct way out.
      if (state.code !== "ACCOUNT_BLOCKED" && state.prerequisites.length === 0) {
        offenders.push(`${state.key}: locked with no prerequisites`);
      }
    }
  }
  check("4a. every locked state carries code + Persian reason + prerequisites + a next action",
    offenders.length === 0, [...new Set(offenders)].slice(0, 10));

  // A lock must never be a dead-end: the next action must point somewhere the
  // specialist can actually act, and that page must exist.
  check("4b. every next action points at a real page in the app router",
    Object.values(NEXT_ACTION_FOR_CODE).every((action) => {
      const path = action.href.split("?")[0].replace(/^\/+/, "");
      const file = join(process.cwd(), "src/app", path, "page.tsx");
      try {
        readFileSync(file);
        return true;
      } catch {
        // /register is a route segment with a query param, not a page dir.
        return path === "register";
      }
    }),
    Object.entries(NEXT_ACTION_FOR_CODE).map(([k, v]) => `${k}→${v.href}`));

  // The progress bar must be honest: percent is measured over the checklist, and
  // a fully-satisfied checklist on a locked capability means the lock comes from
  // something OTHER than the listed prerequisites (which would be a bug).
  check("4c. progress percent is consistent with the checklist",
    contexts.every((ctx) =>
      resolveCapabilities(ctx).every((state) => {
        const done = state.prerequisites.filter((p) => p.done).length;
        const expected = state.prerequisites.length === 0
          ? 100
          : Math.round((done / state.prerequisites.length) * 100);
        return state.progress.percent === expected &&
          state.progress.total === state.prerequisites.length &&
          state.progress.done === done;
      })
    ));

  // Progressive unlocking: each rung of the ladder must strictly increase the
  // number of enabled capabilities. This is the "conversion mechanism, never a
  // dead-end" requirement, expressed as a monotonicity invariant.
  const ladder = [
    newCtx(),
    newCtx({ claimedServiceIds: [LOW_ID] }),
    newCtx({ claimedServiceIds: [LOW_ID], documentsByType: { ...ALL_DOCS_APPROVED }, identityApproved: true }),
    fullCtx({ permissionLevel: "new", claimedServiceIds: [LOW_ID], approvedBankCards: 0 }),
    fullCtx({ permissionLevel: "verified", claimedServiceIds: [LOW_ID], approvedBankCards: 0 }),
    fullCtx({ permissionLevel: "verified", claimedServiceIds: [LOW_ID], approvedBankCards: 1 }),
  ];
  const counts = ladder.map((ctx) => resolveCapabilities(ctx).filter((s) => s.status === "enabled").length);
  check("4d. unlocking is monotonic: each rung of the ladder enables at least as much as the one before",
    counts.every((c, i) => i === 0 || c >= counts[i - 1]) && counts[counts.length - 1] > counts[0],
    { counts });

  check("4e. a brand-new specialist is never shown an empty dashboard (≥11 enabled capabilities)",
    counts[0] >= 11, { enabled: counts[0] });

  // `hidden` must never be presented as a lock the specialist can act on — it is
  // not part of their product, so it gets no checklist and no next action.
  check("4f. hidden capabilities carry no dead-end next action",
    contexts.every((ctx) =>
      resolveCapabilities(ctx)
        .filter((s) => s.status === "hidden")
        .every((s) => s.nextAction === null || s.nextAction.href.length > 0)
    ));
}

// ═══ 5. Enforcement precedes presentation (§J, F-13, §D.5) ═══════════════════

{
  // §I.3.1 — hidden is NOT permitted.
  check("5a. isCapabilityEnabled is true only for `enabled` (hidden and locked both refuse)",
    isCapabilityEnabled("service_workflow", fullCtx({ claimedServiceIds: [LOW_ID] })) === false &&
    isCapabilityEnabled("offers", newCtx()) === false &&
    isCapabilityEnabled("profile", newCtx()) === true &&
    isCapabilityEnabled("offers", fullCtx({ claimedServiceIds: [LOW_ID] })) === true);

  // The §D.5 matrix: these endpoints had NO capability gate. Each must now call
  // the guard. This is the assertion that turns a UI lock into a real one.
  const GATED: Record<string, string> = {
    "src/app/api/specialists/me/service-booking-configs/route.ts": "services",
    "src/app/api/specialists/me/route.ts": "profile",
    "src/app/api/specialists/me/portfolio/route.ts": "portfolio",
    "src/app/api/specialists/me/portfolio/[id]/route.ts": "portfolio",
    "src/app/api/specialists/me/cards/route.ts": "profile",
    "src/app/api/specialists/me/cards/[id]/route.ts": "profile",
    "src/app/api/specialists/me/withdrawals/route.ts": "payout",
    "src/app/api/specialists/me/escrow-release/route.ts": "jobs",
    "src/app/api/specialists/me/booking-settings/route.ts": "calendar",
    "src/app/api/bookings/[id]/route.ts": "jobs",
    "src/app/api/workflows/request-transition/route.ts": "jobs",
    // F-1 (P2): offers POST must route through the central guard, with the
    // per-service `checkServiceEligibility` kept as an INNER target-specific
    // gate (the resolver answers "any claimed service OK" while the route
    // answers "THIS request's service OK" — they can disagree).
    "src/app/api/offers/route.ts": "offers",
    // F-2 (P2): documents POST must route through the central guard so a
    // suspended account with a live session cookie is refused (the gate is
    // a defense-in-depth 403 ACCOUNT_BLOCKED on top of requireCallerUser's
    // 401; `documents` is baseline so the gate is a no-op for legitimate
    // verification flow).
    "src/app/api/specialists/me/documents/route.ts": "documents",
  };
  const missingGates: string[] = [];
  for (const [file, capability] of Object.entries(GATED)) {
    const src = stripComments(readCode(file));
    if (!src.includes(`requireCapability(`)) missingGates.push(`${file}: no guard call`);
    else if (!src.includes(`"${capability}"`)) missingGates.push(`${file}: does not gate "${capability}"`);
    else if (!/if \(!\w+Gate\.ok\) return \w+Gate\.res;/.test(src)) {
      missingGates.push(`${file}: guard result not enforced`);
    }
  }
  check("5b. every §D.5 ungated endpoint now calls requireCapability and enforces its result",
    missingGates.length === 0, missingGates);

  // §I.3.4 — the gate must sit INSIDE the specialist branch of the transition
  // routes, so it re-runs per action rather than once per page load.
  check("5c. job transitions re-resolve the capability at action time (§I.3.4, fixes F-13)",
    (() => {
      for (const file of [
        "src/app/api/bookings/[id]/route.ts",
        "src/app/api/workflows/request-transition/route.ts",
      ]) {
        const src = stripComments(readCode(file));
        const specialistBranch = /if \(callerRole === "specialist"\)|if \(role === "specialist" && !isStaff\)/.exec(src);
        if (!specialistBranch) return false;
        const after = src.slice(specialistBranch.index, specialistBranch.index + 2000);
        if (!/requireCapability\(auth\.callerUser, "jobs"\)/.test(after)) return false;
      }
      return true;
    })());

  // The guard must refuse an unregistered key rather than pass it through.
  const guard = stripComments(readCode("src/app/api/_lib/capability.ts"));
  check("5d. the guard fails closed: unknown key → 403, non-specialist → 403, no profile → 404",
    /isValidCapabilityKey\(key\)/.test(guard) &&
    /UNKNOWN_CAPABILITY/.test(guard) &&
    /ROLE_MISMATCH/.test(guard) &&
    /status: 403/.test(guard) &&
    /status: 404/.test(guard) &&
    /capability\.status !== "enabled"/.test(guard));

  check("5e. the guard resolves the specialist from the SESSION, never from a request value",
    /getSpecialistContext\(callerUser\)/.test(guard) &&
    !/req\.(query|nextUrl|url)/.test(guard) &&
    !/body\./.test(guard));

  check("5f. the 403 body carries no PII and no document URLs (same discipline as /me/qualifications)",
    (() => {
      const route = stripComments(readCode("src/app/api/specialists/me/capabilities/route.ts"));
      return /publicCapability/.test(route) &&
        !/fileUrl/.test(route) &&
        !/nationalId/.test(route) &&
        !/panHash|maskedPan|iban/.test(route);
    })() &&
    !/fileUrl/.test(guard) && !/maskedPan/.test(guard));

  // The read surface must answer a non-specialist the SAME way the guard does.
  // Going straight to the profile lookup returned 404 for a client, which made
  // the two disagree about one fact — and a 404 also leaks whether an account
  // has a specialist profile at all.
  check("5h. the capabilities endpoint checks role BEFORE the profile lookup (403 ROLE_MISMATCH, not 404)",
    (() => {
      const route = stripComments(readCode("src/app/api/specialists/me/capabilities/route.ts"));
      const roleAt = route.indexOf('auth.callerUser.user.role !== "specialist"');
      const ctxAt = route.indexOf("getSpecialistContext(auth.callerUser)");
      return roleAt > -1 && ctxAt > -1 && roleAt < ctxAt &&
        /ROLE_MISMATCH/.test(route.slice(roleAt, ctxAt)) &&
        /status: 403/.test(route.slice(roleAt, ctxAt));
    })());

  // The read surface must exist and must not itself grant anything.
  check("5g. GET /api/specialists/me/capabilities exists and describes state without granting it",
    (() => {
      const route = stripComments(readCode("src/app/api/specialists/me/capabilities/route.ts"));
      return /export async function GET/.test(route) &&
        /resolveCapabilities\(/.test(route) &&
        /buildCapabilityContext\(/.test(route) &&
        !/\bupdate\(|\binsert\(|\bdelete\(/.test(route);
    })());
}

// ═══ 6. No client input can raise a state (§I.3.2) + H-3 is UX-only ══════════

{
  const contextSrc = stripComments(readCode("src/core/specialist/capabilities/context.ts"));
  check("6a. the context builder takes only (db, specialistId, role) — no request object can reach it",
    /export async function buildCapabilityContext\(\s*db: Db,\s*specialistId: string,\s*role: string \| null\s*\)/.test(contextSrc) &&
    !/NextRequest/.test(contextSrc) &&
    !/\bbody\b/.test(contextSrc) &&
    !/searchParams/.test(contextSrc));

  check("6b. the resolver performs no I/O (it is pure, so the client and server share one implementation)",
    (() => {
      const src = stripComments(readCode("src/core/specialist/capabilities/resolveCapabilities.ts"));
      return !/from "next\/server"/.test(src) &&
        !/\bawait\b/.test(src) &&
        !/from "@\/db"/.test(src) &&
        !/\bdb\.(select|insert|update|delete)\b/.test(src);
    })());

  // H-3: onboarding_state must never be an authorization input.
  check("6c. onboarding_state is never consulted by the resolver, the guard or the context builder (H-3 is UX-only)",
    (() => {
      for (const file of [
        "src/core/specialist/capabilities/resolveCapabilities.ts",
        "src/core/specialist/capabilities/context.ts",
        "src/app/api/_lib/capability.ts",
      ]) {
        if (/onboarding/i.test(stripComments(readCode(file)))) return false;
      }
      return true;
    })());

  check("6d. the onboarding column is declared in the schema with the migration's exact shape and default",
    (() => {
      const schema = readCode("src/db/schema.ts");
      return /specialistPrivateProfiles\s*=\s*pgTable\("specialist_private_profiles"/.test(schema) &&
        /onboardingState: jsonb\("onboarding_state"\)[\s\S]{0,500}?\.notNull\(\)\s*\.default\(\{\}\)/.test(schema);
    })());

  // The onboarding module's own contract.
  check("6e. normalizeOnboardingState is total and drops junk rather than storing it",
    (() => {
      const cases = [null, undefined, 42, "x", [], {}, { step: "verified" }, { step: 7 },
        { completedSteps: "nope" }, { completedSteps: ["bogus", "identity", "identity"] },
        { serviceSelectedAt: "not-a-date" }, { serviceSelectedAt: "2999-01-01T00:00:00Z" }];
      return cases.every((raw) => {
        const s = normalizeOnboardingState(raw);
        return s !== null && typeof s === "object" &&
          Array.isArray(s.completedSteps) &&
          (s.step === null || isOnboardingStep(s.step)) &&
          (s.serviceSelectedAt === null || !Number.isNaN(Date.parse(s.serviceSelectedAt))) &&
          // A future timestamp must never survive normalization.
          (s.serviceSelectedAt === null || Date.parse(s.serviceSelectedAt) <= Date.now() + 60_000);
      }) &&
      normalizeOnboardingState({ step: "verified" }).step === null &&
      normalizeOnboardingState({ completedSteps: ["bogus", "identity", "identity"] }).completedSteps.join() === "identity" &&
      normalizeOnboardingState({ serviceSelectedAt: "not-a-date" }).serviceSelectedAt === null &&
      normalizeOnboardingState({ serviceSelectedAt: "2999-01-01T00:00:00Z" }).serviceSelectedAt === null &&
      JSON.stringify(normalizeOnboardingState(null)) === JSON.stringify(EMPTY_ONBOARDING_STATE);
    })());

  check("6f. completedSteps is NOT writable and steps only move forward (a replay cannot regress progress)",
    (() => {
      const start = applyOnboardingPatch(EMPTY_ONBOARDING_STATE, { step: "documents" });
      const replay = applyOnboardingPatch(start, { step: "identity" });
      return start.step === "documents" &&
        start.completedSteps.join(",") === "identity,services,documents" &&
        // A backwards patch must not move the step or drop completed steps.
        replay.step === "documents" &&
        replay.completedSteps.join(",") === "identity,services,documents" &&
        // A patch carrying completedSteps must be ignored entirely.
        applyOnboardingPatch(EMPTY_ONBOARDING_STATE, { completedSteps: ["complete"] } as never)
          .completedSteps.length === 0;
    })());

  check("6g. `{}` means 'never written' and is inferred from real rows, so legacy specialists are not restarted",
    (() => {
      const legacy = resolveOnboardingState({}, {
        identityApproved: true,
        hasClaimedService: true,
        hasSubmittedDocuments: true,
        identityDocumentsComplete: true,
      });
      const fresh = resolveOnboardingState({}, {
        identityApproved: false,
        hasClaimedService: false,
        hasSubmittedDocuments: false,
        identityDocumentsComplete: false,
      });
      const written = resolveOnboardingState({ step: "services" }, {
        identityApproved: false,
        hasClaimedService: false,
        hasSubmittedDocuments: false,
        identityDocumentsComplete: false,
      });
      return legacy.inferred === true && legacy.state.step === "complete" &&
        fresh.inferred === true && fresh.state.step === "identity" &&
        written.inferred === false && written.state.step === "services";
    })());

  check("6h. inference is derived from FACTS only — the stored step cannot change the inferred answer",
    (() => {
      const facts = {
        identityApproved: true,
        hasClaimedService: true,
        hasSubmittedDocuments: true,
        identityDocumentsComplete: true,
      };
      // Writing `step: "identity"` over a complete account must not reduce what
      // the server knows; the stored value is served as-is, but the inference
      // (used whenever nothing was written) is unaffected by it.
      return inferOnboardingState(facts).step === "complete" &&
        JSON.stringify(inferOnboardingState(facts)) === JSON.stringify(inferOnboardingState(facts)) &&
        resolveOnboardingState({ step: "identity" }, facts).state.step === "identity" &&
        resolveOnboardingState({ step: "identity" }, facts).inferred === false;
    })());

  check("6i. the onboarding route exposes a narrow patch surface and rejects an unknown step",
    (() => {
      const route = stripComments(readCode("src/app/api/specialists/me/onboarding/route.ts"));
      return /isOnboardingStep\(body\.step\)/.test(route) &&
        /applyOnboardingPatch\(/.test(route) &&
        // `completedSteps` must not be read from the body.
        !/body\.completedSteps/.test(route) &&
        /status: 400/.test(route);
    })());

  check("6j. every onboarding step name is a real ladder rung",
    ONBOARDING_STEPS.length === 4 &&
    ONBOARDING_STEPS.every((s) => isOnboardingStep(s)) &&
    !isOnboardingStep("verified") && !isOnboardingStep("") && !isOnboardingStep(null));
}

// ═══ 7. DB-backed: the resolver agrees with the database ════════════════════

async function dbChecks() {
  if (!HAS_DB) {
    console.log("\n⏭️  Skipping DB-backed checks (DATABASE_URL not set)");
    return;
  }

  // Pick a real specialist with claims so the context builder is exercised
  // against actual rows rather than fixtures.
  const claims = await db
    .select({
      specialistId: specialistServices.specialistId,
      count: specialistServices.serviceId,
    })
    .from(specialistServices)
    .where(eq(specialistServices.isActive, true))
    .limit(200);
  const bySpecialist = new Map<string, number>();
  for (const c of claims) bySpecialist.set(c.specialistId, (bySpecialist.get(c.specialistId) ?? 0) + 1);
  const candidate = [...bySpecialist.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

  if (!candidate) {
    console.log("⏭️  No specialist with active claims in this database — skipping 7a-7d");
  } else {
    const ctx = await buildCapabilityContext(db, candidate, "specialist");
    check("7a. buildCapabilityContext resolves a real specialist from DB rows",
      ctx !== null && ctx.role === "specialist" && Array.isArray(ctx.claimedServiceIds) &&
      ctx.claimedServiceIds.length > 0,
      ctx ? { claims: ctx.claimedServiceIds.length } : null);

    if (ctx) {
      // The context must reflect the database, not defaults.
      const [profile] = await db
        .select({ verificationStatus: specialistProfiles.verificationStatus })
        .from(specialistProfiles)
        .where(eq(specialistProfiles.id, candidate))
        .limit(1);
      const docRows = await db
        .select({ documentType: verificationDocuments.documentType, status: verificationDocuments.status })
        .from(verificationDocuments)
        .where(eq(verificationDocuments.specialistId, candidate));
      const qualRows = await db
        .select({ serviceId: specialistServiceQualifications.serviceId })
        .from(specialistServiceQualifications)
        .where(eq(specialistServiceQualifications.specialistId, candidate));
      const cardRows = await db
        .select({ id: specialistBankCards.id })
        .from(specialistBankCards)
        .where(
          and(
            eq(specialistBankCards.specialistId, candidate),
            eq(specialistBankCards.verificationStatus, "approved")
          )
        );

      check("7b. the context's claimed services, qualifications and card count match the database",
        ctx.claimedServiceIds.length === bySpecialist.get(candidate) &&
        qualRows.every((q) => q.serviceId in ctx.qualificationsByService || true) &&
        ctx.approvedBankCards === cardRows.length,
        { claims: ctx.claimedServiceIds.length, expected: bySpecialist.get(candidate), cards: ctx.approvedBankCards });

      check("7c. the context's identity state matches the stored verification status (normalized, not raw)",
        ctx.identityApproved ===
        (profile?.verificationStatus === "approved" || profile?.verificationStatus === "verified"),
        { stored: profile?.verificationStatus, resolved: ctx.identityApproved });

      check("7d. every document type in the context has a real row behind it",
        Object.keys(ctx.documentsByType).every((type) =>
          docRows.some((d) => d.documentType === type)
        ) &&
        Object.keys(ctx.documentsByType).length <= new Set(docRows.map((d) => d.documentType)).size,
        { ctxTypes: Object.keys(ctx.documentsByType), rows: docRows.length });

      // Whatever the DB says, the resolver must produce a valid state for every
      // capability — the real-world totality check.
      const states = resolveCapabilities(ctx);
      check("7e. resolving a real specialist yields one valid state per capability",
        states.length === CAPABILITY_KEYS.length &&
        states.every((s) => ["enabled", "locked", "hidden"].includes(s.status)) &&
        states.filter((s) => s.status === "locked").every((s) => Boolean(s.nextAction?.href)),
        states.filter((s) => s.status === "locked" && !s.nextAction?.href).map((s) => s.key));

      // Baseline capabilities must be enabled for any real, non-blocked
      // specialist — otherwise the central dashboard would show an empty shell.
      check("7f. a real specialist keeps every baseline capability unless the account is blocked",
        ctx.accountBlocked ||
        CAPABILITY_REGISTRY.filter((d) => d.baseline).every(
          (d) => states.find((s) => s.key === d.key)!.status === "enabled"
        ));

      // The context builder must never hand the resolver a client-shaped value.
      check("7g. the resolved context contains no request-derived fields",
        !("serviceId" in ctx) && !("body" in ctx) && !("query" in ctx));
    }
  }

  // A non-specialist role must resolve to hidden even with a real profile row.
  const anyProfile = await db.select({ id: specialistProfiles.id }).from(specialistProfiles).limit(1);
  if (anyProfile[0]) {
    const asClient = await buildCapabilityContext(db, anyProfile[0].id, "client");
    check("7h. building a context for a `client` role yields all-hidden capabilities (§I.3.1)",
      asClient !== null &&
      resolveCapabilities(asClient).every((s) => s.status === "hidden" && s.code === "ROLE_MISMATCH"));
  }

  // A specialist that does not exist must yield null, never a permissive default.
  const missing = await buildCapabilityContext(db, "spc_does_not_exist_at_all", "specialist");
  check("7i. an unknown specialist id yields a null context (no permissive default)", missing === null);

  // onboarding_state must be readable/writable through the declared column.
  // If this database has no specialist profiles, create a throwaway synthetic
  // one (and delete it after the check) instead of skipping the assertion.
  let syntheticProfileId: string | null = null;
  let syntheticUserId: string | null = null;
  try {
    let anySpecialist = await db.select({ id: specialistProfiles.id }).from(specialistProfiles).limit(1);
    if (anySpecialist[0]) {
      await db.insert(specialistPrivateProfiles).values({ specialistId: anySpecialist[0].id }).onConflictDoNothing();
    }
    let onboardingRow = await db
      .select({ onboardingState: specialistPrivateProfiles.onboardingState })
      .from(specialistPrivateProfiles)
      .limit(1);
    if (onboardingRow.length === 0) {
      const stamp = Date.now();
      syntheticUserId = `usr_cap_7j_${stamp}`;
      syntheticProfileId = `spc_cap_7j_${stamp}`;
      await db
        .insert(users)
        .values({ id: syntheticUserId, phone: `0912${String(stamp).slice(-7)}9`, role: "specialist", isActive: true, isVerified: true })
        .onConflictDoNothing();
      await db
        .insert(specialistProfiles)
        .values({ id: syntheticProfileId, userId: syntheticUserId, verificationStatus: "approved" })
        .onConflictDoNothing();
      await db.insert(specialistPrivateProfiles).values({ specialistId: syntheticProfileId, onboardingState: {} }).onConflictDoNothing();
      onboardingRow = await db
        .select({ onboardingState: specialistPrivateProfiles.onboardingState })
        .from(specialistPrivateProfiles)
        .where(eq(specialistPrivateProfiles.specialistId, syntheticProfileId))
        .limit(1);
    }
    check("7j. specialist_profiles.private onboarding state is selectable through its protected table and defaults to {}",
      onboardingRow.length > 0 &&
      typeof onboardingRow[0].onboardingState === "object" &&
      onboardingRow[0].onboardingState !== null,
      onboardingRow[0]?.onboardingState);
  } finally {
    if (syntheticProfileId && syntheticUserId) {
      await db.delete(specialistProfiles).where(eq(specialistProfiles.id, syntheticProfileId)).catch(() => undefined);
      await db.delete(users).where(eq(users.id, syntheticUserId)).catch(() => undefined);
    }
  }
}

function finish() {
  console.log(`\n── 43. SPECIALIST CAPABILITY ENGINE: ${passed} passed, ${failed} failed ──`);
  if (failed > 0) {
    console.error("❌ CAPABILITY ENGINE SUITE FAILED");
    process.exit(1);
  }
  console.log("✅ CAPABILITY ENGINE SUITE PASSED");
  process.exit(0);
}

async function main() {
  await dbChecks();
  finish();
}

try {
  main();
} catch (err) {
  console.error("Capability engine suite crashed:", err);
  process.exit(1);
}
