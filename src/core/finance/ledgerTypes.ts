// ─── KARIXO LEDGER TYPES ───────────────────────────────────────────────────
// Immutable append-only financial events. Corrections are new entries
// (reversal / refund / adjustment), never UPDATE/DELETE of a posted row.

export type LedgerDirection = "debit" | "credit";

export type LedgerAccount =
  | "customer_payment"
  | "specialist_payable_pending"
  | "specialist_payable_settled"
  | "platform_revenue"
  | "refund_clearing"
  | "payout_clearing"
  | "adjustment"
  | "opening_balance";

export type LedgerEntryType =
  | "payment_created"
  | "payment_pending"
  | "payment_processing"
  | "payment_succeeded"
  | "payment_failed"
  | "refund_requested"
  | "refund_approved"
  | "refund_completed"
  | "settlement_requested"
  | "settlement_completed"
  | "adjustment"
  | "reversal"
  | "dispute_hold"
  | "opening_balance"
  | "specialist_payable"
  | "platform_fee"
  | "payout_requested"
  | "payout_completed"
  | "payout_reversed";

export interface LedgerPost {
  transactionId?: string;
  contractId?: string | null;
  requestId?: string | null;
  paymentId?: string | null;
  refundId?: string | null;
  settlementId?: string | null;
  actorId: string;
  entryType: LedgerEntryType;
  amountMinor: bigint;
  currency: string;
  direction: LedgerDirection;
  account: LedgerAccount;
  reference?: string | null;
  providerReference?: string | null;
  status?: string;
  metadata?: Record<string, unknown>;
}
