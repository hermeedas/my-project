// ─── KARIXO SERVER-SIDE AUTH DESTINATION RESOLVER ───────────────────────────
// Turns a JUST-AUTHENTICATED user row into the authoritative `redirectPath`.
// This is the ONLY place that should answer "where does this user go now?".
//
// It runs AFTER the session row + cookie have been created, and reads role /
// onboarding facts from the database. It never reads localStorage, never
// accepts a client-declared role, and never consults a client timestamp.

import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { runWithRlsUserIdentity } from "@/db/rls-identity";
import { specialistProfiles, specialistPrivateProfiles, specialistServices, verificationDocuments } from "@/db/schema";
import {
  normalizeOnboardingState,
  resolveOnboardingState,
  type OnboardingFacts,
} from "@/core/specialist/onboardingState";
import { isIdentityApproved, IDENTITY_REQUIRED_DOCUMENT_TYPES } from "@/core/trust/identityStatus";
import { sanitizeRedirectUrl } from "@/core/security/redirect-url";
import { resolvePostAuthDestination } from "@/core/auth/destination";
import type { Role } from "@/core/auth/rbac";

/**
 * True when the specialist profile is onboarding-complete.
 *
 * Uses the shared onboarding state resolver so the answer matches what the
 * specialist onboarding UI shows. The stored value is NOT trusted as an
 * authorization source — it is only used for a UX redirect. If a profile has
 * never written `onboarding_state`, facts are inferred from identity + claimed
 * services, exactly like `resolveOnboardingState` does.
 */
export async function resolveSpecialistOnboardingComplete(
  userId: string
): Promise<boolean> {
  return runWithRlsUserIdentity({ kind: "user", subject: userId }, async () => {
    const [profile] = await db
      .select({ id: specialistProfiles.id, verificationStatus: specialistProfiles.verificationStatus })
      .from(specialistProfiles)
      .where(eq(specialistProfiles.userId, userId))
      .limit(1);
    if (!profile) return false;
    const [privateState] = await db.select({ onboardingState: specialistPrivateProfiles.onboardingState })
      .from(specialistPrivateProfiles).where(eq(specialistPrivateProfiles.specialistId, profile.id)).limit(1);

    const stored = normalizeOnboardingState(privateState?.onboardingState);
    if (stored.step === "complete") return true;

    // Never written (or dismissed only) → infer real facts, not the stored step.
    const [claimRow, docRow, approvedRow] = await Promise.all([
      db
        .select({ value: sql<number>`count(*)`.mapWith(Number) })
        .from(specialistServices)
        .where(
          and(
            eq(specialistServices.specialistId, profile.id),
            eq(specialistServices.isActive, true)
          )
        )
        .then((r) => r[0]),
      db
        .select({ value: sql<number>`count(*)`.mapWith(Number) })
        .from(verificationDocuments)
        .where(eq(verificationDocuments.specialistId, profile.id))
        .then((r) => r[0]),
      db
        .select({ documentType: verificationDocuments.documentType })
        .from(verificationDocuments)
        .where(
          and(
            eq(verificationDocuments.specialistId, profile.id),
            eq(verificationDocuments.status, "approved"),
            inArray(
              verificationDocuments.documentType,
              IDENTITY_REQUIRED_DOCUMENT_TYPES as unknown as string[]
            )
          )
        ),
    ]);

    const approvedTypes = new Set(approvedRow.map((r) => r.documentType));
    const facts: OnboardingFacts = {
      identityApproved: isIdentityApproved(profile.verificationStatus ?? null),
      hasClaimedService: Number(claimRow?.value ?? 0) > 0,
      hasSubmittedDocuments: Number(docRow?.value ?? 0) > 0,
      identityDocumentsComplete: IDENTITY_REQUIRED_DOCUMENT_TYPES.every((t) =>
        approvedTypes.has(t)
      ),
    };

    const { state } = resolveOnboardingState(stored, facts);
    return state.step === "complete";
  });
}

export interface AuthDestinationContext {
  role: Role;
  /** Raw `?next=` value from the client request body/query. */
  requestedPath?: string | null;
  /** True when this flow created a brand-new account. */
  isRegistration?: boolean;
  /** For specialists: whether the profile is onboarding-complete. */
  specialistOnboardingComplete?: boolean;
}

/**
 * Resolve and return the authoritative post-auth `redirectPath`.
 *
 * The value is always relative, role-appropriate and open-redirect-safe.
 * Callers MUST already have created the session + set the cookie; this only
 * decides where the browser should go next.
 */
export function resolveAuthRedirectPath(ctx: AuthDestinationContext): string {
  const safeRequested = sanitizeRedirectUrl(ctx.requestedPath);
  return resolvePostAuthDestination({
    role: ctx.role,
    requestedPath: safeRequested,
    isRegistration: ctx.isRegistration,
    specialistOnboardingComplete: ctx.specialistOnboardingComplete,
  });
}
