// Customer dashboard next-action helper — no DB, no browser.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  getCustomerRequestNextAction,
  isCustomerRequestOpen,
} from "@/core/client/customerRequestNextAction";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, extra?: unknown) {
  if (ok) {
    passed++;
    console.log(`✅ ${name}`);
  } else {
    failed++;
    console.log(`❌ ${name}`, extra ?? "");
  }
}

const dashboard = readFileSync(join(process.cwd(), "src/app/client/dashboard/page.tsx"), "utf8");

console.log("\n🧭 Customer dashboard journey");
console.log("==================================================");

check(
  "offers_received is an attention step to request detail",
  getCustomerRequestNextAction("offers_received", "req_1")?.attention === true &&
    getCustomerRequestNextAction("offers_received", "req_1")?.href === "/client/requests/req_1"
);

check(
  "waiting_payment points to payment page for that request",
  getCustomerRequestNextAction("waiting_payment", "req_9")?.href === "/client/payment?request=req_9"
);

check(
  "service_completed asks the customer to confirm",
  getCustomerRequestNextAction("service_completed", "req_2")?.label.includes("تایید") === true
);

check(
  "disputed stays visible as an open request needing attention",
  isCustomerRequestOpen("disputed") === true &&
    getCustomerRequestNextAction("disputed", "req_3")?.attention === true
);

check("settled is not an open request", isCustomerRequestOpen("settled") === false);

check(
  "payment success is not treated as settlement",
  getCustomerRequestNextAction("payment_confirmed", "req_4")?.label.includes("تسویه") === false &&
    getCustomerRequestNextAction("waiting_settlement", "req_4")?.label.includes("تسویه") === true
);

check(
  "Dashboard links to existing payments page (no new finance surface)",
  dashboard.includes('href="/client/payments"') && dashboard.includes("تراکنش‌ها")
);

check(
  "Dashboard does not claim custodial escrow/wallet",
  !dashboard.includes("صندوق امانت") && !dashboard.includes("کیف پول")
);

check(
  "Dashboard shows a next-action line from the helper",
  dashboard.includes("getCustomerRequestNextAction") && dashboard.includes("قدم بعدی")
);

check(
  "Failed request load has a retry empty state",
  dashboard.includes("loadError") && dashboard.includes("تلاش مجدد")
);

console.log("==================================================");
console.log(
  failed === 0
    ? `🎉 CUSTOMER DASHBOARD: ${passed}/${passed + failed} PASSED`
    : `⚠️ ${failed} FAILED, ${passed} passed`
);
process.exit(failed > 0 ? 1 : 0);
