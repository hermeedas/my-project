import { eq } from "drizzle-orm";
import { clientProfiles, escrows, payments, requests, specialistProfiles, transactions } from "@/db/schema";
import { MoneyError, PLATFORM_CURRENCY, toMinor } from "@/core/finance/money";
import type { CapturedPayable, PayableTransaction } from "@/services/wallet/wallet-service";

/** Resolve internal lineage from the locked escrow. This is not independent
 * gateway evidence. Callers must separately enforce their state/role rules. */
export async function readEscrowCapturedPayable(tx: PayableTransaction, escrow: typeof escrows.$inferSelect, input: {
  allowedPaymentStates: readonly (typeof payments.$inferSelect)["status"][];
  expectedPaymentId?: string;
}): Promise<CapturedPayable | null> {
  const [row] = await tx.select({ payment: payments, capture: transactions, request: requests,
    clientUserId: clientProfiles.userId, specialistUserId: specialistProfiles.userId })
    .from(transactions).innerJoin(payments, eq(payments.id, transactions.paymentId))
    .innerJoin(requests, eq(requests.id, escrow.requestId))
    .innerJoin(clientProfiles, eq(clientProfiles.id, escrow.clientId))
    .innerJoin(specialistProfiles, eq(specialistProfiles.id, escrow.specialistId))
    .where(eq(transactions.id, escrow.transactionId)).limit(1);
  if (!row) return null;
  const { payment, capture, request, clientUserId, specialistUserId } = row;
  if ((input.expectedPaymentId && payment.id !== input.expectedPaymentId) || payment.requestId !== request.id ||
      capture.requestId !== request.id || request.clientId !== escrow.clientId || request.selectedSpecialistId !== escrow.specialistId ||
      request.userId !== clientUserId || payment.userId !== clientUserId || capture.userId !== clientUserId ||
      capture.type !== "payment" || capture.method !== "online_gateway" || capture.status !== "paid" || !capture.paidAt ||
      !payment.paidAt || !payment.gatewayRef || payment.gatewayRef !== capture.gatewayRef ||
      payment.currency !== PLATFORM_CURRENCY || !input.allowedPaymentStates.includes(payment.status)) return null;
  try {
    const principal = toMinor(payment.amount);
    const amountMinor = toMinor(payment.settlementAmount);
    if (amountMinor > principal || toMinor(capture.amount) !== principal || toMinor(escrow.amount) !== principal ||
        toMinor(capture.settlementAmount) !== amountMinor || toMinor(escrow.settlementAmount) !== amountMinor) return null;
    return { userId: specialistUserId, paymentId: payment.id, requestId: request.id, captureTransactionId: capture.id, amountMinor };
  } catch (error) {
    if (error instanceof MoneyError) return null;
    throw error;
  }
}
