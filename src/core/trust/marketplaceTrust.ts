// ─── MARKETPLACE TRUST SCORE — the persisted public score ──────────────────
// `specialist_profiles.trust_score` is the marketplace-facing trust figure:
// it drives public listing order, the public profile badge, and — critically —
// `getSpecialistPermissionLevel()` (the booking ladder), which reads the
// PERSISTED value. It is therefore written in several places (profile PATCH,
// review insertion, admin actions) and read in several more.
//
// It used to be re-implemented inline four times with the same arithmetic
// (`_lib/specialist.ts`, `api/reviews`, `api/explore/specialists`,
// `api/explore/specialists/[id]`). Any drift between those copies silently
// changed who could be booked. This module is now the ONLY definition.
//
// NOTE — this is deliberately NOT the 11-factor `calculateTrustScore()` in
// `./trustEngine`. That engine is a richer on-the-fly assessment used by
// `/api/specialists/me/trust`; it is never persisted and never gates booking.
// Two different quantities, two different names, one definition each.

/**
 * Marketplace trust score (0–100) from the three persisted reputation counters.
 *
 * Caps: rating contributes at most 75 (5.0 × 15), the first 200 completed jobs
 * contribute at most 100/2, the first 100 reviews contribute at most 100/2 —
 * then clamped to 100. Deterministic, side-effect free, no DB access.
 */
export function computeTrustScore(
  rating: number | string | null | undefined,
  completedJobs: number | null | undefined,
  totalReviews: number | null | undefined
): number {
  const r = Number(rating ?? 0) || 0;
  const jobs = Number(completedJobs ?? 0) || 0;
  const reviews = Number(totalReviews ?? 0) || 0;
  return Math.min(
    100,
    Math.round(r * 15 + Math.min(jobs, 200) / 2 + Math.min(reviews, 100) / 2)
  );
}
