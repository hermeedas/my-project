// ─── KARIXO BUSINESS RULE TESTS ───────────────────────────────────────────
// Run manually with a TS runner in development environments.

import { transitionRequest } from "@/core/workflows/requestStateMachine";
import { transitionEscrow } from "@/core/workflows/escrowStateMachine";
import { calculateCommission, DEFAULT_COMMISSION_RULES, validateTransactionAmount } from "@/core/finance/commissionEngine";

interface TestCase {
  name: string;
  test: () => boolean;
}

const tests: TestCase[] = [
  {
    name: "Client can publish created request",
    test: () => transitionRequest("created", "publish", "client").allowed === true,
  },
  {
    name: "Specialist cannot accept own offer as client action",
    test: () => transitionRequest("offers_received", "select_specialist", "specialist").allowed === false,
  },
  {
    name: "Client cannot settle request",
    test: () => transitionRequest("waiting_settlement", "settle", "client").allowed === false,
  },
  {
    name: "Financial manager can settle escrow",
    test: () => transitionEscrow("release_requested", "settle", "financial_manager").allowed === true,
  },
  {
    name: "Specialist cannot refund escrow",
    test: () => transitionEscrow("held_in_escrow", "refund", "specialist").allowed === false,
  },
  {
    name: "Facilities category gets 8 percent commission",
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
    name: "Default commission applies when no rule matches",
    test: () => {
      const result = calculateCommission({
        amount: 1000000,
        categoryId: "unknown",
        rules: DEFAULT_COMMISSION_RULES,
        defaultPercentage: 10,
      });
      return result.commissionAmount === 100000;
    },
  },
  {
    name: "Transaction below minimum is rejected",
    test: () => validateTransactionAmount(20000, 50000, 100000000).valid === false,
  },
  {
    name: "Transaction inside range is accepted",
    test: () => validateTransactionAmount(500000, 50000, 100000000).valid === true,
  },
];

let passed = 0;
let failed = 0;

console.log("\n🧪 Karixo Business Rules\n" + "=".repeat(50));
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
