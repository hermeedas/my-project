import { sql } from "drizzle-orm";
import type { db } from "@/db";
import { syntheticDestinationToken } from "./payout-evidence-fixture";
import { captureShadowEnabled } from "./capture-shadow-journal";

type Conn = Pick<typeof db, "execute">;

/** Reject instead of truncating: the exact submitted reference is the key. */
export function parseManualTransferReference(value: unknown): string | null {
  if (typeof value !== "string" || /[\p{Cc}\p{Cf}]/u.test(value)) return null;
  const ref = value.trim();
  return ref.length >= 4 && ref.length <= 255 ? ref : null;
}

/** Caller already holds the specialist's wallet lock and owns the transaction.
 * Compare ONLY mock shadow releases and reservations in the same cohort. */
export async function hasShadowPayoutBudget(conn: Conn, userId: string, amount: bigint) {
  if (!captureShadowEnabled("mock") || amount < 50_000n || amount > 1_000_000_000n) return false;
  const result = await conn.execute(sql`
    SELECT COALESCE((SELECT sum(c.specialist_payable_minor)
      FROM karixo_finance_shadow.capture_outcomes o
      JOIN karixo_finance_shadow.captures c USING (payment_id)
      WHERE o.outcome = 'payable_release' AND c.provider = 'mock' AND c.specialist_user_id = ${userId}), 0)
    - COALESCE((SELECT sum(r.amount_minor) FROM karixo_finance_shadow.payout_reservations r
      LEFT JOIN karixo_finance_shadow.payout_decisions d USING (settlement_id)
      WHERE r.specialist_user_id = ${userId} AND d.decision IS DISTINCT FROM 'rejected'), 0)
    >= ${amount.toString()}::bigint AS allowed`);
  return result.rows[0]?.allowed === true;
}

export async function postShadowPayoutReservation(conn: Conn, id: string, syntheticIban: string) {
  if (!captureShadowEnabled("mock")) throw new Error("SHADOW_PAYOUT_DISABLED");
  const token = syntheticDestinationToken(syntheticIban);
  const result = await conn.execute(sql`
    INSERT INTO karixo_finance_shadow.payout_reservations
      (settlement_id, transaction_id, specialist_user_id, amount_minor, currency, reserved_at, destination_token)
    SELECT s.id, t.id, sp.user_id, s.amount_minor, s.currency, s.created_at, ${token}
    FROM public.settlements s
    JOIN public.specialist_profiles sp ON sp.id = s.specialist_id
    JOIN public.transactions t ON t.id = s.transaction_id AND t.user_id = sp.user_id
    WHERE s.id = ${id}::uuid AND s.bank_info->>'iban' = ${syntheticIban} AND s.status = 'pending' AND t.status = 'created'
      AND t.type = 'settlement' AND t.method = 'manual_settlement' AND t.request_id IS NULL
      AND t.amount = s.amount AND t.settlement_amount = s.amount AND s.amount_minor = s.amount
    RETURNING settlement_id`);
  if (result.rows.length !== 1) throw new Error("SHADOW_PAYOUT_RESERVATION_CONFLICT");
}

export async function postShadowPayoutAction(conn: Conn, id: string, actorId: string, action: "approve" | "reject" | "complete") {
  if (!captureShadowEnabled("mock")) throw new Error("SHADOW_PAYOUT_DISABLED");
  const source = sql`FROM karixo_finance_shadow.payout_reservations r
    JOIN public.settlements s ON s.id = r.settlement_id AND s.transaction_id = r.transaction_id
    JOIN public.specialist_profiles sp ON sp.id = s.specialist_id AND sp.user_id = r.specialist_user_id
    JOIN public.transactions t ON t.id = r.transaction_id AND t.user_id = sp.user_id`;
  const bound = sql`s.id = ${id}::uuid AND r.amount_minor = s.amount AND r.amount_minor = s.amount_minor
    AND r.currency = s.currency AND t.amount = s.amount AND t.settlement_amount = s.amount`;
  const result = await conn.execute(action === "complete" ? sql`
    INSERT INTO karixo_finance_shadow.payout_confirmations
      (settlement_id, approver_id, checker_id, manual_ref, manual_recorded_at)
    SELECT s.id, s.approved_by, ${actorId}, s.provider_reference, s.processed_at
    ${source} WHERE ${bound} AND s.status = 'completed' AND t.status = 'settled'
      AND t.gateway_ref = s.provider_reference AND t.settled_at = s.processed_at
    RETURNING settlement_id` : sql`
    INSERT INTO karixo_finance_shadow.payout_decisions (settlement_id, decision, actor_id, decided_at)
    SELECT s.id, ${action === "approve" ? "approved" : "rejected"}, ${actorId}, s.updated_at
    ${source} WHERE ${bound} AND ${action === "approve" ? sql`s.status = 'processing' AND t.status = 'payment_pending' AND s.approved_by = ${actorId}`
      : sql`s.status = 'failed' AND t.status = 'cancelled' AND s.approved_by IS NULL`}
    RETURNING settlement_id`);
  if (result.rows.length !== 1) throw new Error("SHADOW_PAYOUT_ACTION_CONFLICT");
}
