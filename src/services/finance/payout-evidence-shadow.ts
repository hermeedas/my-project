import { sql } from "drizzle-orm";
import { db } from "@/db";
import { captureShadowEnabled } from "./capture-shadow-journal";
import { MAX_PAYOUT_REVIEW_ROWS, reviewPayoutEvidence, type PayoutCase, type PayoutEvidenceStatement } from "@/core/finance/payout-evidence-review";
import { SYNTHETIC_PAYOUT_SCOPE as SCOPE, syntheticDestinationToken } from "./payout-evidence-fixture";

/** Test-only, intentionally no HTTP route or provider integration. Read the
 * immutable mock lifecycle and the legacy destination needed for this test,
 * but use a DB-level read-only snapshot. No result impacts money state. */
export async function reviewShadowPayoutStatement(input: {
  asOfMs: number;
  processingReviewAfterMs: number;
  statement: PayoutEvidenceStatement;
}) {
  if (!captureShadowEnabled("mock")) throw new Error("SHADOW_PAYOUT_REVIEW_DISABLED");
  // Reject a wrong scope or oversized statement before touching the database.
  reviewPayoutEvidence({ ...input, scope: SCOPE, cases: [] });
  const cases = await db.transaction(async (tx) => {
    const result = await tx.execute(sql`
      SELECT r.settlement_id, r.amount_minor::text, r.currency, r.destination_token,
        floor(extract(epoch FROM d.decided_at) * 1000)::text AS approved_ms,
        c.manual_ref, floor(extract(epoch FROM c.manual_recorded_at) * 1000)::text AS recorded_ms,
        s.bank_info->>'iban' AS destination,
        s.status, s.approved_by, s.provider_reference,
        d.actor_id AS approver, s.amount = r.amount_minor AND s.amount_minor = r.amount_minor AND s.currency = r.currency AS amount_matches,
        s.processed_at IS NOT DISTINCT FROM c.manual_recorded_at AS time_matches
      FROM karixo_finance_shadow.payout_reservations r
      JOIN karixo_finance_shadow.payout_decisions d USING (settlement_id)
      JOIN public.settlements s ON s.id = r.settlement_id
      LEFT JOIN karixo_finance_shadow.payout_confirmations c USING (settlement_id)
      WHERE d.decision = 'approved' AND d.decided_at <= ${new Date(input.asOfMs).toISOString()}::timestamptz
      ORDER BY r.settlement_id LIMIT ${MAX_PAYOUT_REVIEW_ROWS + 1}`);
    if (result.rows.length > MAX_PAYOUT_REVIEW_ROWS) throw new Error("SHADOW_PAYOUT_REVIEW_LIMIT");
    return result.rows.map((row): PayoutCase => {
      // Current snapshot only, not an as-of time machine or historical report.
      // Any drift between legacy state and the mock journal needs review first.
      if (row.currency !== "TOMAN" || row.amount_matches !== true || row.time_matches !== true ||
          syntheticDestinationToken(String(row.destination)) !== row.destination_token || row.approver !== row.approved_by ||
          row.manual_ref !== row.provider_reference || row.status !== (row.manual_ref === null ? "processing" : "completed")) {
        throw new Error("SHADOW_PAYOUT_REVIEW_STATE_DRIFT");
      }
      const shared = { settlementId: String(row.settlement_id), amountMinor: BigInt(String(row.amount_minor)),
        destinationToken: String(row.destination_token), approvedAtMs: Number(row.approved_ms) };
      return row.manual_ref === null ? { ...shared, stage: "processing" }
        : { ...shared, stage: "manual_recorded", manualRef: String(row.manual_ref), recordedAtMs: Number(row.recorded_ms) };
    });
  }, { accessMode: "read only", isolationLevel: "repeatable read" });
  return reviewPayoutEvidence({ ...input, scope: SCOPE, cases });
}
