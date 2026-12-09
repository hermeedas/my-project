export const KIV_FOUNDATION_MIGRATION_ID = "0043_kiv_foundation";

export const KIV_FOUNDATION_TABLES = [
  "kiv_cases",
  "kiv_rate_limit_buckets",
  "kiv_consents",
  "kiv_artifacts",
  "kiv_challenges",
  "kiv_engine_runs",
  "kiv_outbox",
  "kiv_decisions",
  "kiv_case_events",
  "kiv_access_events",
] as const;

export const KIV_FOUNDATION_INDEXES = [
  "kiv_cases_one_active_per_specialist",
  "kiv_cases_status_created",
  "kiv_rate_limit_buckets_updated",
  "kiv_consents_specialist_created",
  "kiv_artifacts_case_created",
  "kiv_artifacts_retention",
  "kiv_challenges_case_expiry",
  "kiv_engine_runs_case_created",
  "kiv_outbox_case_id",
  "kiv_outbox_artifact_id",
  "kiv_outbox_claimable",
  "kiv_outbox_expired_leases",
  "kiv_decisions_case_created",
  "kiv_decisions_reviewer_created",
  "kiv_decisions_engine_run_id",
  "kiv_case_events_case_created",
  "kiv_access_events_case_created",
  "kiv_access_events_artifact_id",
  "kiv_access_events_actor_created",
] as const;

export const KIV_FOUNDATION_NON_TABLE_OBJECTS = [
  "index:kiv_cases_one_active_per_specialist",
  "index:kiv_cases_status_created",
  "index:kiv_rate_limit_buckets_updated",
  "index:kiv_consents_specialist_created",
  "index:kiv_artifacts_case_created",
  "index:kiv_artifacts_retention",
  "index:kiv_challenges_case_expiry",
  "index:kiv_engine_runs_case_created",
  "index:kiv_outbox_case_id",
  "index:kiv_outbox_artifact_id",
  "index:kiv_outbox_claimable",
  "index:kiv_outbox_expired_leases",
  "index:kiv_decisions_case_created",
  "index:kiv_decisions_reviewer_created",
  "index:kiv_decisions_engine_run_id",
  "index:kiv_case_events_case_created",
  "index:kiv_access_events_case_created",
  "index:kiv_access_events_artifact_id",
  "index:kiv_access_events_actor_created",
  "function:kiv_guard_case_status_transition()",
  "trigger:kiv_cases_guard_update",
] as const;

export const KIV_FOUNDATION_EXPECTED_OBJECTS = [
  ...KIV_FOUNDATION_TABLES.map((name) => `table:${name}`),
  ...KIV_FOUNDATION_NON_TABLE_OBJECTS,
] as const;

export type KivLedgerStatus = "running" | "failed" | "applied";
export type KivSchemaPresence = "empty" | "partial" | "complete";
export type KivMigrationAction =
  | "apply"
  | "skip_already_applied"
  | "refuse_untracked_schema"
  | "refuse_interrupted"
  | "refuse_previous_failure"
  | "refuse_unknown_status"
  | "refuse_checksum_mismatch"
  | "refuse_incomplete_schema";

export interface KivMigrationLedgerRecord {
  status: string;
  checksum: string;
}

/**
 * Decide whether a one-time KIV migration may run. Any ambiguous or partially
 * recorded state is intentionally a hard stop; operators must inspect it.
 */
export function decideKivFoundationMigration(input: {
  ledger: KivMigrationLedgerRecord | null;
  expectedChecksum: string;
  schemaPresence: KivSchemaPresence;
}): KivMigrationAction {
  const { ledger, expectedChecksum, schemaPresence } = input;
  if (!ledger) {
    return schemaPresence === "empty" ? "apply" : "refuse_untracked_schema";
  }
  if (ledger.status === "running") return "refuse_interrupted";
  if (ledger.status === "failed") return "refuse_previous_failure";
  if (ledger.status !== "applied") return "refuse_unknown_status";
  if (ledger.checksum !== expectedChecksum) return "refuse_checksum_mismatch";
  if (schemaPresence !== "complete") return "refuse_incomplete_schema";
  return "skip_already_applied";
}

export function getKivSchemaPresence(presentCount: number, expectedCount: number): KivSchemaPresence {
  if (!Number.isInteger(presentCount) || !Number.isInteger(expectedCount) || expectedCount < 1 || presentCount < 0 || presentCount > expectedCount) {
    throw new RangeError("Invalid KIV schema object counts");
  }
  if (presentCount === 0) return "empty";
  if (presentCount === expectedCount) return "complete";
  return "partial";
}
