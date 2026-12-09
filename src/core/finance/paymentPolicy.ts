// ─── KARIXO PAYMENT POLICY ─────────────────────────────────────────────────
// Service/contract-specific payment rules. There is no universal "pay first
// to see the specialist" law — contact unlock and payment mode are policy.

export type PaymentMode = "full" | "milestone" | "post_completion";

export type ContactUnlockRule =
  | "on_payment"
  | "on_contract"
  | "on_first_milestone"
  | "never";

export type SettlementPolicy = "after_acceptance" | "after_review_window" | "manual";

export interface PaymentPolicy {
  id: string;
  version: number;
  name: string;
  paymentMode: PaymentMode;
  contactUnlockRule: ContactUnlockRule;
  milestoneEnabled: boolean;
  minPaymentMinor: bigint;
  refundPolicyVersion: number;
  disputeWindowHours: number;
  reviewWindowHours: number;
  settlementPolicy: SettlementPolicy;
  feePolicyId: string;
  categoryId?: string;
  serviceId?: string;
}

/**
 * Default marketplace policy: full payment after specialist selection,
 * contact unlocked only after a successful protected payment. This preserves
 * current anti-circumvention behaviour for ordinary services.
 */
export const DEFAULT_PAYMENT_POLICY: PaymentPolicy = {
  id: "pay_policy_default_v1",
  version: 1,
  name: "پرداخت کامل پس از انتخاب متخصص",
  paymentMode: "full",
  contactUnlockRule: "on_payment",
  milestoneEnabled: false,
  minPaymentMinor: 50_000n,
  refundPolicyVersion: 1,
  disputeWindowHours: 72,
  reviewWindowHours: 48,
  settlementPolicy: "after_acceptance",
  feePolicyId: "fee_policy_default_v1",
};

export const POST_COMPLETION_POLICY: PaymentPolicy = {
  ...DEFAULT_PAYMENT_POLICY,
  id: "pay_policy_post_completion_v1",
  name: "پرداخت پس از اتمام خدمت (محدود)",
  paymentMode: "post_completion",
  contactUnlockRule: "on_contract",
};

export const MILESTONE_POLICY: PaymentPolicy = {
  ...DEFAULT_PAYMENT_POLICY,
  id: "pay_policy_milestone_v1",
  name: "پرداخت مرحله‌ای",
  paymentMode: "milestone",
  contactUnlockRule: "on_first_milestone",
  milestoneEnabled: true,
};

export function resolvePaymentPolicy(_input?: {
  categoryId?: string | null;
  serviceId?: string | null;
}): PaymentPolicy {
  // Category-specific overrides are stored in `payment_policies`. Until an
  // admin publishes one, every contract snapshots the default FULL policy.
  return DEFAULT_PAYMENT_POLICY;
}

export function paymentRequiredBeforeWork(policy: PaymentPolicy): boolean {
  return policy.paymentMode === "full" || policy.paymentMode === "milestone";
}

export function refundPolicySummary(version: number): string {
  if (version === 1) {
    return "بازگشت وجه طبق بررسی واحد مالی و وضعیت قرارداد؛ مبلغ از پرداخت ثبت‌شده محاسبه می‌شود.";
  }
  return "بازگشت وجه طبق نسخه سیاست قرارداد.";
}

export function disputePolicySummary(hours: number): string {
  return `مهلت ثبت اختلاف مالی ${hours.toLocaleString("fa-IR")} ساعت پس از رویداد مشمول است. تا تصمیم نهایی، تسویه متوقف می‌شود.`;
}
