// ─── PAGINATION PARSING ───────────────────────────────────────────────────
// Query-string pagination values are attacker-controlled and must never reach
// the database unvalidated.
//
// The obvious clamp is wrong:
//
//   Math.min(50, Math.max(1, Number(searchParams.get("limit") || 12)))
//
// `Number("abc")` is NaN, and Math.min/Math.max propagate NaN rather than
// clamping it, so the expression returns NaN. The `|| 12` default does not
// help because "abc" is a truthy string — the default only covers a missing
// parameter. NaN then reaches Postgres as `LIMIT NaN`, which is a hard error:
//
//   invalid input syntax for type bigint: "NaN"
//
// That turns `?limit=abc` into an unauthenticated 500 on any paginated
// endpoint. The helpers below coerce every non-finite input back to the
// default and floor fractional values, so the database only ever sees a
// bounded integer.

/** Largest page size any endpoint will serve, regardless of what was asked. */
export const MAX_PAGE_SIZE = 50;

/**
 * Parse a bounded integer from an untrusted query parameter.
 * Anything missing, non-numeric, NaN, Infinity or fractional resolves to a
 * safe value inside [min, max].
 */
export function parseBoundedInt(
  raw: string | null | undefined,
  { fallback, min, max }: { fallback: number; min: number; max: number }
): number {
  if (raw === null || raw === undefined || raw.trim() === "") return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(parsed)));
}

/** Page size for a list endpoint, clamped to [1, MAX_PAGE_SIZE]. */
export function parseLimit(
  raw: string | null | undefined,
  fallback = 12,
  max: number = MAX_PAGE_SIZE
): number {
  return parseBoundedInt(raw, { fallback, min: 1, max });
}

/**
 * Largest page number worth serving. No real result set is deeper than this,
 * and capping it keeps `(page - 1) * pageSize` far inside bigint range no
 * matter what pageSize is paired with it.
 */
export const MAX_PAGE = 100_000;

/** 1-based page number, always a positive integer within [1, MAX_PAGE]. */
export function parsePage(raw: string | null | undefined, fallback = 1): number {
  return parseBoundedInt(raw, { fallback, min: 1, max: MAX_PAGE });
}

/** Zero-based row offset, clamped to a non-negative integer. */
export function parseOffset(raw: string | null | undefined, fallback = 0): number {
  return parseBoundedInt(raw, { fallback, min: 0, max: MAX_PAGE * MAX_PAGE_SIZE });
}
