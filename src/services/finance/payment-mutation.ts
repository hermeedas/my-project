import { createHmac, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { setRlsUserIdentity } from "@/db/rls-identity";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type PaymentMutation = "provider_outcome" | "capture" | "refund_start" | "refund_finish";

/** Authorize one guarded payment state transition inside the same DB transaction. */
export async function authorizePaymentMutation(tx: Transaction, paymentId: string, operation: PaymentMutation, actorId: string): Promise<void> {
  await setRlsUserIdentity(tx, { kind: "user", subject: actorId });
  const keyHex = process.env.DATABASE_RLS_CONTEXT_SECRET;
  if (!keyHex || !/^[a-fA-F0-9]{64}$/.test(keyHex)) throw new Error("PAYMENT_MUTATION_SIGNING_KEY_UNAVAILABLE");
  const nonce = randomUUID();
  const { rows } = await tx.execute(sql`SELECT txid_current()::text AS xid,
    jsonb_build_array('karixo.payment.mutation.v1'::text,txid_current()::text,${nonce}::text,
      ${paymentId}::text,${operation}::text)::text AS payload`);
  const proof = rows[0] as { xid?: string; payload?: string } | undefined;
  if (!proof?.xid || !proof.payload) throw new Error("PAYMENT_MUTATION_PROOF_UNAVAILABLE");
  const signature = createHmac("sha256", Buffer.from(keyHex, "hex")).update(proof.payload, "utf8").digest("hex");
  await tx.execute(sql`SELECT public.karixo_rls_authorize_payment_mutation(
    ${paymentId}::text,${operation}::text,${proof.xid}::bigint,${nonce}::uuid,${signature}::text)`);
}
