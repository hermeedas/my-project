import {
  decideKivFoundationMigration,
  getKivSchemaPresence,
  KIV_FOUNDATION_EXPECTED_OBJECTS,
} from "@/core/kiv/migration-state";

let passed = 0;
let failed = 0;

function check(name: string, condition: boolean, detail?: unknown) {
  if (condition) {
    passed++;
    console.log(`✅ ${name}`);
  } else {
    failed++;
    console.error(`❌ ${name}`, detail ?? "");
  }
}

function main() {
  const checksum = "a".repeat(64);
  const applied = { status: "applied", checksum };
  const complete = getKivSchemaPresence(KIV_FOUNDATION_EXPECTED_OBJECTS.length, KIV_FOUNDATION_EXPECTED_OBJECTS.length);
  const partial = getKivSchemaPresence(1, KIV_FOUNDATION_EXPECTED_OBJECTS.length);
  const empty = getKivSchemaPresence(0, KIV_FOUNDATION_EXPECTED_OBJECTS.length);

  check("one empty, untracked KIV database may run the migration", decideKivFoundationMigration({ ledger: null, expectedChecksum: checksum, schemaPresence: empty }) === "apply");
  check("a second run with matching applied ledger is a no-op", decideKivFoundationMigration({ ledger: applied, expectedChecksum: checksum, schemaPresence: complete }) === "skip_already_applied");
  check("pre-existing KIV objects without a ledger are never replayed", decideKivFoundationMigration({ ledger: null, expectedChecksum: checksum, schemaPresence: partial }) === "refuse_untracked_schema");
  check("even a complete but untracked schema requires operator reconciliation", decideKivFoundationMigration({ ledger: null, expectedChecksum: checksum, schemaPresence: complete }) === "refuse_untracked_schema");
  check("a durable running marker detects an interrupted invocation", decideKivFoundationMigration({ ledger: { status: "running", checksum }, expectedChecksum: checksum, schemaPresence: complete }) === "refuse_interrupted");
  check("a failed invocation is never retried automatically", decideKivFoundationMigration({ ledger: { status: "failed", checksum }, expectedChecksum: checksum, schemaPresence: empty }) === "refuse_previous_failure");
  check("an unknown ledger state fails closed", decideKivFoundationMigration({ ledger: { status: "retry", checksum }, expectedChecksum: checksum, schemaPresence: complete }) === "refuse_unknown_status");
  check("changed migration bytes fail the checksum guard", decideKivFoundationMigration({ ledger: applied, expectedChecksum: "b".repeat(64), schemaPresence: complete }) === "refuse_checksum_mismatch");
  check("an applied ledger with missing schema objects is not reported as healthy", decideKivFoundationMigration({ ledger: applied, expectedChecksum: checksum, schemaPresence: partial }) === "refuse_incomplete_schema");

  let invalidCountsRejected = false;
  try {
    getKivSchemaPresence(KIV_FOUNDATION_EXPECTED_OBJECTS.length + 1, KIV_FOUNDATION_EXPECTED_OBJECTS.length);
  } catch (error) {
    invalidCountsRejected = error instanceof RangeError;
  }
  check("invalid schema inspection counts are rejected", invalidCountsRejected);
  check("migration status covers tables, indexes, trigger and function", KIV_FOUNDATION_EXPECTED_OBJECTS.length === 31, KIV_FOUNDATION_EXPECTED_OBJECTS.length);

  console.log(`\nKIV migration-runner state checks: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main();
