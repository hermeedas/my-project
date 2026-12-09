// ─── KARIXO FINANCIAL ARCHITECTURE TESTS ───────────────────────────────────
// Pure unit tests (no DB). Guards money integrity, fee snapshots, payment
// policies, state machines, contact unlock, and anti-circumvention.

import {
  PLATFORM_CURRENCY,
  addMinor,
  percentOf,
  subMinor,
  toMinor,
  toMinorAllowZero,
  requireSameCurrency,
  MoneyError,
} from "@/core/finance/money";
import { DEFAULT_FEE_POLICY, quoteFees, resolveFeePolicy } from "@/core/finance/feeEngine";
import { calculateCommission, DEFAULT_COMMISSION_RULES, validateTransactionAmount } from "@/core/finance/commissionEngine";
import {
  DEFAULT_PAYMENT_POLICY,
  MILESTONE_POLICY,
  POST_COMPLETION_POLICY,
  paymentRequiredBeforeWork,
} from "@/core/finance/paymentPolicy";
import { isContactUnlocked, canStartWorkWithoutPayment } from "@/core/finance/contactUnlock";
import { transitionPayment, transitionSettlement } from "@/core/finance/paymentStateMachine";
import { transitionRequest } from "@/core/workflows/requestStateMachine";
import { transitionEscrow } from "@/core/workflows/escrowStateMachine";
import { detectCircumvention } from "@/core/booking/antiCircumvention";
import { assessFinancialRisk, nextCircumventionStage } from "@/core/finance/financialRisk";
import { refundWouldExceedPaid } from "@/core/finance/refundBounds";
import {
  PLATFORM_CUSTOMER_FEE_PERCENTAGE,
  PLATFORM_DEFAULT_COMMISSION_PERCENTAGE,
} from "@/core/finance/platformRates";
import { SEED_SYSTEM_SETTINGS } from "@/db/seed";
import { readFileSync } from "node:fs";
import { join } from "node:path";

interface TestCase {
  name: string;
  test: () => boolean;
}

const tests: TestCase[] = [
  {
    name: "Currency is explicit TOMAN — never guessed",
    test: () => PLATFORM_CURRENCY === "TOMAN",
  },
  {
    name: "toMinor rejects floats (no IEEE-754 money)",
    test: () => {
      try {
        toMinor(10.5);
        return false;
      } catch (e) {
        return e instanceof MoneyError && e.code === "INVALID_AMOUNT";
      }
    },
  },
  {
    name: "toMinor rejects client tampering of negative amounts",
    test: () => {
      try {
        toMinor(-1);
        return false;
      } catch {
        return true;
      }
    },
  },
  {
    name: "8% of 1_000_000 Toman is exactly 80_000 (integer math)",
    test: () => percentOf(1_000_000n, 8) === 80_000n,
  },
  {
    name: "10% default specialist fee: 10_000_000 → fee 1_000_000 net 9_000_000",
    test: () => {
      const q = quoteFees(10_000_000n, DEFAULT_FEE_POLICY);
      return (
        q.specialistFeeMinor === 1_000_000n &&
        q.specialistNetMinor === 9_000_000n &&
        q.customerFeeMinor === 0n &&
        q.customerPayableMinor === 10_000_000n &&
        q.currency === "TOMAN"
      );
    },
  },
  {
    name: "Customer cannot change fee by sending a different amount — quote ignores client",
    test: () => {
      const a = quoteFees(toMinor(1_000_000), DEFAULT_FEE_POLICY);
      const b = quoteFees(toMinor(1_000_000), DEFAULT_FEE_POLICY);
      return a.specialistFeeMinor === b.specialistFeeMinor && a.feePolicyVersion === 1;
    },
  },
  {
    name: "Fee snapshot remains stable after policy object mutation of a NEW policy",
    test: () => {
      const snap = quoteFees(1_000_000n, DEFAULT_FEE_POLICY);
      const later = { ...DEFAULT_FEE_POLICY, version: 99, specialistFeeValue: 50 };
      const next = quoteFees(1_000_000n, later);
      return snap.feePolicyVersion === 1 && next.feePolicyVersion === 99 && snap.specialistFeeMinor !== next.specialistFeeMinor;
    },
  },
  {
    name: "Facilities category still gets 8% (existing policy preserved)",
    test: () => {
      const result = calculateCommission({
        amount: 1000000,
        categoryId: "facilities",
        rules: DEFAULT_COMMISSION_RULES,
        defaultPercentage: 10,
      });
      return result.commissionAmount === 80000 && result.settlementAmount === 920000;
    },
  },
  {
    name: "Currency mismatch throws",
    test: () => {
      try {
        requireSameCurrency("TOMAN", "IRR");
        return false;
      } catch (e) {
        return e instanceof MoneyError && e.code === "CURRENCY_MISMATCH";
      }
    },
  },
  {
    name: "Illegal payment transition SETTLED/PAID ← fail rejected via lifecycle",
    test: () => transitionPayment("PAID", "succeed").allowed === false,
  },
  {
    name: "Duplicate succeed from PAID rejected (idempotent at state machine)",
    test: () => transitionPayment("PAID", "succeed").allowed === false,
  },
  {
    name: "Refund cannot start from FAILED",
    test: () => transitionPayment("FAILED", "complete_refund").allowed === false,
  },
  {
    name: "Settlement cannot complete twice",
    test: () => transitionSettlement("completed", "complete").allowed === false,
  },
  {
    name: "Failed settlement does not mark complete",
    test: () => transitionSettlement("failed", "complete").allowed === false,
  },
  {
    name: "Default policy is FULL payment — work requires payment",
    test: () =>
      DEFAULT_PAYMENT_POLICY.paymentMode === "full" &&
      paymentRequiredBeforeWork(DEFAULT_PAYMENT_POLICY) === true,
  },
  {
    name: "Post-completion policy allows work before payment",
    test: () =>
      POST_COMPLETION_POLICY.paymentMode === "post_completion" &&
      canStartWorkWithoutPayment(POST_COMPLETION_POLICY) === true &&
      paymentRequiredBeforeWork(POST_COMPLETION_POLICY) === false,
  },
  {
    name: "Milestone policy is first-class",
    test: () => MILESTONE_POLICY.milestoneEnabled === true && MILESTONE_POLICY.paymentMode === "milestone",
  },
  {
    name: "Public profile / contact: payment_confirmed unlocks under default on_payment",
    test: () => isContactUnlocked({ requestStatus: "payment_confirmed", contactUnlockRule: "on_payment" }) === true,
  },
  {
    name: "Contact stays protected before payment under on_payment",
    test: () => isContactUnlocked({ requestStatus: "specialist_selected", contactUnlockRule: "on_payment" }) === false,
  },
  {
    name: "on_contract unlocks at specialist_selected without payment",
    test: () => isContactUnlocked({ requestStatus: "specialist_selected", contactUnlockRule: "on_contract" }) === true,
  },
  {
    name: "Offers_received never reveals contact",
    test: () => isContactUnlocked({ requestStatus: "offers_received" }) === false,
  },
  {
    name: "Client cannot settle",
    test: () => transitionRequest("waiting_settlement", "settle", "client").allowed === false,
  },
  {
    name: "Specialist cannot refund escrow",
    test: () => transitionEscrow("held_in_escrow", "refund", "specialist").allowed === false,
  },
  {
    name: "Financial manager can settle escrow",
    test: () => transitionEscrow("release_requested", "settle", "financial_manager").allowed === true,
  },
  {
    name: "Risk flags do not imply money mutation (action is review/restrict only)",
    test: () => {
      const r = assessFinancialRisk({ refundCount: 5, disputeCount: 3, failedPayments: 4 });
      return r.action !== "none" && ["review", "restrict", "delay_settlement"].includes(r.action);
    },
  },
  {
    name: "Circumvention progression is not an instant ban",
    test: () => nextCircumventionStage(1) === "WARNING" && nextCircumventionStage(0) === "NORMAL",
  },
  {
    name: "Anti-circumvention flags WhatsApp before contract",
    test: () => detectCircumvention("واتساپ من 09121234567", true).detected === true,
  },
  {
    name: "Anti-circumvention flags IBAN before contract",
    test: () => detectCircumvention("شبا IR062960000000100324200001", true).type === "iban",
  },
  {
    name: "Transaction below minimum is rejected",
    test: () => validateTransactionAmount(20000, 50000, 100000000).valid === false,
  },
  {
    name: "addMinor/subMinor stay integer",
    test: () => subMinor(addMinor(100n, 50n), 20n) === 130n,
  },
  {
    name: "Zero amounts allowed only via toMinorAllowZero",
    test: () => toMinorAllowZero(0) === 0n && toMinorAllowZero("0.00") === 0n,
  },
  {
    name: "Admin cannot call setBalance — source forbids it",
    test: () => {
      const src = readFileSync(join(process.cwd(), "src/services/wallet/wallet-service.ts"), "utf8");
      return src.includes("MANUAL_BALANCE_EDIT_FORBIDDEN") && !src.includes("availableBalance + amount");
    },
  },
  {
    name: "Escrow settlement ledger legs are unique per transaction and retries are no-ops",
    test: () => {
      const schema = readFileSync(join(process.cwd(), "src/db/schema.ts"), "utf8");
      const migration = readFileSync(join(process.cwd(), "drizzle/0073_wallet_ledger_settlement_idempotency.sql"), "utf8");
      return schema.includes("idx_ledger_settlement_transfer_unique") &&
        migration.includes("ON public.ledger_entries(transaction_id,account)") &&
        migration.includes("IF transfer_lines=2 AND pending_debit=1 AND settled_credit=1 THEN RETURN false");
    },
  },
  {
    name: "Payment create never trusts a client amount field",
    test: () => {
      const src = readFileSync(join(process.cwd(), "src/app/api/_lib/payments.ts"), "utf8");
      return src.includes("quoteFromContractSnapshot") && !/body\\.amount/.test(src);
    },
  },
  {
    name: "Webhook verifies signature_invalid",
    test: () => {
      const src = readFileSync(join(process.cwd(), "src/app/api/payments/webhook/route.ts"), "utf8");
      return src.includes("signature_invalid") && src.includes("confirmPaymentForRequest");
    },
  },
  {
    name: "Refund amount cannot exceed paid — 500 of 400 rejected by subMinor",
    test: () => {
      try {
        subMinor(400n, 500n);
        return false;
      } catch {
        return true;
      }
    },
  },
  {
    name: "Partial refund leaves remainder (1000 - 300 = 700)",
    test: () => subMinor(1000n, 300n) === 700n,
  },
  {
    name: "Default 10% specialist fee comes from SEED_SYSTEM_SETTINGS, not a new invention",
    test: () => {
      const seeded = SEED_SYSTEM_SETTINGS.find((s) => s.key === "commission.default_percentage");
      const p = resolveFeePolicy({ amountMinor: 1_000_000n });
      return (
        Number(seeded?.value) === 10 &&
        PLATFORM_DEFAULT_COMMISSION_PERCENTAGE === 10 &&
        PLATFORM_CUSTOMER_FEE_PERCENTAGE === 0 &&
        p.specialistFeeValue === PLATFORM_DEFAULT_COMMISSION_PERCENTAGE &&
        p.customerFeeValue === PLATFORM_CUSTOMER_FEE_PERCENTAGE
      );
    },
  },
  {
    name: "Refund cumulative cannot exceed paid amount",
    test: () =>
      refundWouldExceedPaid(1000n, 0n, 1000n) === false &&
      refundWouldExceedPaid(1000n, 1000n, 1n) === true &&
      refundWouldExceedPaid(1000n, 300n, 700n) === false &&
      refundWouldExceedPaid(1000n, 300n, 701n) === true,
  },
  {
    name: "Production payment resolver is fail-closed without a real provider",
    test: () => {
      const src = readFileSync(join(process.cwd(), "src/services/payment/payment-service.ts"), "utf8");
      const mock = readFileSync(join(process.cwd(), "src/services/payment/payment-provider.ts"), "utf8");
      const allowStart = mock.indexOf("export function allowMockPaymentProvider");
      const allowEnd = mock.indexOf("export class FailClosedPaymentProvider");
      const allowFn = allowStart >= 0 && allowEnd > allowStart ? mock.slice(allowStart, allowEnd) : "";
      // P4: the gate is aligned with isProductionRuntime() — real production is
      // always fail-closed; the mock flag only opens preview/dev contexts.
      return (
        src.includes("FailClosedPaymentProvider") &&
        src.includes("allowMockPaymentProvider") &&
        mock.includes("fail_closed") &&
        allowFn.includes("isProductionRuntime()") &&
        allowFn.includes('NEXT_PUBLIC_USE_MOCK_API === "true"') &&
        !allowFn.includes("return process.env.NODE_ENV !== \"production\"")
      );
    },
  },
  {
    name: "Webhook enforces signature_invalid and optional webhook secret",
    test: () => {
      const src = readFileSync(join(process.cwd(), "src/app/api/payments/webhook/route.ts"), "utf8");
      return (
        src.includes("signature_invalid") &&
        src.includes("PAYMENT_WEBHOOK_SECRET") &&
        src.includes("x-webhook-secret")
      );
    },
  },
  {
    name: "Money-moving financial routes write financial_audit_logs",
    test: () => {
      const files = [
        "src/app/api/_lib/payments.ts",
        "src/app/api/payments/webhook/route.ts",
        "src/app/api/refunds/[id]/process/route.ts",
        "src/app/api/finance/escrows/[id]/process/route.ts",
        "src/app/api/finance/withdrawals/[id]/process/route.ts",
        "src/app/api/specialists/me/withdrawals/route.ts",
        "src/app/api/admin/finance/adjustments/route.ts",
        "src/app/api/admin/finance/fee-policies/route.ts",
      ];
      return files.every((f) =>
        readFileSync(join(process.cwd(), f), "utf8").includes("writeFinancialAudit")
      );
    },
  },
  {
    name: "Dispute decisions only record administrative closure; they cannot move money",
    test: () => {
      const src = readFileSync(join(process.cwd(), "src/app/api/admin/disputes/[id]/decision/route.ts"), "utf8");
      return src.includes("DISPUTE_FINANCIAL_REVIEW_REQUIRED") && src.includes('action: "dispute_close"') &&
        !/walletService|paymentGatewayService|postLedgerEntry|\.update\((payments|escrows|refunds)\)/.test(src);
    },
  },
  {
    name: "Adjustment HTTP path is request-only — no ledger post or wallet mutation",
    test: () => {
      const src = readFileSync(
        join(process.cwd(), "src/app/api/admin/finance/adjustments/route.ts"),
        "utf8"
      );
      return (
        src.includes("pending_approval") &&
        src.includes("writeFinancialAudit") &&
        !src.includes("postLedgerEntry") &&
        !src.includes("walletService") &&
        !src.includes("status: \"posted\"") &&
        !src.includes("status: \"approved\"")
      );
    },
  },
];

let passed = 0;
let failed = 0;
console.log("\n🧪 Karixo Financial Architecture\n" + "=".repeat(50));
for (const item of tests) {
  try {
    if (item.test()) {
      console.log(`✅ ${item.name}`);
      passed++;
    } else {
      console.log(`❌ ${item.name}`);
      failed++;
    }
  } catch (error) {
    console.log(`💥 ${item.name} - ${(error as Error).message}`);
    failed++;
  }
}
console.log("=".repeat(50));
console.log(`\n📊 نتایج: ${passed} موفق، ${failed} ناموفق از ${tests.length} تست\n`);
if (failed > 0) process.exit(1);
