import { isUuid } from "../validation/identifiers";

export const MAX_REFUND_REVIEW_CASES = 100;
const MAX_STATEMENT_ROWS = 5_000;
const MAX_TOMAN = 1_000_000_000n;
// Test scope by design: no provider/merchant schema has been approved.
export const SYNTHETIC_REFUND_SCOPE = { provider: "mock", accountScope: "synthetic-refund-account-v1", currency: "TOMAN" } as const;

type RefundStatementRow = {
  correlationId: string;
  captureRef: string;
  refundRef: string;
  amountMinor: bigint;
  occurredAtMs: number;
  status: "completed" | "pending" | "rejected" | "reversed";
};
export type RefundEvidenceStatement = typeof SYNTHETIC_REFUND_SCOPE & {
  fromMs: number;
  untilMs: number;
  rows: readonly RefundStatementRow[];
};
type BaseCase = { correlationId: string; captureRef: string; amountMinor: bigint; earliestAtMs: number };
export type RefundEvidenceCase = BaseCase & ({ stage: "processing" } |
  { stage: "recorded"; refundRef: string; recordedAtMs: number });

export function isRefundEvidenceTime(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 8_640_000_000_000_000;
}
function isRef(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 255 && value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value);
}
function isAmount(value: unknown): value is bigint {
  return typeof value === "bigint" && value >= 1n && value <= MAX_TOMAN;
}

export function validateRefundEvidenceStatement(statement: RefundEvidenceStatement) {
  if (statement?.provider !== SYNTHETIC_REFUND_SCOPE.provider || statement.accountScope !== SYNTHETIC_REFUND_SCOPE.accountScope ||
      statement.currency !== SYNTHETIC_REFUND_SCOPE.currency || !isRefundEvidenceTime(statement.fromMs) ||
      !isRefundEvidenceTime(statement.untilMs) || statement.fromMs >= statement.untilMs ||
      !Array.isArray(statement.rows) || statement.rows.length > MAX_STATEMENT_ROWS) throw new Error("REFUND_EVIDENCE_SCOPE_INVALID");
  for (const row of statement.rows) {
    if (!isUuid(row?.correlationId) || !isRef(row.captureRef) || !isRef(row.refundRef) || row.captureRef === row.refundRef ||
        !isAmount(row.amountMinor) || !isRefundEvidenceTime(row.occurredAtMs) || row.occurredAtMs < statement.fromMs ||
        row.occurredAtMs >= statement.untilMs || !["completed", "pending", "rejected", "reversed"].includes(row.status)) {
      throw new Error("REFUND_EVIDENCE_ROW_INVALID");
    }
  }
}

type Finding = "statement_missing" | "ambiguous_reference" | "capture_reference_mismatch" | "refund_reference_mismatch"
  | "amount_mismatch" | "event_too_early" | "provider_pending" | "provider_rejected" | "provider_reversed"
  | "recorded_match_candidate" | "processing_match_candidate";

/** A synthetic evidence comparison, not authentication, reconciliation
 * resolution, or permission to retry. Uses report slots, never raw identifiers. */
export function reviewRefundEvidence(cases: readonly RefundEvidenceCase[], statement: RefundEvidenceStatement) {
  validateRefundEvidenceStatement(statement);
  if (!Array.isArray(cases) || cases.length > MAX_REFUND_REVIEW_CASES) throw new Error("REFUND_EVIDENCE_CASES_INVALID");
  const caseIds = new Set<string>();
  const internalRefundRefs = new Map<string, number>();
  const internalCaptureRefs = new Map<string, number>();
  for (const c of cases) {
    if (!isUuid(c?.correlationId) || !isRef(c.captureRef) || !isAmount(c.amountMinor) || !isRefundEvidenceTime(c.earliestAtMs) ||
        c.earliestAtMs >= statement.untilMs || !["processing", "recorded"].includes(c.stage) ||
        (c.stage === "recorded" && (!isRef(c.refundRef) || c.refundRef === c.captureRef || !isRefundEvidenceTime(c.recordedAtMs) ||
          c.recordedAtMs < c.earliestAtMs || c.recordedAtMs >= statement.untilMs))) throw new Error("REFUND_EVIDENCE_CASE_INVALID");
    const id = c.correlationId.toLowerCase();
    if (caseIds.has(id)) throw new Error("REFUND_EVIDENCE_CASES_INVALID");
    caseIds.add(id);
    internalCaptureRefs.set(c.captureRef, (internalCaptureRefs.get(c.captureRef) ?? 0) + 1);
    if (c.stage === "recorded") internalRefundRefs.set(c.refundRef, (internalRefundRefs.get(c.refundRef) ?? 0) + 1);
  }

  const statementRefs = new Map<string, number>();
  const statementCaptureRefs = new Map<string, number>();
  const byCorrelation = new Map<string, RefundStatementRow[]>();
  let outOfCohortRows = 0;
  for (const row of statement.rows) {
    const key = row.correlationId.toLowerCase();
    const group = byCorrelation.get(key) ?? [];
    group.push(row);
    byCorrelation.set(key, group);
    statementRefs.set(row.refundRef, (statementRefs.get(row.refundRef) ?? 0) + 1);
    statementCaptureRefs.set(row.captureRef, (statementCaptureRefs.get(row.captureRef) ?? 0) + 1);
    if (!caseIds.has(key)) outOfCohortRows++;
  }
  const finding = (c: RefundEvidenceCase): Finding => {
    const group = byCorrelation.get(c.correlationId.toLowerCase()) ?? [];
    if (group.length > 1 || (internalCaptureRefs.get(c.captureRef) ?? 0) > 1 ||
        (c.stage === "recorded" && (internalRefundRefs.get(c.refundRef) ?? 0) > 1)) return "ambiguous_reference";
    const [row] = group;
    if (!row) return c.stage === "recorded" && statementRefs.has(c.refundRef) ? "ambiguous_reference" : "statement_missing";
    if (statementRefs.get(row.refundRef) !== 1 || statementCaptureRefs.get(row.captureRef) !== 1 || (internalRefundRefs.has(row.refundRef) &&
        (c.stage !== "recorded" || row.refundRef !== c.refundRef))) return "ambiguous_reference";
    if (row.captureRef !== c.captureRef) return "capture_reference_mismatch";
    if (c.stage === "recorded" && row.refundRef !== c.refundRef) return "refund_reference_mismatch";
    if (row.amountMinor !== c.amountMinor) return "amount_mismatch";
    if (row.occurredAtMs < c.earliestAtMs) return "event_too_early";
    if (row.status === "pending") return "provider_pending";
    if (row.status === "rejected") return "provider_rejected";
    if (row.status === "reversed") return "provider_reversed";
    return c.stage === "recorded" ? "recorded_match_candidate" : "processing_match_candidate";
  };
  return {
    kind: "synthetic_refund_evidence_review" as const,
    version: 1 as const,
    evidenceStatus: "not_authenticated" as const,
    actionAuthorized: false as const,
    outOfCohortRows,
    rows: cases.map((c, slot) => ({ slot, finding: finding(c) })),
  };
}
