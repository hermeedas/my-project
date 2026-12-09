import { sql } from "drizzle-orm";
import type { db } from "@/db";
import { captureShadowEnabled } from "./capture-shadow-journal";

type Conn = Pick<typeof db, "execute">;

type Outcome =
  | { kind: "full_refund"; id: string }
  | { kind: "payable_release"; id: string };

export function validRefundReference(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 255 &&
    value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value);
}

/** Used while the escrow and payment are locked, before any synthetic refund call. */
export async function hasRefundableShadowCapture(conn: Conn, paymentId: string, escrowId: string, gross: bigint) {
  const matched = await conn.execute(sql`
    SELECT 1 FROM karixo_finance_shadow.captures c
    JOIN public.escrows e ON e.transaction_id = c.transaction_id
    JOIN public.specialist_profiles sp ON sp.id = e.specialist_id AND sp.user_id = c.specialist_user_id
    LEFT JOIN karixo_finance_shadow.capture_outcomes o ON o.payment_id = c.payment_id
    WHERE c.payment_id = ${paymentId} AND e.id = ${escrowId}::uuid AND c.provider = 'mock'
      AND c.gross_minor = ${gross.toString()}::bigint AND e.settlement_amount = c.specialist_payable_minor
      AND o.payment_id IS NULL`);
  return matched.rows.length === 1;
}

/** Candidate is always inert outside the explicit mock test run. Call inside
 * the transaction that finalized the corresponding legacy status. */
export async function postShadowOutcome(conn: Conn, escrowId: string, outcome: Outcome) {
  if (!captureShadowEnabled("mock")) throw new Error("SHADOW_OUTCOME_DISABLED");
  const source = sql`FROM karixo_finance_shadow.captures c
    JOIN public.payments p ON p.id = c.payment_id AND p.provider = c.provider
    JOIN public.escrows e ON e.transaction_id = c.transaction_id AND e.request_id = p.request_id
    JOIN public.specialist_profiles sp ON sp.id = e.specialist_id AND sp.user_id = c.specialist_user_id
    JOIN public.client_profiles cp ON cp.id = e.client_id AND cp.user_id = c.customer_user_id`;
  const captureMatch = sql`e.id = ${escrowId}::uuid AND c.provider = 'mock' AND c.currency = p.currency
    AND e.settlement_amount = c.specialist_payable_minor AND p.user_id = c.customer_user_id`;
  const bound = outcome.kind === "full_refund" ? sql`
    SELECT c.payment_id, e.id AS escrow_id, 'full_refund' AS outcome, r.id AS refund_id,
      NULL::uuid AS release_transaction_id, r.provider_reference AS provider_refund_ref, r.completed_at AS effective_at
    ${source}
    JOIN public.refunds r ON r.payment_id = p.id AND r.request_id = e.request_id
    WHERE ${captureMatch} AND r.id = ${outcome.id}::uuid AND r.status = 'completed'
      AND e.status = 'refunded' AND p.status = 'refunded' AND r.customer_id = c.customer_user_id
      AND NOT r.is_partial AND r.currency = c.currency AND r.amount = c.gross_minor
      AND COALESCE(r.amount_minor, r.amount) = c.gross_minor` : sql`
    SELECT c.payment_id, e.id AS escrow_id, 'payable_release' AS outcome, NULL::uuid AS refund_id,
      t.id AS release_transaction_id, NULL::text AS provider_refund_ref, t.settled_at AS effective_at
    ${source}
    JOIN public.transactions t ON t.request_id = e.request_id AND t.user_id = c.specialist_user_id
    WHERE ${captureMatch} AND t.id = ${outcome.id}::uuid AND t.type = 'settlement' AND t.status = 'settled'
      AND t.method = 'manual_settlement' AND e.status = 'settled' AND t.settled_at = e.released_at
      AND t.amount = c.specialist_payable_minor AND c.specialist_payable_minor > 0`;
  const inserted = await conn.execute(sql`
    INSERT INTO karixo_finance_shadow.capture_outcomes
      (payment_id, escrow_id, outcome, refund_id, release_transaction_id, provider_refund_ref, effective_at)
    ${bound}
    ON CONFLICT (payment_id) DO NOTHING RETURNING payment_id`);
  if (inserted.rows.length === 1) return "inserted" as const;
  const existing = await conn.execute(sql`
    SELECT 1 FROM (${bound}) b JOIN karixo_finance_shadow.capture_outcomes o USING (payment_id)
    WHERE (b.escrow_id, b.outcome, b.refund_id, b.release_transaction_id, b.provider_refund_ref, b.effective_at)
      IS NOT DISTINCT FROM (o.escrow_id, o.outcome, o.refund_id, o.release_transaction_id, o.provider_refund_ref, o.effective_at)`);
  if (existing.rows.length === 1) return "existing" as const;
  throw new Error("SHADOW_OUTCOME_CONFLICT");
}
