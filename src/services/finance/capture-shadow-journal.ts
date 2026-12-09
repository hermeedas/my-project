import { sql } from "drizzle-orm";
import type { db } from "@/db";
import { PLATFORM_CURRENCY, addMinor, toMinorAllowZero } from "@/core/finance/money";

type Conn = Pick<typeof db, "execute">;

/** Synthetic DB integration only; this flag is not a production rollout switch. */
export function captureShadowEnabled(provider: string | null): boolean {
  return process.env.NODE_ENV === "test" &&
    process.env.KARIXO_TEST_CAPTURE_JOURNAL === "true" && provider === "mock" &&
    process.env.CONTEXT !== "production";
}

export interface CaptureAllocation {
  gross: bigint;
  specialistPayable: bigint;
  platformFee: bigint;
}

export function allocateCapture(input: {
  principal: bigint;
  customerFee: string;
  specialistFee: string;
  quotedPlatformFee: string;
  quotedSpecialistPayable: string;
  verifiedGross: bigint;
}): CaptureAllocation {
  const customerFee = toMinorAllowZero(input.customerFee);
  const specialistFee = toMinorAllowZero(input.specialistFee);
  const platformFee = addMinor(customerFee, specialistFee);
  const specialistPayable = toMinorAllowZero(input.quotedSpecialistPayable);
  const gross = addMinor(input.principal, customerFee);
  if (input.principal <= 0n || gross !== input.verifiedGross || specialistFee > input.principal ||
      input.principal - specialistFee !== specialistPayable ||
      platformFee !== toMinorAllowZero(input.quotedPlatformFee)) {
    throw new Error("CAPTURE_ALLOCATION_MISMATCH");
  }
  return { gross, specialistPayable, platformFee };
}

/**
 * Caller supplies the existing confirmation transaction. Never writes to the
 * live balance tables. Payment and transaction IDs are checked together; the
 * second SELECT (READ COMMITTED) can observe a concurrent committed replay.
 */
export async function postShadowCapture(conn: Conn, input: {
  paymentId: string;
  transactionId: string;
  specialistUserId: string;
  allocation: CaptureAllocation;
}): Promise<"inserted" | "existing"> {
  const { paymentId, transactionId, specialistUserId, allocation } = input;
  const bound = sql`SELECT p.id AS payment_id, t.id AS transaction_id, p.provider,
      p.gateway_ref AS provider_ref, p.user_id AS customer_user_id, sp.user_id AS specialist_user_id,
      p.currency, ${allocation.gross.toString()}::bigint AS gross_minor,
      ${allocation.specialistPayable.toString()}::bigint AS specialist_payable_minor,
      ${allocation.platformFee.toString()}::bigint AS platform_fee_minor, p.paid_at AS captured_at
    FROM public.payments p
    JOIN public.transactions t ON t.payment_id = p.id AND t.request_id = p.request_id
    JOIN public.requests r ON r.id = p.request_id
    JOIN public.specialist_profiles sp ON sp.id = r.selected_specialist_id
    WHERE p.id = ${paymentId} AND t.id = ${transactionId}::uuid
      AND p.status = 'paid' AND t.type = 'payment' AND t.status = 'paid'
      AND t.user_id = p.user_id AND r.user_id = p.user_id AND sp.user_id = ${specialistUserId}
      AND p.provider = 'mock' AND p.gateway_ref = t.gateway_ref AND p.paid_at = t.paid_at
      AND p.currency = ${PLATFORM_CURRENCY}
      AND p.amount = t.amount AND p.settlement_amount = t.settlement_amount
      AND COALESCE(p.amount_minor, p.amount) + p.customer_fee_amount = ${allocation.gross.toString()}::bigint
      AND p.amount = COALESCE(p.amount_minor, p.amount)
      AND p.settlement_amount = ${allocation.specialistPayable.toString()}::bigint
      AND p.platform_fee_amount = ${allocation.platformFee.toString()}::bigint
      AND p.commission_amount = p.specialist_fee_amount AND p.commission_amount = t.commission_amount
      AND p.customer_fee_amount >= 0 AND p.specialist_fee_amount >= 0
      AND p.platform_fee_amount = p.customer_fee_amount + p.specialist_fee_amount
      AND p.settlement_amount = p.amount - p.specialist_fee_amount`;
  const written = await conn.execute(sql`
    INSERT INTO karixo_finance_shadow.captures
      (payment_id, transaction_id, provider, provider_ref, customer_user_id, specialist_user_id,
       currency, gross_minor, specialist_payable_minor, platform_fee_minor, captured_at)
    ${bound}
    ON CONFLICT (payment_id) DO NOTHING
    RETURNING payment_id`);
  if (written.rows.length === 1) return "inserted";
  const matched = await conn.execute(sql`
    SELECT 1 FROM (${bound}) b JOIN karixo_finance_shadow.captures c USING (payment_id)
    WHERE (c.transaction_id, c.provider, c.provider_ref, c.customer_user_id, c.specialist_user_id,
           c.currency, c.gross_minor, c.specialist_payable_minor, c.platform_fee_minor, c.captured_at)
      IS NOT DISTINCT FROM
          (b.transaction_id, b.provider, b.provider_ref, b.customer_user_id, b.specialist_user_id,
           b.currency, b.gross_minor, b.specialist_payable_minor, b.platform_fee_minor, b.captured_at)`);
  if (matched.rows.length === 1) return "existing";
  throw new Error("SHADOW_CAPTURE_CONFLICT");
}
