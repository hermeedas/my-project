// ─── IDENTITY-APPROVED SQL FILTER — one expression, one vocabulary ─────────
// Server-side counterpart of `isIdentityApproved()` in
// `@/core/trust/identityStatus`. Both are driven by the SAME exported array
// (`IDENTITY_APPROVED_STATUSES`), so a row can never be identity-approved in
// TypeScript and identity-pending in SQL.
//
// Why this module exists: `specialist_profiles.verification_status` has
// historically been written with two spellings of the same state — `approved`
// (admin review routes, curated seed) and `verified` (dev seed, older rows).
// Nine public/admin queries filtered on `eq(verification_status, 'approved')`
// alone, which made a `'verified'` specialist invisible in the marketplace
// list, search, SEO supply and staff analytics while still being allowed to
// bid. Every such filter now goes through here.
//
// Import this ONLY from server code (it pulls in the Drizzle schema). Client
// components must use `isIdentityApproved()` from `@/core/trust/qualification`.

import { inArray, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { specialistProfiles } from "./schema";
import { IDENTITY_APPROVED_STATUSES } from "@/core/trust/identityStatus";

/** The raw status values that mean "identity approved" (SQL-safe copy). */
export const IDENTITY_APPROVED_STATUS_LIST: string[] = [...IDENTITY_APPROVED_STATUSES];

/**
 * `verification_status IN ('approved','verified')`.
 *
 * @param column the verification-status column to test; defaults to
 *   `specialist_profiles.verification_status`. Pass an aliased/subquery column
 *   when the profile table is joined under a different reference.
 */
export function identityApprovedFilter(
  column: PgColumn = specialistProfiles.verificationStatus
): SQL {
  return inArray(column, IDENTITY_APPROVED_STATUS_LIST);
}
