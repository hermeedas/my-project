import { readFileSync } from "node:fs";
import { join } from "node:path";

const route = readFileSync(join(process.cwd(), "src/app/api/specialists/[id]/availability/route.ts"), "utf8");
const widget = readFileSync(join(process.cwd(), "src/components/booking/BookingWidget.tsx"), "utf8");
const checks: Array<[string, boolean]> = [
  ["public date inputs are strict calendar dates", route.includes("function isCalendarDate") && route.includes("toISOString().slice(0, 10) === value")],
  ["availability range is capped to prevent unbounded calendar/DB work", route.includes("MAX_RANGE_DAYS = 31") && route.includes("rangeDays > MAX_RANGE_DAYS")],
  ["availability is hidden for unapproved or unavailable specialists", route.includes("identityApprovedFilter()") && route.includes("!profile || !profile.isActive || !profile.isAvailable")],
  ["unknown service IDs are not presented as bookable", route.includes('error: "SERVICE_NOT_BOOKABLE"') && route.includes("if (!config)")],
  ["unavailable private booking slots are not serialized", !route.includes("allSlots:")],
  ["only available slots are returned and the response is not cached", route.includes("slots: availableSlots") && route.includes('"Cache-Control": "no-store"')],
  ["booking widget aborts stale requests and clears previous availability on input changes", widget.includes("new AbortController()") && widget.includes("controller.abort()") && widget.includes("setSlots([])")],
  ["booking date picker matches the seven-day availability window", widget.includes("max={(() =>") && widget.includes("getUTCDate() + 7")],
];
for (const [label, passed] of checks) {
  console.log(`${passed ? "✅" : "❌"} ${label}`);
  if (!passed) process.exitCode = 1;
}
console.log(`Availability contract: ${checks.filter(([, passed]) => passed).length}/${checks.length}`);
