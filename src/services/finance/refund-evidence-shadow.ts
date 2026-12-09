import { sql } from "drizzle-orm";
import { db } from "@/db";
import { isUuid } from "@/core/validation/identifiers";
import { MAX_REFUND_REVIEW_CASES, reviewRefundEvidence, validateRefundEvidenceStatement,
  type RefundEvidenceCase, type RefundEvidenceStatement } from "@/core/finance/refund-evidence-review";
import { captureShadowEnabled } from "./capture-shadow-journal";

/** Current test-only snapshot. No API, gateway calls, legacy updates or
 * terminal postings. An explicit cohort avoids implying global completeness. */
export async function reviewShadowRefundStatement(refundIds: readonly string[], statement: RefundEvidenceStatement) {
  if (!captureShadowEnabled("mock")) throw new Error("SHADOW_REFUND_REVIEW_DISABLED");
  if (!Array.isArray(refundIds) || refundIds.length < 1 || refundIds.length > MAX_REFUND_REVIEW_CASES ||
      !Array.from(refundIds).every(isUuid)) throw new Error("SHADOW_REFUND_REVIEW_SCOPE_INVALID");
  const scope = refundIds.map((id) => id.toLowerCase());
  if (new Set(scope).size !== scope.length) throw new Error("SHADOW_REFUND_REVIEW_SCOPE_INVALID");
  validateRefundEvidenceStatement(statement);
  const evidence = { ...statement, rows: statement.rows.map((row) => ({ ...row })) };
  const cases = await db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL statement_timeout = '5s'`);
    const { rows } = await tx.execute(sql`
      SELECT r.id::text AS id, r.status, r.provider_reference, c.provider_ref AS capture_ref,
        c.gross_minor::text AS gross,
        floor(extract(epoch FROM c.captured_at) * 1000)::text AS captured_ms,
        floor(extract(epoch FROM r.updated_at) * 1000)::text AS updated_ms,
        floor(extract(epoch FROM r.completed_at) * 1000)::text AS completed_ms,
        p.status AS payment_status, e.status AS escrow_status, o.outcome,
        o.refund_id::text AS outcome_refund_id, o.provider_refund_ref,
        r.completed_at IS NOT DISTINCT FROM o.effective_at AS completion_matches
      FROM public.refunds r
      JOIN karixo_finance_shadow.captures c ON c.payment_id = r.payment_id AND c.provider = 'mock'
      JOIN public.payments p ON p.id = c.payment_id AND p.request_id = r.request_id AND p.provider = c.provider
      JOIN public.transactions t ON t.id = c.transaction_id AND t.payment_id = p.id AND t.request_id = r.request_id
      JOIN public.escrows e ON e.transaction_id = t.id AND e.request_id = r.request_id
      JOIN public.specialist_profiles sp ON sp.id = e.specialist_id AND sp.user_id = c.specialist_user_id
      JOIN public.client_profiles cp ON cp.id = e.client_id AND cp.user_id = c.customer_user_id
      LEFT JOIN karixo_finance_shadow.capture_outcomes o ON o.payment_id = c.payment_id
      WHERE r.id IN (${sql.join(scope.map((id) => sql`${id}::uuid`), sql`, `)})
        AND NOT r.is_partial AND r.currency = c.currency AND p.currency = c.currency
        AND r.amount = c.gross_minor AND coalesce(r.amount_minor, r.amount) = c.gross_minor
        AND p.amount + p.customer_fee_amount = c.gross_minor AND p.gateway_ref = c.provider_ref
        AND e.settlement_amount = c.specialist_payable_minor AND p.settlement_amount = c.specialist_payable_minor
        AND r.customer_id = c.customer_user_id AND p.user_id = c.customer_user_id AND t.user_id = c.customer_user_id
        AND t.type = 'payment' AND t.status = 'paid' AND t.gateway_ref = c.provider_ref
        AND (o.escrow_id IS NULL OR o.escrow_id = e.id)
        AND isfinite(r.updated_at) AND (r.completed_at IS NULL OR isfinite(r.completed_at))
    `);
    const byId = new Map(rows.map((row) => [row.id, row]));
    return scope.map((id): RefundEvidenceCase => {
      const r = byId.get(id);
      if (!r || typeof r.capture_ref !== "string" || typeof r.gross !== "string" || typeof r.captured_ms !== "string" ||
          typeof r.updated_ms !== "string") throw new Error("SHADOW_REFUND_REVIEW_STATE_DRIFT");
      const common = { correlationId: id, captureRef: r.capture_ref, amountMinor: BigInt(r.gross) };
      if (r.status === "processing" && r.payment_status === "refund_processing" && r.escrow_status === "refund_processing" &&
          r.outcome === null && r.provider_reference === null && r.completed_ms === null && Number(r.updated_ms) >= Number(r.captured_ms)) {
        // There is no immutable claim timestamp on the legacy row; updated_at
        // here is a conservative current test-fixture lower bound, not history.
        return { ...common, stage: "processing", earliestAtMs: Number(r.updated_ms) };
      }
      if (r.status === "completed" && r.payment_status === "refunded" && r.escrow_status === "refunded" &&
          r.outcome === "full_refund" && r.outcome_refund_id === id && r.completion_matches === true &&
          typeof r.completed_ms === "string" && typeof r.provider_reference === "string" && r.provider_reference === r.provider_refund_ref) {
        return { ...common, stage: "recorded", refundRef: r.provider_reference, earliestAtMs: Number(r.captured_ms), recordedAtMs: Number(r.completed_ms) };
      }
      throw new Error("SHADOW_REFUND_REVIEW_STATE_DRIFT");
    });
  }, { accessMode: "read only", isolationLevel: "repeatable read" });
  return reviewRefundEvidence(cases, evidence);
}
