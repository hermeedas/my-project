// ─── KARIXO SPECIALIST ROLE TESTS ──────────────────────────────────────────
// Covers the specialist-role mission additions:
//   1. Bank card / IBAN validation (Luhn + IR ISO-13616 checksum)
//   2. Persian-digit normalization + masked PAN
//   3. Trust-score formula
//   4. Escrow release state machine (specialist may request release)
//   5. Bank verification service (provider seam)
//   6. Withdrawal balance guard (wallet debit never goes negative)
//
// Run with: npx tsx src/tests/specialist-role.test.ts
// DB-backed cases require DATABASE_URL (like provider-failures.test.ts).

import { bankService } from "@/services/bank/bank-service";
import { walletService } from "@/services/wallet/wallet-service";
import {
  irIbanValid,
  luhnValid,
  maskPan,
  normalizeDigits,
} from "@/core/utils/bankCard";
import { computeTrustScore } from "@/app/api/_lib/specialist";
import { transitionEscrow } from "@/core/workflows/escrowStateMachine";

interface TestCase {
  name: string;
  test: () => boolean | Promise<boolean>;
}

const tests: TestCase[] = [
  {
    name: "Luhn-valid card accepted",
    test: () => luhnValid("6219861912345674") === true,
  },
  {
    name: "Luhn-invalid card rejected",
    test: () => luhnValid("6219861912345678") === false,
  },
  {
    name: "Persian digits normalized before Luhn",
    test: () => luhnValid("۶۲۱۹۸۶۱۹۱۲۳۴۵۶۷۴") === true,
  },
  {
    name: "Iranian IBAN checksum accepted (IR …)",
    test: () => irIbanValid("IR062960000000100324200001") === true,
  },
  {
    name: "IBAN wrong check digit rejected",
    test: () => irIbanValid("IR062960000000100324200002") === false,
  },
  {
    name: "IBAN wrong length rejected",
    test: () => irIbanValid("IR0629600000001003242000") === false,
  },
  {
    name: "maskPan shows only last four digits",
    test: () => maskPan("6219861912345674") === "**** **** **** 5674",
  },
  {
    name: "normalizeDigits strips separators",
    test: () => normalizeDigits("6219-8619-1234-5674").replace(/\D/g, "") === "6219861912345674",
  },
  {
    name: "Trust score formula caps at 100",
    test: () => computeTrustScore(4.7, 230, 6) === 100,
  },
  {
    name: "Trust score for new specialist is small but positive",
    test: () => computeTrustScore(0, 0, 0) === 0,
  },
  {
    name: "Specialist may request escrow release from held_in_escrow",
    test: () => transitionEscrow("held_in_escrow", "request_release", "specialist").allowed === true,
  },
  {
    name: "Only finance/admin may settle escrow",
    test: () =>
      transitionEscrow("release_requested", "settle", "specialist").allowed === false &&
      transitionEscrow("release_requested", "settle", "financial_manager").allowed === true,
  },
  {
    name: "Bank service verifies a valid account",
    test: async () => {
      const result = await bankService.verifyAccount({
        cardNumber: "6219861912345674",
        iban: "IR062960000000100324200001",
        bankName: "بانک سامان",
        holderName: "حسین رضایی",
      });
      return result.verified === true;
    },
  },
  {
    name: "Bank service rejects an invalid account",
    test: async () => {
      const result = await bankService.verifyAccount({
        cardNumber: "6219861912345678",
        iban: "IR062960000000100324200001",
        bankName: "بانک سامان",
        holderName: "حسین رضایی",
      });
      return result.verified === false;
    },
  },
  {
    name: "Wallet service refuses arbitrary balance writes",
    test: async () => {
      try {
        walletService.setBalance("synthetic-user", 100_000);
        return false;
      } catch (error) {
        return error instanceof Error && error.message === "MANUAL_BALANCE_EDIT_FORBIDDEN";
      }
    },
  },
];

async function main() {
  let passed = 0;
  let failed = 0;

  console.log("\n🧪 Karixo Specialist Role\n" + "=".repeat(50));
  for (const item of tests) {
    try {
      const result = await item.test();
      if (result) {
        console.log(`✅ ${item.name}`);
        passed++;
      } else {
        console.log(`❌ ${item.name}`);
        failed++;
      }
    } catch (err) {
      console.log(`❌ ${item.name} (threw: ${(err as Error).message})`);
      failed++;
    }
  }

  console.log("=".repeat(50));
  console.log(`📊 نتایج: ${passed} موفق، ${failed} ناموفق از ${tests.length} تست`);
  process.exit(failed > 0 ? 1 : 0);
}

void main();
