// ─── KARIXO PAYMENT STATE MACHINE ──────────────────────────────────────────
// Explicit, server-side-only transitions. Illegal jumps (e.g. SETTLED → PAID)
// are rejected. Project/request status stays in requestStateMachine.

export type PaymentLifecycleStatus =
  | "PAYMENT_CREATED"
  | "PAYMENT_PENDING"
  | "PAYMENT_PROCESSING"
  | "PAID"
  | "FAILED"
  | "CANCELLED"
  | "REFUND_REQUESTED"
  | "REFUND_PROCESSING"
  | "REFUNDED"
  | "PARTIALLY_REFUNDED";

export type PaymentLifecycleAction =
  | "submit"
  | "process"
  | "succeed"
  | "fail"
  | "cancel"
  | "request_refund"
  | "process_refund"
  | "complete_refund"
  | "partial_refund";

const TRANSITIONS: Record<PaymentLifecycleAction, { from: PaymentLifecycleStatus[]; to: PaymentLifecycleStatus }> = {
  submit: { from: ["PAYMENT_CREATED"], to: "PAYMENT_PENDING" },
  process: { from: ["PAYMENT_PENDING"], to: "PAYMENT_PROCESSING" },
  succeed: { from: ["PAYMENT_PENDING", "PAYMENT_PROCESSING"], to: "PAID" },
  fail: { from: ["PAYMENT_CREATED", "PAYMENT_PENDING", "PAYMENT_PROCESSING"], to: "FAILED" },
  cancel: { from: ["PAYMENT_CREATED", "PAYMENT_PENDING"], to: "CANCELLED" },
  request_refund: { from: ["PAID", "PARTIALLY_REFUNDED"], to: "REFUND_REQUESTED" },
  process_refund: { from: ["REFUND_REQUESTED"], to: "REFUND_PROCESSING" },
  complete_refund: { from: ["REFUND_REQUESTED", "REFUND_PROCESSING"], to: "REFUNDED" },
  partial_refund: { from: ["PAID", "REFUND_PROCESSING", "PARTIALLY_REFUNDED"], to: "PARTIALLY_REFUNDED" },
};

export function transitionPayment(
  current: PaymentLifecycleStatus,
  action: PaymentLifecycleAction
): { allowed: boolean; nextStatus?: PaymentLifecycleStatus; message: string } {
  const rule = TRANSITIONS[action];
  if (!rule) return { allowed: false, message: "عملیات پرداخت تعریف نشده است" };
  if (!rule.from.includes(current)) {
    return { allowed: false, message: "گذار وضعیت پرداخت مجاز نیست" };
  }
  return { allowed: true, nextStatus: rule.to, message: "وضعیت پرداخت به‌روز شد" };
}

/** Map persisted `payment_status` enum values onto the lifecycle. */
export function fromDbPaymentStatus(status: string): PaymentLifecycleStatus {
  switch (status) {
    case "created":
      return "PAYMENT_CREATED";
    case "payment_pending":
      return "PAYMENT_PENDING";
    case "paid":
    case "held_in_escrow":
    case "service_completed":
    case "release_requested":
    case "settled":
      return "PAID";
    case "failed":
      return "FAILED";
    case "cancelled":
      return "CANCELLED";
    case "refund_requested":
      return "REFUND_REQUESTED";
    case "refund_processing":
      return "REFUND_PROCESSING";
    case "refunded":
      return "REFUNDED";
    case "partially_refunded":
      return "PARTIALLY_REFUNDED";
    default:
      return "PAYMENT_CREATED";
  }
}

export function toDbPaymentStatus(status: PaymentLifecycleStatus): string {
  switch (status) {
    case "PAYMENT_CREATED":
      return "created";
    case "PAYMENT_PENDING":
      return "payment_pending";
    case "PAYMENT_PROCESSING":
      return "payment_pending";
    case "PAID":
      return "paid";
    case "FAILED":
      return "failed";
    case "CANCELLED":
      return "cancelled";
    case "REFUND_REQUESTED":
      return "refund_requested";
    case "REFUND_PROCESSING":
      return "refund_processing";
    case "REFUNDED":
      return "refunded";
    case "PARTIALLY_REFUNDED":
      return "partially_refunded";
  }
}

export const SETTLEMENT_STATUSES = ["pending", "processing", "completed", "failed"] as const;
export type SettlementLifecycle = (typeof SETTLEMENT_STATUSES)[number];

export function transitionSettlement(
  current: SettlementLifecycle,
  action: "process" | "complete" | "fail"
): { allowed: boolean; next?: SettlementLifecycle } {
  if (action === "process" && current === "pending") return { allowed: true, next: "processing" };
  if (action === "complete" && (current === "pending" || current === "processing")) {
    return { allowed: true, next: "completed" };
  }
  if (action === "fail" && (current === "pending" || current === "processing")) {
    return { allowed: true, next: "failed" };
  }
  return { allowed: false };
}
