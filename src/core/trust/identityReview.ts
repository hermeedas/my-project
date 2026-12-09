// ─── IDENTITY REVIEW OUTCOME — the ONLY writer of identity state ───────────
// Approving or rejecting a verification document has FIVE consequences, and
// they must all land together or the platform drifts:
//
//   1. `specialist_profiles.verification_status`  (the identity gate)
//   2. `specialist_profiles.verification_level`   (read by the trust engine,
//                                                 weight 15/100)
//   3. `verification_events`                      (the audit trail)
//   4. `specialist_private_profiles.profile_completion_score` (the "verification"
//                                                 completion item just changed)
//   5. `reconcileQualificationsOnIdentityApproval` (LOW-risk service claims
//                                                 auto-promote once identity is
//                                                 approved)
//
// There were TWO admin endpoints doing this, and they did not agree:
//
//   • `admin/specialists/[id]/documents/[docId]/review` (the one the admin UI
//     actually calls) wrote 1 and 5 only — no audit row, and it NEVER wrote
//     `verification_level`, so a specialist approved through the canonical UI
//     stayed `BASIC` forever and had their trust score (and therefore the
//     booking ladder) permanently suppressed.
//   • `admin/verification/review` (legacy) wrote 1, 2, 3 and 5, using its own
//     level rule.
//
// This module is now the single implementation; both routes call it. Adding a
// third review surface means calling this function, not re-deriving the rules.

import { desc, eq, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import {
  specialistProfiles,
  verificationDocuments,
  verificationEvents,
} from "@/db/schema";
import { deriveIdentityLevel, isIdentityApproved } from "./qualification";
import { latestEffectiveByType } from "./documentValidity";
import { IDENTITY_REQUIRED_DOCUMENT_TYPES } from "./identityStatus";
import { reconcileQualificationsOnIdentityApproval } from "./qualification-db";
import { refreshProfileCompletionScore } from "@/core/specialist/profileCompletion-db";
import { setRlsUserIdentity } from "@/db/rls-identity";
import { signedProfileTxCall } from "@/services/profile/signed-profile-db";

type Db = NodePgDatabase;

/**
 * Re-exported so review routes and tests import it from the review writer.
 * The definition lives in the dependency-free `./identityStatus` leaf so the
 * seed and client UI can share it without importing the DB layer.
 */
export { IDENTITY_REQUIRED_DOCUMENT_TYPES };

/** The `verification_level` enum values this module may write. */
export type IdentityVerificationLevel =
  | "BASIC"
  | "VERIFIED"
  | "PROFESSIONALLY_VERIFIED";

/**
 * `deriveIdentityLevel()` (basic/verified/professional) is the single identity
 * ladder; the DB column is a derived cache of it. `TRUSTED` is deliberately NOT
 * reachable from a document review — it is a trust-engine tier, not an identity
 * tier, and letting a reviewer grant it would be a privilege escalation.
 */
const LEVEL_TO_DB: Record<"basic" | "verified" | "professional", IdentityVerificationLevel> = {
  basic: "BASIC",
  verified: "VERIFIED",
  professional: "PROFESSIONALLY_VERIFIED",
};

/** Persian audit-trail reason per recomputed identity status. */
const IDENTITY_STATUS_REASON_FA: Record<IdentityReviewStatus, string> = {
  approved: "تایید شد",
  rejected: "رد شد",
  pending: "در انتظار تکمیل مدارک",
};

export interface IdentityReviewActor {
  id: string;
  role: string | null | undefined;
}

/** Optional context about the document that triggered the recompute. */
export interface IdentityReviewEventContext {
  documentId?: string | null;
  documentType?: string | null;
  fromDocumentStatus?: string | null;
  toDocumentStatus?: string | null;
  reason?: string | null;
}

/**
 * The identity status this writer persists. Always the canonical spelling —
 * `"approved"`, never the legacy `"verified"` — so reads accept both spellings
 * while writes converge on one.
 */
export type IdentityReviewStatus = "approved" | "rejected" | "pending";

export interface IdentityReviewOutcome {
  specialistId: string;
  verificationStatus: IdentityReviewStatus;
  previousVerificationStatus: string | null;
  verificationLevel: IdentityVerificationLevel;
  previousVerificationLevel: string | null;
  identityApproved: boolean;
  requiredApproved: boolean;
  approvedDocumentCount: number;
  /** document_type → status, for every document the specialist has uploaded. */
  documentsByType: Record<string, string>;
  /** Persisted completion score after the review (null if the profile vanished). */
  profileCompletionScore: number | null;
  qualificationsReconciled: boolean;
}

/**
 * Recomputes and persists EVERY consequence of an identity-document review.
 *
 * Idempotent: calling it twice with the same document state writes the same
 * values (and a second audit row, which is correct — reviews are events).
 * Returns `null` when the specialist profile does not exist.
 */
export async function applyIdentityReviewOutcome(
  db: Db,
  specialistId: string,
  actor: IdentityReviewActor,
  event?: IdentityReviewEventContext
): Promise<IdentityReviewOutcome | null> {
  const [profile] = await db
    .select({
      verificationStatus: specialistProfiles.verificationStatus,
      verificationLevel: specialistProfiles.verificationLevel,
    })
    .from(specialistProfiles)
    .where(eq(specialistProfiles.id, specialistId))
    .limit(1);
  if (!profile) return null;

  const docRows = await db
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

  // Latest EFFECTIVE status wins per type: a re-upload replaces the prior
  // submission, and an approved-but-expired document no longer counts as a
  // usable approval (history is preserved — rows are never rewritten).
  const statusByType = new Map<string, string>(Object.entries(latestEffectiveByType(docRows)));
  const docApproved = (type: string) => statusByType.get(type) === "approved";

  const requiredApproved = IDENTITY_REQUIRED_DOCUMENT_TYPES.every((t) => docApproved(t));
  const anyRequiredRejected = IDENTITY_REQUIRED_DOCUMENT_TYPES.some(
    (t) => statusByType.get(t) === "rejected"
  );
  const verificationStatus: IdentityReviewStatus = requiredApproved
    ? "approved"
    : anyRequiredRejected
      ? "rejected"
      : "pending";

  // Level comes from the SAME derivation the profile/verification UI shows, so
  // the badge a specialist sees and the number the trust engine reads can never
  // disagree. (The legacy endpoint used "≥3 approved docs of any type", which
  // could grant PROFESSIONALLY_VERIFIED without a license or certificate.)
  const identityLevel = deriveIdentityLevel({
    verificationStatus,
    nationalCardApproved: docApproved("national_card"),
    selfieApproved: docApproved("selfie"),
    licenseOrCertificateApproved: docApproved("license") || docApproved("certificate"),
  });
  const verificationLevel = LEVEL_TO_DB[identityLevel.level];

  const approvedDocumentCount = [...statusByType.values()].filter((s) => s === "approved").length;
  const now = new Date();

  const lastVerificationAt = requiredApproved ? now : null;
  await db.transaction(async (tx) => {
    await setRlsUserIdentity(tx, { kind: "user", subject: actor.id });
    await signedProfileTxCall(
      tx,
      (xid, nonce) => `karixo.profile.identity.review.v1|${xid}|${nonce}|${specialistId}|${verificationStatus}|${verificationLevel}|${lastVerificationAt?.getTime() ?? ""}`,
      (xid, nonce, signature) => sql`SELECT public.karixo_profile_apply_identity_review(
        ${specialistId},${verificationStatus},${verificationLevel},${lastVerificationAt},${xid}::bigint,${nonce}::uuid,${signature})`,
    );
  });

  // Audit trail — written by EVERY review path now, including the canonical
  // admin document review, which previously persisted no event at all.
  await db.insert(verificationEvents).values({
    specialistId,
    actorId: actor.id,
    actorRole: actor.role ?? null,
    fromStatus: (profile.verificationStatus ?? null) as never,
    toStatus: verificationStatus as never,
    fromLevel: (profile.verificationLevel ?? null) as never,
    toLevel: verificationLevel as never,
    reason: event?.reason ?? IDENTITY_STATUS_REASON_FA[verificationStatus],
    metadata: {
      source: "applyIdentityReviewOutcome",
      documentId: event?.documentId ?? null,
      documentType: event?.documentType ?? null,
      fromDocumentStatus: event?.fromDocumentStatus ?? null,
      toDocumentStatus: event?.toDocumentStatus ?? null,
      requiredDocuments: [...IDENTITY_REQUIRED_DOCUMENT_TYPES],
      approvedDocumentCount,
    },
  } as never);

  // Identity ≠ qualification, but LOW-risk claims auto-promote once identity is
  // approved. Manual-review rows are never touched by the shared engine.
  let qualificationsReconciled = false;
  if (isIdentityApproved(verificationStatus)) {
    await reconcileQualificationsOnIdentityApproval(db, {
      specialistId,
      identityApproved: true,
    });
    qualificationsReconciled = true;
  }

  // The "verification" completion item just changed → recompute and persist the
  // score the booking ladder reads (H-4).
  const profileCompletionScore = await refreshProfileCompletionScore(db, specialistId, { kind: "user", subject: actor.id });

  return {
    specialistId,
    verificationStatus,
    previousVerificationStatus: profile.verificationStatus ?? null,
    verificationLevel,
    previousVerificationLevel: profile.verificationLevel ?? null,
    identityApproved: isIdentityApproved(verificationStatus),
    requiredApproved,
    approvedDocumentCount,
    documentsByType: Object.fromEntries(statusByType),
    profileCompletionScore,
    qualificationsReconciled,
  };
}
