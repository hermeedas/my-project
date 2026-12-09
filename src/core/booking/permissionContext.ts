// ─── BOOKING PERMISSION CONTEXT — the one server-side ladder resolver ──────
// `getSpecialistPermissionLevel()` (pure, `./permissionSystem`) decides whether
// a specialist is `new` / `verified` / `trusted` and which booking modes they
// may use. It needs nine DB-derived inputs.
//
// Those inputs used to be assembled by hand at each call site, and both call
// sites passed `profileCompletionScore: 70` with a `// TODO` — a constant that
// always clears the ladder's `>= 60` bar, so the completion requirement was
// never actually enforced anywhere. Two copies also meant the two gates could
// drift apart silently.
//
// This module is now the ONLY place that builds those inputs: it reads the
// profile, the booking stats and the REAL completion score
// (`@/core/specialist/profileCompletion-db`). Both `POST /api/bookings` and
// `POST /api/specialists/me/booking-settings` resolve the ladder through here.
//
// Server-only: nothing in the returned context comes from a request body.

import { eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { specialistProfiles, specialistBookingStats } from "@/db/schema";
import {
  getSpecialistPermissionLevel,
  type PermissionCheck,
  type SpecialistForPermission,
} from "./permissionSystem";
import { resolveProfileCompletion } from "@/core/specialist/profileCompletion-db";

type Db = NodePgDatabase;

export type SpecialistBookingStatsRow = typeof specialistBookingStats.$inferSelect;

export interface SpecialistPermissionContext {
  /** The exact inputs handed to the pure ladder — exposed for audit/logging. */
  input: SpecialistForPermission;
  /** The resolved ladder decision. */
  permission: PermissionCheck;
  /** Real 8-item completion score (0–100), never a constant. */
  profileCompletionScore: number;
  /** Raw stats row (null when the specialist has no booking history yet). */
  stats: SpecialistBookingStatsRow | null;
  /** No-show policy kill-switch — checked before the ladder, at every site. */
  isBookingDisabledBySystem: boolean;
  limitedReason: string | null;
}

/**
 * Resolves the booking ladder for a specialist from DB state alone.
 * Returns `null` when the specialist profile does not exist.
 */
export async function resolveSpecialistPermission(
  db: Db,
  specialistId: string
): Promise<SpecialistPermissionContext | null> {
  const [profile] = await db
    .select({
      id: specialistProfiles.id,
      verificationStatus: specialistProfiles.verificationStatus,
      trustScore: specialistProfiles.trustScore,
      completedJobs: specialistProfiles.completedJobs,
      totalReviews: specialistProfiles.totalReviews,
      rating: specialistProfiles.rating,
      responseTimeMinutes: specialistProfiles.responseTimeMinutes,
      isAvailable: specialistProfiles.isAvailable,
    })
    .from(specialistProfiles)
    .where(eq(specialistProfiles.id, specialistId))
    .limit(1);
  if (!profile) return null;

  const [stats] = await db
    .select()
    .from(specialistBookingStats)
    .where(eq(specialistBookingStats.specialistId, specialistId))
    .limit(1);

  const profileCompletionScore =
    (await resolveProfileCompletion(db, specialistId))?.score ?? 0;

  const input: SpecialistForPermission = {
    verificationStatus: profile.verificationStatus,
    trustScore: Number(profile.trustScore || 0),
    completedJobs: profile.completedJobs || 0,
    totalReviews: profile.totalReviews || 0,
    rating: Number(profile.rating || 0),
    responseTimeMinutes: profile.responseTimeMinutes,
    noShowCount: stats?.noShowCount || 0,
    cancelledBySpecialist: stats?.cancelledBySpecialist || 0,
    isAvailable: profile.isAvailable,
    profileCompletionScore,
  };

  return {
    input,
    permission: getSpecialistPermissionLevel(input),
    profileCompletionScore,
    stats: stats ?? null,
    isBookingDisabledBySystem: Boolean(stats?.isBookingDisabled),
    limitedReason: stats?.limitedReason ?? null,
  };
}
