// ─── KARIXO CONTACT UNLOCK ─────────────────────────────────────────────────
// Payment alone is not a universal unlock. Unlock is the product of:
//   valid contract + payment state + service payment policy + auth.
// Professional profile fields stay public; direct contact (phone) is gated.

import type { ContactUnlockRule, PaymentPolicy } from "./paymentPolicy";
import { DEFAULT_PAYMENT_POLICY } from "./paymentPolicy";

/** Statuses that historically meant "paid / in execution". */
export const PAID_UNLOCK_STATUSES = [
  "payment_confirmed",
  "contact_unlocked",
  "service_started",
  "service_completed",
  "customer_confirmed",
  "waiting_settlement",
  "settled",
] as const;

const AFTER_CONTRACT_STATUSES = [
  "specialist_selected",
  "waiting_payment",
  ...PAID_UNLOCK_STATUSES,
] as const;

export function isContactUnlocked(input: {
  requestStatus: string | null | undefined;
  contactUnlockRule?: ContactUnlockRule;
  paymentSucceeded?: boolean;
  policy?: PaymentPolicy;
}): boolean {
  const status = input.requestStatus ?? "";
  if (!status || status === "cancelled") return false;

  const rule =
    input.contactUnlockRule ??
    input.policy?.contactUnlockRule ??
    DEFAULT_PAYMENT_POLICY.contactUnlockRule;

  switch (rule) {
    case "never":
      return false;
    case "on_contract":
      return (AFTER_CONTRACT_STATUSES as readonly string[]).includes(status);
    case "on_first_milestone":
    case "on_payment":
    default:
      return (
        (PAID_UNLOCK_STATUSES as readonly string[]).includes(status) ||
        Boolean(input.paymentSucceeded && (AFTER_CONTRACT_STATUSES as readonly string[]).includes(status))
      );
  }
}

export function canStartWorkWithoutPayment(policy: PaymentPolicy): boolean {
  return policy.paymentMode === "post_completion";
}
