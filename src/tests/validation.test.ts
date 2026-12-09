// ─── KARIXO UNIT TESTS ────────────────────────────────────────────────────
// Manual test runner for validation utilities.
// Run with: npx tsx src/tests/validation.test.ts

import { Validator, toPersianNumber, toEnglishNumber } from "@/core/utils/validation";

interface TestCase {
  name: string;
  test: () => boolean;
}

const tests: TestCase[] = [
  {
    name: "Valid Iranian phone number",
    test: () => Validator.phone("09123456789").valid === true,
  },
  {
    name: "Invalid phone number rejected",
    test: () => Validator.phone("12345").valid === false,
  },
  {
    name: "Empty phone rejected",
    test: () => Validator.phone("").valid === false,
  },
  {
    name: "Valid email accepted",
    test: () => Validator.email("test@example.com").valid === true,
  },
  {
    name: "Invalid email rejected",
    test: () => Validator.email("invalid").valid === false,
  },
  {
    name: "Password minimum length",
    test: () => Validator.password("12345").valid === false,
  },
  {
    name: "Password valid",
    test: () => Validator.password("password123").valid === true,
  },
  {
    name: "National code 10 digits",
    test: () => Validator.nationalCode("1234567890").valid === true,
  },
  {
    name: "National code invalid length",
    test: () => Validator.nationalCode("123").valid === false,
  },
  {
    name: "Persian number conversion",
    test: () => toPersianNumber(1234) === "۱۲۳۴",
  },
  {
    name: "English number conversion",
    test: () => toEnglishNumber("۱۲۳۴") === "1234",
  },
  {
    name: "Number range validation - within range",
    test: () => Validator.numberRange(500, 100, 1000, "مبلغ").valid === true,
  },
  {
    name: "Number range validation - out of range",
    test: () => Validator.numberRange(50, 100, 1000, "مبلغ").valid === false,
  },
];

let passed = 0;
let failed = 0;

console.log("\n🧪 Karixo Test Runner\n" + "=".repeat(50));

tests.forEach(({ name, test }) => {
  try {
    if (test()) {
      console.log(`✅ ${name}`);
      passed++;
    } else {
      console.log(`❌ ${name}`);
      failed++;
    }
  } catch (err) {
    console.log(`💥 ${name} - ${(err as Error).message}`);
    failed++;
  }
});

console.log("=".repeat(50));
console.log(`\n📊 نتایج: ${passed} موفق، ${failed} ناموفق از ${tests.length} تست\n`);

if (failed > 0) {
  process.exit(1);
}
