/**
 * Stable identifiers reserved for development/demo rows. Keep this list in
 * sync with `core/dev/testData.ts` and `db/specialist-seed-data.ts`, and
 * `db/specialist-seed-data.ts`. Public queries use it as a defense-in-depth
 * exclusion so a previously seeded fixture cannot become public merely by
 * being marked active or identity-approved.
 */
export const DEVELOPMENT_ONLY_USER_IDS = [
  "usr_superadmin_dev",
  "usr_verified_specialist_dev",
  "usr_unverified_specialist_dev",
  "usr_customer_dev",
  "usr_support_dev",
  "usr_spc_001",
  "usr_spc_002",
  "usr_spc_003",
  "usr_spc_004",
  "usr_spc_005",
  "usr_spc_006",
  "usr_spc_007",
  "usr_spc_008",
  "usr_spc_009",
  "usr_spc_010",
  "usr_spc_011",
  "usr_spc_012",
  "usr_spc_013",
  "usr_spc_014",
  "usr_spc_015",
  "usr_spc_016",
] as const;

export const DEVELOPMENT_ONLY_SPECIALIST_PROFILE_IDS = [
  "spc_001",
  "spc_002",
  "spc_003",
  "spc_004",
  "spc_005",
  "spc_006",
  "spc_007",
  "spc_008",
  "spc_009",
  "spc_010",
  "spc_011",
  "spc_012",
  "spc_013",
  "spc_014",
  "spc_015",
  "spc_016",
  "spc_verified_dev",
  "spc_unverified_dev",
] as const;

export const DEVELOPMENT_ONLY_REQUEST_IDS = ["req_001"] as const;

const developmentSpecialistIds = new Set<string>(DEVELOPMENT_ONLY_SPECIALIST_PROFILE_IDS);
const developmentUserIds = new Set<string>(DEVELOPMENT_ONLY_USER_IDS);
const developmentRequestIds = new Set<string>(DEVELOPMENT_ONLY_REQUEST_IDS);

export function isDevelopmentOnlySpecialistId(id: string | null | undefined): boolean {
  return Boolean(
    id &&
      (developmentSpecialistIds.has(id) ||
        (id.startsWith("spc_") && id.endsWith("_dev")))
  );
}

export function isDevelopmentOnlyUserId(id: string | null | undefined): boolean {
  return Boolean(id && developmentUserIds.has(id));
}

export function isDevelopmentOnlyRequestId(id: string | null | undefined): boolean {
  return Boolean(id && developmentRequestIds.has(id));
}
