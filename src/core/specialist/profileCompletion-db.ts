// ─── PROFILE COMPLETION — DB glue (thin, server-only) ──────────────────────
// The formula lives in `./profileCompletion` (pure). This module only maps
// rows in and out of PostgreSQL and persists the result, following the same
// split as `core/trust/qualification.ts` / `qualification-db.ts`.
//
// Every input is read from the database — never from a request body — so a
// specialist cannot inflate the score that gates the booking ladder.

import { and, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import {
  specialistProfiles,
  specialistPortfolio,
  verificationDocuments,
  users,
} from "@/db/schema";
import { isIdentityApproved } from "@/core/trust/identityStatus";
import { setRlsUserIdentity, type RlsUserIdentity } from "@/db/rls-identity";
import { signedProfileTxCall } from "@/services/profile/signed-profile-db";
import {
  computeProfileCompletion,
  type ProfileCompletion,
  type ProfileCompletionInput,
} from "./profileCompletion";

type Db = NodePgDatabase;

/** Document types that satisfy the "certificates" completion item. */
const CERTIFICATE_DOCUMENT_TYPES = ["certificate", "license"];

export interface ResolvedProfileCompletion {
  score: number;
  completion: ProfileCompletion;
  input: ProfileCompletionInput;
}

/**
 * Reads the real completion inputs for a specialist and scores them.
 * Returns `null` when the profile does not exist.
 */
export async function resolveProfileCompletion(
  db: Db,
  specialistId: string
): Promise<ResolvedProfileCompletion | null> {
  const [profile] = await db
    .select({
      id: specialistProfiles.id,
      userId: specialistProfiles.userId,
      bio: specialistProfiles.bio,
      skills: specialistProfiles.skills,
      minProjectPrice: specialistProfiles.minProjectPrice,
      hourlyRate: specialistProfiles.hourlyRate,
      workHours: specialistProfiles.workHours,
      verificationStatus: specialistProfiles.verificationStatus,
    })
    .from(specialistProfiles)
    .where(eq(specialistProfiles.id, specialistId))
    .limit(1);
  if (!profile) return null;

  const [user] = await db
    .select({ avatarUrl: users.avatarUrl })
    .from(users)
    .where(eq(users.id, profile.userId))
    .limit(1);

  const [portfolioRow, certRow] = await Promise.all([
    db
      .select({ value: sql<number>`count(*)`.mapWith(Number) })
      .from(specialistPortfolio)
      .where(eq(specialistPortfolio.specialistId, specialistId))
      .then((r) => r[0]),
    db
      .select({ value: sql<number>`count(*)`.mapWith(Number) })
      .from(verificationDocuments)
      .where(
        and(
          eq(verificationDocuments.specialistId, specialistId),
          eq(verificationDocuments.status, "approved"),
          inArray(verificationDocuments.documentType, CERTIFICATE_DOCUMENT_TYPES),
          // An expired certificate proves nothing now (fail closed).
          or(
            isNull(verificationDocuments.expiresAt),
            gt(verificationDocuments.expiresAt, new Date())
          )
        )
      )
      .then((r) => r[0]),
  ]);

  const workHours = profile.workHours as { days?: string[] } | null;
  const input: ProfileCompletionInput = {
    hasAvatar: Boolean(user?.avatarUrl),
    hasBio: Boolean(profile.bio && profile.bio.trim().length > 0),
    hasSkills: Array.isArray(profile.skills) && profile.skills.length > 0,
    hasPortfolio: Number(portfolioRow?.value ?? 0) > 0,
    hasCertificates: Number(certRow?.value ?? 0) > 0,
    hasPricing: profile.minProjectPrice != null || profile.hourlyRate != null,
    hasWorkHours: Boolean(workHours?.days?.length),
    isVerified: isIdentityApproved(profile.verificationStatus),
  };

  const completion = computeProfileCompletion(input);
  return { score: completion.score, completion, input };
}

/**
 * Recomputes AND persists the owner-private `specialist_private_profiles.profile_completion_score`.
 *
 * Call this wherever the score's inputs change: profile PATCH, document review,
 * portfolio write. It replaces the hard-coded `profileCompletionScore: 70`
 * that used to be passed to the booking ladder, and it is the only writer of
 * that column in application code (seeds aside).
 *
 * @returns the persisted score, or `null` if the specialist does not exist.
 */
export async function refreshProfileCompletionScore(
  db: Db,
  specialistId: string,
  identity: RlsUserIdentity,
): Promise<number | null> {
  const resolved = await resolveProfileCompletion(db, specialistId);
  if (!resolved) return null;
  const result = await db.transaction(async (tx) => {
    await setRlsUserIdentity(tx, identity);
    return signedProfileTxCall<{ rows: Array<{ karixo_profile_store_completion: boolean }> }>(
      tx,
      (xid, nonce) => `karixo.profile.completion.store.v1|${xid}|${nonce}|${specialistId}|${resolved.score}`,
      (xid, nonce, signature) => sql`SELECT public.karixo_profile_store_completion(${specialistId},${resolved.score},${xid}::bigint,${nonce}::uuid,${signature})`,
    );
  });
  if (result.rows[0]?.karixo_profile_store_completion !== true) throw new Error("PROFILE_COMPLETION_NOT_AUTHORIZED");
  return resolved.score;
}
