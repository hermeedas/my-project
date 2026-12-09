import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { disputes, escrows, refunds, wallets } from "@/db/schema";
import { isUuid } from "@/core/validation/identifiers";
import { inspectCaptureLedger } from "@/services/wallet/wallet-service";
import { readEscrowCapturedPayable } from "./escrow-capture-binding";
import { computePayables, PayableLedgerIntegrityError } from "./ledger-service";

const MAX_CASES = 50;
const reviewableStates = new Set(["held_in_escrow", "service_completed", "release_requested"]);

export type LegacyPayableFinding =
  | "escrow_missing"
  | "outside_pending_review"
  | "refund_processing_reconcile"
  | "nonclosed_dispute"
  | "active_refund_case"
  | "capture_lineage_unverified"
  | "capture_line_missing"
  | "capture_lines_conflict"
  | "capture_line_mismatch"
  | "payable_row_missing"
  | "aggregate_invalid"
  | "aggregate_short"
  | "internal_checks_match";

/** Current-state diagnostic for an explicitly reviewed selection of escrow
 * IDs. Not a route, backfill, settlement queue, or confirmation of payment. */
export async function reviewLegacyPayableCases(escrowIds: readonly string[]) {
  if (!Array.isArray(escrowIds) || escrowIds.length < 1 || escrowIds.length > MAX_CASES ||
      !Array.from(escrowIds).every(isUuid)) throw new Error("LEGACY_PAYABLE_REVIEW_SCOPE_INVALID");
  const scope = escrowIds.map((id) => id.toLowerCase());
  if (new Set(scope).size !== scope.length) throw new Error("LEGACY_PAYABLE_REVIEW_SCOPE_INVALID");

  const rows = await db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL statement_timeout = '5s'`);
    // transaction_timeout was introduced in PG17; keep the report usable on PG16.
    const deadline = performance.now() + 20_000;
    const checkDeadline = () => {
      if (performance.now() >= deadline) throw new Error("LEGACY_PAYABLE_REVIEW_TIMEOUT");
    };
    const observed = await tx.select().from(escrows).where(inArray(escrows.id, scope));
    const indexed = new Map(observed.map((row) => [row.id, row]));
    const requestIds = [...new Set(observed.map((row) => row.requestId))];
    const disputeRequests = new Set<string>();
    const activeRefundRequests = new Set<string>();
    const processingRefundRequests = new Set<string>();
    if (requestIds.length) {
      const openCases = await tx.selectDistinct({ requestId: disputes.requestId }).from(disputes).where(and(
        inArray(disputes.requestId, requestIds), ne(disputes.status, "closed"),
      ));
      for (const row of openCases) disputeRequests.add(row.requestId);
      const activeRefunds = await tx.selectDistinct({ requestId: refunds.requestId, status: refunds.status }).from(refunds).where(and(
        inArray(refunds.requestId, requestIds), inArray(refunds.status, ["requested", "under_review", "approved", "processing"]),
      ));
      for (const row of activeRefunds) {
        activeRefundRequests.add(row.requestId);
        if (row.status === "processing") processingRefundRequests.add(row.requestId);
      }
    }
    const entries: { slot: number; findings: LegacyPayableFinding[] }[] = [];
    for (const [slot, id] of scope.entries()) {
      checkDeadline();
      const row = indexed.get(id);
      const findings: LegacyPayableFinding[] = [];
      entries.push({ slot, findings });
      if (!row) { findings.push("escrow_missing"); continue; }
      if (row.status === "refund_processing" || processingRefundRequests.has(row.requestId)) {
        findings.push("refund_processing_reconcile");
        // Do not infer retryability or a legacy missing line during an in-flight outcome.
        continue;
      }
      if (!reviewableStates.has(row.status)) { findings.push("outside_pending_review"); continue; }
      if (disputeRequests.has(row.requestId)) findings.push("nonclosed_dispute");
      if (activeRefundRequests.has(row.requestId)) findings.push("active_refund_case");
      const capture = await readEscrowCapturedPayable(tx, row, {
        allowedPaymentStates: ["paid", "held_in_escrow", "refund_requested"],
      });
      if (!capture) { findings.push("capture_lineage_unverified"); continue; }
      const ledger = await inspectCaptureLedger(tx, capture);
      if (ledger !== "capture_line_verified") { findings.push(ledger); continue; }
      const [account] = await tx.select({ id: wallets.id }).from(wallets).where(eq(wallets.userId, capture.userId)).limit(1);
      if (!account) { findings.push("payable_row_missing"); continue; }
      try {
        if ((await computePayables(tx, capture.userId)).pendingMinor < capture.amountMinor) findings.push("aggregate_short");
        else findings.push("internal_checks_match");
      } catch (error) {
        if (!(error instanceof PayableLedgerIntegrityError)) throw error;
        findings.push("aggregate_invalid");
      }
    }
    checkDeadline();
    return entries;
  }, { accessMode: "read only", isolationLevel: "repeatable read" });

  return {
    kind: "legacy_payable_case_review" as const,
    version: 1 as const,
    // Even perfect internal agreement is no substitute for external evidence.
    externalEvidence: "not_checked" as const,
    actionAuthorized: false as const,
    rows,
  };
}
