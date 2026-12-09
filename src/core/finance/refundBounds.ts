// Cumulative refunds for one payment cannot exceed the paid amount.
// Sequential full refunds after a completed refund are therefore rejected.

export function refundWouldExceedPaid(
  paidMinor: bigint,
  alreadyRefundedMinor: bigint,
  thisMinor: bigint
): boolean {
  if (thisMinor <= 0n) return true;
  return alreadyRefundedMinor + thisMinor > paidMinor;
}
