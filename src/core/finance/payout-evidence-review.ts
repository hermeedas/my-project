/** Normalized evidence only. No bank-specific parser, authenticity decision,
 * posting, lock release or retry is performed by this module. */
export interface PayoutEvidenceScope {
  sourceId: string;
  debitAccountScope: string;
  currency: "TOMAN";
}

export type PayoutCase = {
  settlementId: string;
  approvedAtMs: number;
  amountMinor: bigint;
  /** Opaque, domain-separated token from an approved normalization process. */
  destinationToken: string;
} & ({ stage: "processing" } | { stage: "manual_recorded"; manualRef: string; recordedAtMs: number });

export interface BankEvidenceRow {
  transferRef: string;
  amountMinor: bigint;
  destinationToken: string;
  valueAtMs: number;
  status: "booked" | "pending" | "rejected" | "returned";
}

export interface PayoutEvidenceStatement {
  scope: PayoutEvidenceScope;
  fromMs: number;
  untilMs: number;
  rows: readonly BankEvidenceRow[];
}

export type PayoutReviewCode =
  | "awaiting_manual_reference"
  | "processing_needs_review"
  | "outside_coverage_or_not_booked"
  | "ambiguous_internal_reference"
  | "ambiguous_statement_reference"
  | "statement_amount_mismatch"
  | "statement_destination_mismatch"
  | "statement_predates_approval"
  | "bank_pending"
  | "bank_rejected_needs_review"
  | "bank_returned_needs_review"
  | "match_candidate";

export const MAX_PAYOUT_REVIEW_ROWS = 5_000;
const IDENTIFIER = /^[a-zA-Z0-9_-]{1,100}$/;
const DESTINATION_TOKEN = /^[a-f0-9]{64}$/;
const REF_CONTROL = /[\p{Cc}\p{Cf}]/u;
const DAY_MS = 86_400_000;

function validMs(value: number) {
  return Number.isSafeInteger(value) && value >= 0 && value <= 253_402_300_799_999;
}

function validRef(value: string) {
  return typeof value === "string" && value === value.trim() && value.length >= 4 && value.length <= 255 && !REF_CONTROL.test(value);
}

function validAmount(amount: bigint) {
  return typeof amount === "bigint" && amount >= 1n && amount <= 1_000_000_000n;
}

function validScope(scope: PayoutEvidenceScope) {
  return scope.currency === "TOMAN" && typeof scope.sourceId === "string" && typeof scope.debitAccountScope === "string" &&
    IDENTIFIER.test(scope.sourceId) && IDENTIFIER.test(scope.debitAccountScope);
}

/** Unique, booked, exact evidence is a candidate, not a verified payout.
 * Coverage is a data boundary, not proof that a report is complete. No
 * transfer is guessed for an in-flight case without an exact reference. */
export function reviewPayoutEvidence(input: {
  scope: PayoutEvidenceScope;
  asOfMs: number;
  processingReviewAfterMs: number;
  cases: readonly PayoutCase[];
  statement: PayoutEvidenceStatement;
}) {
  const { scope, asOfMs, processingReviewAfterMs, cases, statement } = input;
  if (!validScope(scope) || !validScope(statement.scope) || scope.sourceId !== statement.scope.sourceId ||
      scope.debitAccountScope !== statement.scope.debitAccountScope) throw new Error("PAYOUT_EVIDENCE_SCOPE_MISMATCH");
  if (!validMs(asOfMs) || !validMs(statement.fromMs) || !validMs(statement.untilMs) ||
      statement.fromMs >= statement.untilMs || statement.untilMs > asOfMs ||
      !Number.isSafeInteger(processingReviewAfterMs) || processingReviewAfterMs < 1 || processingReviewAfterMs > 90 * DAY_MS ||
      cases.length > MAX_PAYOUT_REVIEW_ROWS || statement.rows.length > MAX_PAYOUT_REVIEW_ROWS) throw new Error("PAYOUT_EVIDENCE_BOUNDS_INVALID");

  const byRef = new Map<string, { row: BankEvidenceRow; count: number }>();
  for (const row of statement.rows) {
    if (!validRef(row.transferRef) || !validAmount(row.amountMinor) || typeof row.destinationToken !== "string" ||
        !DESTINATION_TOKEN.test(row.destinationToken) || !validMs(row.valueAtMs) || row.valueAtMs < statement.fromMs ||
        row.valueAtMs >= statement.untilMs || !["booked", "pending", "rejected", "returned"].includes(row.status)) {
      throw new Error("PAYOUT_EVIDENCE_BANK_ROW_INVALID");
    }
    const prior = byRef.get(row.transferRef);
    if (prior) prior.count++;
    else byRef.set(row.transferRef, { row, count: 1 });
  }

  const usedIds = new Set<string>();
  const internalRefs = new Map<string, number>();
  for (const row of cases) {
    if (typeof row.settlementId !== "string" || !IDENTIFIER.test(row.settlementId) || usedIds.has(row.settlementId) ||
        !validMs(row.approvedAtMs) || row.approvedAtMs > asOfMs || !validAmount(row.amountMinor) ||
        typeof row.destinationToken !== "string" || !DESTINATION_TOKEN.test(row.destinationToken)) throw new Error("PAYOUT_EVIDENCE_CASE_INVALID");
    usedIds.add(row.settlementId);
    if (row.stage === "manual_recorded") {
      if (!validRef(row.manualRef) || !validMs(row.recordedAtMs) || row.recordedAtMs < row.approvedAtMs || row.recordedAtMs > asOfMs) {
        throw new Error("PAYOUT_EVIDENCE_CASE_INVALID");
      }
      internalRefs.set(row.manualRef, (internalRefs.get(row.manualRef) ?? 0) + 1);
    } else if (row.stage !== "processing") throw new Error("PAYOUT_EVIDENCE_CASE_INVALID");
  }

  function classify(item: PayoutCase): PayoutReviewCode {
    if (item.stage === "processing") return asOfMs - item.approvedAtMs >= processingReviewAfterMs ? "processing_needs_review" : "awaiting_manual_reference";
    if ((internalRefs.get(item.manualRef) ?? 0) > 1) return "ambiguous_internal_reference";
    const found = byRef.get(item.manualRef);
    if (!found) return "outside_coverage_or_not_booked";
    if (found.count > 1) return "ambiguous_statement_reference";
    const row = found.row;
    if (row.amountMinor !== item.amountMinor) return "statement_amount_mismatch";
    if (row.destinationToken !== item.destinationToken) return "statement_destination_mismatch";
    if (row.valueAtMs < item.approvedAtMs) return "statement_predates_approval";
    switch (row.status) {
      case "pending": return "bank_pending";
      case "rejected": return "bank_rejected_needs_review";
      case "returned": return "bank_returned_needs_review";
      case "booked": return "match_candidate";
    }
  }

  const reviews = cases.map((row) => ({ settlementId: row.settlementId, code: classify(row) }));
  return {
    evidenceStatus: "not_authenticated" as const,
    reviews,
    unmatchedStatementReferences: [...byRef.keys()].filter((ref) => !internalRefs.has(ref)).length,
    duplicateStatementReferences: [...byRef.values()].filter((item) => item.count > 1).length,
  };
}
