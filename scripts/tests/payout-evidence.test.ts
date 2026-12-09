import assert from "node:assert/strict";
import test from "node:test";
import { reviewPayoutEvidence, type BankEvidenceRow, type PayoutCase, type PayoutEvidenceScope } from "../../src/core/finance/payout-evidence-review";
import { syntheticDestinationToken } from "../../src/services/finance/payout-evidence-fixture";

const scope: PayoutEvidenceScope = { sourceId: "bank-fixture", debitAccountScope: "acct-fixture", currency: "TOMAN" };
const token = "a".repeat(64);
const reviewWindow = { asOfMs: 200, processingReviewAfterMs: 20, scope };
const statement = { scope, fromMs: 10, untilMs: 180, rows: [] as BankEvidenceRow[] };
const item = (id: string, manualRef: string): PayoutCase => ({ settlementId: id, approvedAtMs: 50, recordedAtMs: 181,
  amountMinor: 50_000n, destinationToken: token, stage: "manual_recorded", manualRef });
const bank = (transferRef: string, overrides: Partial<BankEvidenceRow> = {}): BankEvidenceRow => ({ transferRef,
  valueAtMs: 100, amountMinor: 50_000n, destinationToken: token, status: "booked", ...overrides });
const run = (cases: PayoutCase[], rows: BankEvidenceRow[]) => reviewPayoutEvidence({ ...reviewWindow, cases, statement: { ...statement, rows } });

test("only an exact, unique booked reference becomes a candidate (not authenticated)", () => {
  const result = run([item("ok", "match-ref"), item("value", "bad-amount"), item("to", "bad-destination"), item("date", "wrong-date"), item("missing", "not-in-bank")], [
    bank("match-ref"), bank("bad-amount", { amountMinor: 50_001n }), bank("bad-destination", { destinationToken: "b".repeat(64) }), bank("wrong-date", { valueAtMs: 49 }), bank("bank-only"),
  ]);
  assert.deepEqual(result.reviews.map((r) => r.code), ["match_candidate", "statement_amount_mismatch", "statement_destination_mismatch", "statement_predates_approval", "outside_coverage_or_not_booked"]);
  assert.equal(result.evidenceStatus, "not_authenticated");
  assert.equal(result.unmatchedStatementReferences, 1);
  assert.doesNotMatch(JSON.stringify(result), /match-ref|bank-only|bad-destination|50000/);
});

test("processing without reference never matches, even if row amount and destination match", () => {
  const queued = { settlementId: "q1", amountMinor: 50_000n, destinationToken: token, stage: "processing" } as const;
  const result = run([{ ...queued, approvedAtMs: 180 }, { ...queued, settlementId: "q2", approvedAtMs: 190 }], [bank("orphan-match")]);
  assert.deepEqual(result.reviews.map((r) => r.code), ["processing_needs_review", "awaiting_manual_reference"]);
  assert.equal(result.unmatchedStatementReferences, 1);
});

test("duplicate evidence is ambiguous; rejected and returned only go to review", () => {
  const result = run([item("d1", "dup-internal"), item("d2", "dup-internal"), item("d3", "dup-bank"), item("r1", "rejected"), item("r2", "returned"), item("p1", "pending")], [
    bank("dup-internal"), bank("dup-bank"), bank("dup-bank"), bank("rejected", { status: "rejected" }), bank("returned", { status: "returned" }), bank("pending", { status: "pending" }),
  ]);
  assert.deepEqual(result.reviews.map((r) => r.code), ["ambiguous_internal_reference", "ambiguous_internal_reference", "ambiguous_statement_reference", "bank_rejected_needs_review", "bank_returned_needs_review", "bank_pending"]);
  assert.equal(result.duplicateStatementReferences, 1);
});

test("mismatched account, excess rows, malformed money, and exclusive window end fail closed", () => {
  assert.throws(() => reviewPayoutEvidence({ ...reviewWindow, cases: [], statement: { ...statement, scope: { ...scope, debitAccountScope: "different" } } }), /SCOPE_MISMATCH/);
  assert.throws(() => run([], Array.from({ length: 5001 }, () => bank("same"))), /BOUNDS_INVALID/);
  assert.throws(() => run([], [bank("excluded", { valueAtMs: 180 })]), /BANK_ROW_INVALID/);
  assert.throws(() => run([], [bank("malformed", { amountMinor: 0n })]), /BANK_ROW_INVALID/);
  assert.throws(() => run([item("dup", "ref-a"), item("dup", "ref-b")], []), /CASE_INVALID/);
  assert.throws(() => run([], [bank("control\u202e")]), /BANK_ROW_INVALID/);
  assert.throws(() => syntheticDestinationToken("not-a-synthetic-destination"), /SYNTHETIC_DESTINATION_REQUIRED/);
  assert.notEqual(syntheticDestinationToken("IR000000000000000000000001"), syntheticDestinationToken("IR000000000000000000000002"));
});
