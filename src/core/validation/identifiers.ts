// ─── KARIXO IDENTIFIER VALIDATION ──────────────────────────────────────────
// PostgreSQL rejects a malformed value for a `uuid` column with error 22P02
// ("invalid input syntax for type uuid"). When a route passed a path segment
// straight into such a query, that database error escaped as an HTTP 500 with
// a stack trace in the logs — for input that is simply not a valid id.
//
// Routes whose `[id]` maps to a uuid primary key validate the segment with
// `isUuid()` first and answer with a clean 404 instead.

/** Canonical 8-4-4-4-12 hex form produced by `uuid().defaultRandom()`. */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}
