// ─── KARIXO FINANCIAL RISK FLAGS ───────────────────────────────────────────
// Risk never mutates money. It may require review, restrict an action, or
// delay eligible settlement according to policy.

export type FinancialRiskLevel = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

export type RiskAction = "none" | "review" | "restrict" | "delay_settlement";

export interface RiskAssessment {
  level: FinancialRiskLevel;
  factors: string[];
  action: RiskAction;
}

export function assessFinancialRisk(input: {
  accountAgeDays?: number;
  failedPayments?: number;
  refundCount?: number;
  disputeCount?: number;
  circumventionFlags?: number;
  amountMinor?: bigint;
  unusualJump?: boolean;
}): RiskAssessment {
  const factors: string[] = [];
  let score = 0;

  if ((input.accountAgeDays ?? 365) < 7) {
    factors.push("new_account");
    score += 2;
  }
  if ((input.failedPayments ?? 0) >= 3) {
    factors.push("multiple_failed_payments");
    score += 2;
  }
  if ((input.refundCount ?? 0) >= 3) {
    factors.push("excessive_refunds");
    score += 2;
  }
  if ((input.disputeCount ?? 0) >= 2) {
    factors.push("excessive_disputes");
    score += 2;
  }
  if ((input.circumventionFlags ?? 0) >= 2) {
    factors.push("contact_sharing_attempts");
    score += 2;
  }
  if (input.unusualJump) {
    factors.push("sudden_amount_increase");
    score += 1;
  }
  if ((input.amountMinor ?? 0n) >= 50_000_000n) {
    factors.push("high_value");
    score += 1;
  }

  let level: FinancialRiskLevel = "LOW";
  let action: RiskAction = "none";
  if (score >= 8) {
    level = "CRITICAL";
    action = "restrict";
  } else if (score >= 5) {
    level = "HIGH";
    action = "delay_settlement";
  } else if (score >= 3) {
    level = "MEDIUM";
    action = "review";
  }

  return { level, factors, action };
}

export type CircumventionStage = "NORMAL" | "WARNING" | "RESTRICTED" | "REVIEW" | "ACTION";

export function nextCircumventionStage(flags: number): CircumventionStage {
  if (flags <= 0) return "NORMAL";
  if (flags === 1) return "WARNING";
  if (flags === 2) return "RESTRICTED";
  if (flags === 3) return "REVIEW";
  return "ACTION";
}
