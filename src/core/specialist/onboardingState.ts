// ─── ONBOARDING STATE (H-3) — resumable progress, UX ONLY ────────────────────
// Backs `specialist_private_profiles.onboarding_state` (jsonb; moved by migration 0080).
//
// SECURITY CONTRACT — READ THIS BEFORE USING IT IN A GATE
//   This column records where a specialist got to in onboarding so the UI can
//   resume instead of restarting. It is NEVER an authorization source. Nothing
//   here is consulted by `resolveCapability`, `requireCapability`,
//   `getServiceEligibility` or the booking ladder; capabilities resolve from
//   identity + qualification + tier state, all of which are written by review
//   flows the specialist does not control. Editing this column — via the API,
//   via SQL, via a stale client store — can therefore grant nothing.
//
//   The failure mode this avoids is specific and worth naming: a "step" field
//   the client can write is one request away from becoming a de-facto
//   permission level, because eventually someone writes
//   `if (onboarding.step === "complete") allow()`. Keeping the derivation and
//   the storage in one module, with the contract in its header, is what stops
//   that line from ever looking reasonable.
//
// BACK-COMPAT
//   `{}` (the column default) means "never written — infer from existing data".
//   Legacy specialists who onboarded before this column existed are therefore
//   never forced back through onboarding: `inferOnboardingState` reproduces
//   their progress from rows that already exist.
//
// Pure: no I/O, no client trust. `normalizeOnboardingState` is total and rejects
// junk rather than storing it, because this value round-trips through a jsonb
// column that no CHECK constraint guards.

/** The onboarding ladder, in order. `complete` is terminal. */
export const ONBOARDING_STEPS = ["identity", "services", "documents", "complete"] as const;

export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

export function isOnboardingStep(value: unknown): value is OnboardingStep {
  return typeof value === "string" && (ONBOARDING_STEPS as readonly string[]).includes(value);
}

export interface OnboardingState {
  /** Furthest step reached. Null = never written (infer instead). */
  step: OnboardingStep | null;
  /** Steps the specialist has finished, in the order they finished them. */
  completedSteps: OnboardingStep[];
  /** When they first selected a service — the activation moment. */
  serviceSelectedAt: string | null;
  /** When they dismissed the onboarding prompt (never deleted, only hidden). */
  dismissedAt: string | null;
}

/** The empty state — identical to the column default. */
export const EMPTY_ONBOARDING_STATE: OnboardingState = {
  step: null,
  completedSteps: [],
  serviceSelectedAt: null,
  dismissedAt: null,
};

function validIso(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = new Date(value);
  // Reject anything Date cannot place, and anything in the future: a client
  // clock or a crafted payload must not be able to write a nonsense timestamp
  // that later sorts ahead of real events.
  if (Number.isNaN(parsed.getTime())) return null;
  if (parsed.getTime() > Date.now() + 60_000) return null;
  return parsed.toISOString();
}

/**
 * Coerce an untrusted jsonb value into a well-formed state. Total: never throws,
 * never returns undefined, and drops anything it cannot validate.
 */
export function normalizeOnboardingState(raw: unknown): OnboardingState {
  if (!raw || typeof raw !== "object") return { ...EMPTY_ONBOARDING_STATE };
  const input = raw as Record<string, unknown>;

  const step = isOnboardingStep(input.step) ? input.step : null;

  const completedSteps: OnboardingStep[] = [];
  if (Array.isArray(input.completedSteps)) {
    for (const entry of input.completedSteps) {
      if (isOnboardingStep(entry) && !completedSteps.includes(entry)) {
        completedSteps.push(entry);
      }
    }
  }
  // Keep the ladder order rather than the client's order, so the UI's progress
  // bar cannot be shuffled into claiming a later step was reached first.
  completedSteps.sort(
    (a, b) => ONBOARDING_STEPS.indexOf(a) - ONBOARDING_STEPS.indexOf(b)
  );

  return {
    step,
    completedSteps,
    serviceSelectedAt: validIso(input.serviceSelectedAt),
    dismissedAt: validIso(input.dismissedAt),
  };
}

/**
 * A patch the client may send. Deliberately narrow: `step` and the two
 * timestamps only. `completedSteps` is NOT writable — it is derived from `step`
 * plus real data, so a client cannot mark a step complete that the server knows
 * is not.
 */
export interface OnboardingStatePatch {
  step?: OnboardingStep | null;
  serviceSelectedAt?: string | null;
  dismissedAt?: string | null;
}

/**
 * Apply a patch to a stored state.
 *
 * Steps only ever move FORWARD and `completedSteps` accumulates: onboarding is a
 * ladder, so a replayed or out-of-order request cannot un-finish a step and
 * cannot make the progress bar go backwards.
 */
export function applyOnboardingPatch(
  current: OnboardingState,
  patch: OnboardingStatePatch
): OnboardingState {
  const next: OnboardingState = {
    step: current.step,
    completedSteps: [...current.completedSteps],
    serviceSelectedAt: current.serviceSelectedAt,
    dismissedAt: current.dismissedAt,
  };

  if (patch.step !== undefined) {
    if (patch.step === null) {
      next.step = null;
    } else if (isOnboardingStep(patch.step)) {
      const currentRank = next.step ? ONBOARDING_STEPS.indexOf(next.step) : -1;
      const nextRank = ONBOARDING_STEPS.indexOf(patch.step);
      if (nextRank >= currentRank) {
        next.step = patch.step;
        // Every step up to and including this one is now done.
        for (let i = 0; i <= nextRank; i++) {
          const step = ONBOARDING_STEPS[i];
          if (!next.completedSteps.includes(step)) next.completedSteps.push(step);
        }
        next.completedSteps.sort(
          (a, b) => ONBOARDING_STEPS.indexOf(a) - ONBOARDING_STEPS.indexOf(b)
        );
      }
    }
  }

  if (patch.serviceSelectedAt !== undefined) {
    next.serviceSelectedAt = validIso(patch.serviceSelectedAt) ?? next.serviceSelectedAt;
  }
  if (patch.dismissedAt !== undefined) {
    next.dismissedAt = validIso(patch.dismissedAt) ?? next.dismissedAt;
  }

  return next;
}

// ─── Inference for legacy / never-written rows ───────────────────────────────

/** The real facts inference is allowed to read. All server-resolved. */
export interface OnboardingFacts {
  identityApproved: boolean;
  /** At least one ACTIVE claimed service. */
  hasClaimedService: boolean;
  /** At least one verification document submitted (any status). */
  hasSubmittedDocuments: boolean;
  /** All required identity documents approved. */
  identityDocumentsComplete: boolean;
}

/**
 * Reproduce onboarding progress from rows that already exist.
 *
 * This is what makes the feature additive: a specialist who onboarded before
 * migration 0032 has `{}` stored, and inferring from their identity/document/
 * service rows puts them at the step they are actually at instead of sending
 * them back to step one.
 *
 * Derived from FACTS, never from the stored step — which is also why the stored
 * value cannot be used to authorize anything: this function would produce the
 * same answer without it.
 */
export function inferOnboardingState(facts: OnboardingFacts): OnboardingState {
  const completedSteps: OnboardingStep[] = [];

  if (facts.identityDocumentsComplete || facts.identityApproved) completedSteps.push("identity");
  if (facts.hasSubmittedDocuments) completedSteps.push("documents");
  if (facts.hasClaimedService) completedSteps.push("services");

  let step: OnboardingStep;
  if (facts.identityApproved && facts.hasClaimedService) {
    step = "complete";
    completedSteps.push("complete");
  } else if (facts.identityApproved) {
    step = "services";
  } else if (facts.hasSubmittedDocuments) {
    step = "identity";
  } else {
    step = "identity";
  }

  completedSteps.sort(
    (a, b) => ONBOARDING_STEPS.indexOf(a) - ONBOARDING_STEPS.indexOf(b)
  );

  return {
    step,
    completedSteps: [...new Set(completedSteps)],
    serviceSelectedAt: null,
    dismissedAt: null,
  };
}

/**
 * The state to serve: the stored value when it has been written, otherwise the
 * inference. `{}` (the column default) counts as "not written".
 */
export function resolveOnboardingState(
  stored: unknown,
  facts: OnboardingFacts
): { state: OnboardingState; inferred: boolean } {
  const normalized = normalizeOnboardingState(stored);
  const wasWritten = normalized.step !== null || normalized.dismissedAt !== null;
  if (wasWritten) return { state: normalized, inferred: false };
  return { state: inferOnboardingState(facts), inferred: true };
}
