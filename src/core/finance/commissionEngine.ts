// ─── KARIXO DYNAMIC COMMISSION ENGINE ─────────────────────────────────────
// No financial value should be hardcoded in UI. This engine receives settings.

export type CommissionType = "percentage" | "fixed";

export interface CommissionRule {
  id: string;
  name: string;
  type: CommissionType;
  value: number;
  categoryId?: string;
  specialistId?: string;
  minAmount?: number;
  maxAmount?: number;
  priority: number;
  active: boolean;
}

export interface CommissionInput {
  amount: number;
  categoryId?: string;
  specialistId?: string;
  rules: CommissionRule[];
  defaultPercentage: number;
}

export interface CommissionResult {
  amount: number;
  commissionAmount: number;
  settlementAmount: number;
  appliedRule: string;
  rateLabel: string;
}

/** Integer percent (no IEEE-754 money). 8% of 1_000_000 = 80_000 exactly. */
function percentInteger(amount: number, percent: number): number {
  if (!Number.isFinite(amount) || !Number.isFinite(percent) || amount < 0 || percent < 0) return 0;
  const minor = BigInt(Math.trunc(amount));
  const bps = BigInt(Math.round(percent * 100));
  return Number((minor * bps) / 10000n);
}

function matchesRule(rule: CommissionRule, input: CommissionInput): boolean {
  if (!rule.active) return false;
  if (rule.categoryId && rule.categoryId !== input.categoryId) return false;
  if (rule.specialistId && rule.specialistId !== input.specialistId) return false;
  if (rule.minAmount && input.amount < rule.minAmount) return false;
  if (rule.maxAmount && input.amount > rule.maxAmount) return false;
  return true;
}

export function calculateCommission(input: CommissionInput): CommissionResult {
  const sortedRules = [...input.rules].sort((a, b) => b.priority - a.priority);
  const rule = sortedRules.find((r) => matchesRule(r, input));

  let commissionAmount: number;
  let appliedRule: string;
  let rateLabel: string;

  if (rule) {
    if (rule.type === "percentage") {
      commissionAmount = percentInteger(input.amount, rule.value);
      rateLabel = `${rule.value}%`;
    } else {
      commissionAmount = rule.value;
      rateLabel = `${rule.value.toLocaleString("fa-IR")} تومان ثابت`;
    }
    appliedRule = rule.name;
  } else {
    commissionAmount = percentInteger(input.amount, input.defaultPercentage);
    appliedRule = "کمیسیون پیش‌فرض";
    rateLabel = `${input.defaultPercentage}%`;
  }

  // Safety: commission never exceeds total amount.
  commissionAmount = Math.min(Math.max(0, commissionAmount), input.amount);

  return {
    amount: input.amount,
    commissionAmount,
    settlementAmount: input.amount - commissionAmount,
    appliedRule,
    rateLabel,
  };
}

export function validateTransactionAmount(
  amount: number,
  minimum: number,
  maximum: number
): { valid: boolean; message?: string } {
  if (!Number.isFinite(amount) || amount <= 0) {
    return { valid: false, message: "مبلغ تراکنش معتبر نیست" };
  }
  if (amount < minimum) {
    return {
      valid: false,
      message: `مبلغ تراکنش نمی‌تواند کمتر از ${minimum.toLocaleString("fa-IR")} تومان باشد`,
    };
  }
  if (amount > maximum) {
    return {
      valid: false,
      message: `مبلغ تراکنش نمی‌تواند بیشتر از ${maximum.toLocaleString("fa-IR")} تومان باشد`,
    };
  }
  return { valid: true };
}

export const DEFAULT_COMMISSION_RULES: CommissionRule[] = [
  {
    id: "category-facilities",
    name: "کمیسیون تاسیسات",
    type: "percentage",
    value: 8,
    categoryId: "facilities",
    priority: 50,
    active: true,
  },
  {
    id: "category-digital",
    name: "کمیسیون خدمات دیجیتال",
    type: "percentage",
    value: 12,
    categoryId: "digital",
    priority: 50,
    active: true,
  },
  {
    id: "high-value-fixed",
    name: "کمیسیون ثابت تراکنش‌های بزرگ",
    type: "fixed",
    value: 1000000,
    minAmount: 50000000,
    priority: 40,
    active: true,
  },
];
