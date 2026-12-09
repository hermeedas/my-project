import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");
const api = read("src/app/api/admin/analytics/route.ts");
const page = read("src/app/admin/(panel)/analytics/page.tsx");
const legacy = read("src/core/services/analyticsService.ts");
const dashboardApi = read("src/app/api/admin/dashboard/route.ts");
const checks: Array<[string, boolean]> = [
  ["registration conversion is unavailable rather than hard-coded", api.includes("registrationRate: null") && !api.includes("registrationRate: 6.7")],
  ["funnel starts with persisted counts, not estimated visits", api.includes('label: "ثبت‌نام"') && !api.includes("totalUsers?.value ?? 0) * 15")],
  ["offer and payment metrics use persisted request/payment states", api.includes("count(distinct ${offers.requestId})") && api.includes("CAPTURED_PAYMENT_STATUSES")],
  ["rolling 30-day payment total uses the correct 30-day boundary", api.includes("30 * 24 * 60 * 60 * 1000") && page.includes("۳۰ روز اخیر")],
  ["daily payment chart is explicitly labelled as gross captured volume", page.includes("مبلغ پرداخت ثبت‌شده روزانه (ناخالص)")],
  ["funnel does not calculate misleading stage percentages", !page.includes("const conversion =") && !page.includes("conversion.toFixed")],
  ["analytics errors are surfaced instead of returned as successful zero data", api.includes("success: false") && page.includes("ANALYTICS") && page.includes("تلاش دوباره")],
  ["production analytics does not POST to a missing /api/analytics endpoint", !legacy.includes('fetch("/api/analytics"')],
  ["empty category data is not replaced with a fabricated count", api.includes("requestsByCategory,") && !api.includes('label: "بدون داده", value: 1') && page.includes("هنوز درخواستی برای دسته‌بندی ثبت نشده است")],
  ["admin revenue charts include all captured escrow/payment lifecycle states", dashboardApi.includes("CAPTURED_PAYMENT_STATUSES") && dashboardApi.includes("inArray(payments.status, CAPTURED_PAYMENT_STATUSES)")],
  ["admin dashboard failure response does not convert database errors into zero-valued success", dashboardApi.includes("ADMIN_DASHBOARD_UNAVAILABLE") && dashboardApi.includes("status: 503") && !dashboardApi.includes("totalUsers: 0")],
];

for (const [name, ok] of checks) console.log(`${ok ? "✅" : "❌"} ${name}`);
console.log(`Analytics integrity: ${checks.filter(([, ok]) => ok).length}/${checks.length}`);
process.exit(checks.every(([, ok]) => ok) ? 0 : 1);
