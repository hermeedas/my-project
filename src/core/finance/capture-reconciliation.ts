import { PLATFORM_CURRENCY } from "./money";

/** Input has already been authenticated and normalized by a future provider
 * adapter. This comparator cannot authenticate a statement or approve money. */
export interface CaptureEvidenceRow {
  providerRef: string;
  grossMinor: bigint;
  occurredAtMs: number;
}

export interface CaptureEvidenceBatch {
  provider: "mock" | "zibal" | "zarinpal";
  /** Operator-controlled merchant scope id, not merchant credentials. */
  accountScope: string;
  currency: typeof PLATFORM_CURRENCY;
  fromMs: number;
  untilMs: number;
  rows: readonly CaptureEvidenceRow[];
}

export type CaptureDiscrepancy = {
  providerRef: string;
  code: "duplicate_internal" | "duplicate_statement" | "missing_internal" | "missing_statement" | "gross_mismatch";
};

const MAX_ROWS = 100_000;
const MAX_MINOR = 1_000_000_000n;

function indexBatch(batch: CaptureEvidenceBatch) {
  const rows = new Map<string, { row: CaptureEvidenceRow; count: number }>();
  for (const row of batch.rows) {
    if (typeof row.providerRef !== "string" || !row.providerRef || row.providerRef.length > 255 ||
        row.providerRef !== row.providerRef.trim() || /[\u0000-\u001f\u007f]/.test(row.providerRef) ||
        typeof row.grossMinor !== "bigint" || row.grossMinor < 1n || row.grossMinor > MAX_MINOR ||
        !Number.isSafeInteger(row.occurredAtMs) || row.occurredAtMs < batch.fromMs || row.occurredAtMs >= batch.untilMs) {
      throw new Error("INVALID_CAPTURE_EVIDENCE_ROW");
    }
    const existing = rows.get(row.providerRef);
    if (existing) existing.count++;
    else rows.set(row.providerRef, { row, count: 1 });
  }
  return rows;
}

/** Only compare like-for-like completed gross captures in one UTC half-open
 * window. Duplicates are ambiguous and never matched by arbitrarily picking a
 * row. A missing statement is unresolved, not evidence of failed payment. */
export function compareCaptureEvidence(internal: CaptureEvidenceBatch, statement: CaptureEvidenceBatch) {
  for (const batch of [internal, statement]) {
    if (!["mock", "zibal", "zarinpal"].includes(batch.provider) || batch.currency !== PLATFORM_CURRENCY ||
        typeof batch.accountScope !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(batch.accountScope) ||
        !Number.isSafeInteger(batch.fromMs) || !Number.isSafeInteger(batch.untilMs) || batch.fromMs >= batch.untilMs ||
        batch.rows.length > MAX_ROWS) throw new Error("INVALID_CAPTURE_EVIDENCE_SCOPE");
  }
  if (internal.provider !== statement.provider || internal.accountScope !== statement.accountScope ||
      internal.fromMs !== statement.fromMs || internal.untilMs !== statement.untilMs) throw new Error("CAPTURE_EVIDENCE_SCOPE_MISMATCH");
  const expected = indexBatch(internal);
  const observed = indexBatch(statement);
  const discrepancies: CaptureDiscrepancy[] = [];
  let matched = 0;
  for (const providerRef of new Set([...expected.keys(), ...observed.keys()])) {
    const a = expected.get(providerRef);
    const b = observed.get(providerRef);
    if (a && a.count > 1) discrepancies.push({ providerRef, code: "duplicate_internal" });
    if (b && b.count > 1) discrepancies.push({ providerRef, code: "duplicate_statement" });
    if ((a && a.count > 1) || (b && b.count > 1)) continue;
    if (!a) discrepancies.push({ providerRef, code: "missing_internal" });
    else if (!b) discrepancies.push({ providerRef, code: "missing_statement" });
    else if (a.row.grossMinor !== b.row.grossMinor) discrepancies.push({ providerRef, code: "gross_mismatch" });
    else matched++;
  }
  return { matched, discrepancies };
}
