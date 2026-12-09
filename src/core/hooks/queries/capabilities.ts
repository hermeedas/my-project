// ─── CAPABILITY QUERIES (Phase 3) ───────────────────────────────────────────
// Client read side of the capability engine. These types mirror the
// `publicCapability` projection in `src/app/api/_lib/capability.ts` — the shape
// the server is allowed to send (no PII, no document URLs, no card data).
//
// IMPORTANT: nothing here authorizes anything. The server re-resolves every
// capability at action time (§I.3.4), so this cache is a RENDER hint only. A
// stale or hand-edited copy can make a module look enabled, and the action will
// still be refused with 403 — which is exactly why the 403 body carries the same
// conversion surface, so the UI can recover without a reload.

import { useQuery } from "@tanstack/react-query";
import { queryKeys } from "./keys";
import { apiQueryFn } from "./apiQuery";

export type CapabilityStatus = "enabled" | "locked" | "hidden";

export type CapabilityCode =
  | "OK"
  | "ROLE_MISMATCH"
  | "FEATURE_DISABLED"
  | "NOT_APPLICABLE"
  | "ACCOUNT_BLOCKED"
  | "VERIFICATION_REQUIRED"
  | "QUALIFICATION_REQUIRED"
  | "QUALIFICATION_SUSPENDED"
  | "LICENSE_REQUIRED"
  | "LICENSE_EXPIRED"
  | "TIER_REQUIRED"
  | "BOOKING_DISABLED_BY_SYSTEM"
  | "BANK_CARD_REQUIRED";

export interface CapabilityPrerequisiteDto {
  key: string;
  labelFa: string;
  done: boolean;
  detailFa: string | null;
  href: string | null;
}

export interface CapabilityStateDto {
  key: string;
  labelFa: string;
  status: CapabilityStatus;
  code: CapabilityCode;
  reasonFa: string;
  href: string | null;
  prerequisites: CapabilityPrerequisiteDto[];
  nextAction: { labelFa: string; href: string } | null;
  progress: { total: number; done: number; percent: number };
  decidedByServiceId: string | null;
}

export interface CapabilitiesDto {
  capabilities: CapabilityStateDto[];
  nextAction: {
    capabilityKey: string;
    capabilityLabelFa: string;
    code: CapabilityCode;
    reasonFa: string;
    actionLabelFa: string;
    href: string;
  } | null;
  summary: {
    total: number;
    registered: number;
    enabled: number;
    locked: number;
    hidden: number;
  };
  standing: {
    identityApproved: boolean;
    permissionLevel: "new" | "verified" | "trusted";
    trustScore: number;
    profileCompletion: number;
    claimedServices: number;
    approvedBankCards: number;
  };
  presentation: Record<string, boolean>;
}

/**
 * The whole capability surface in one request. The dashboard, the nav and every
 * gated module read this SAME query, so there is one cache entry and one truth
 * on the client — not eleven parallel fetches that can disagree with each other.
 */
export function useCapabilitiesQuery(enabled = true) {
  return useQuery({
    queryKey: queryKeys.specialistCapabilities.all,
    queryFn: () => apiQueryFn<CapabilitiesDto>("/api/specialists/me/capabilities"),
    enabled,
    // Capability state changes only when the specialist or an admin does
    // something, so a long stale time is right; mutations below invalidate it.
    staleTime: 60_000,
  });
}

export interface OnboardingDto {
  step: "identity" | "services" | "documents" | "complete" | null;
  completedSteps: string[];
  serviceSelectedAt: string | null;
  dismissedAt: string | null;
  inferred: boolean;
}

export function useOnboardingQuery(enabled = true) {
  return useQuery({
    queryKey: queryKeys.specialistOnboarding.all,
    queryFn: () => apiQueryFn<OnboardingDto>("/api/specialists/me/onboarding"),
    enabled,
    staleTime: 60_000,
  });
}
