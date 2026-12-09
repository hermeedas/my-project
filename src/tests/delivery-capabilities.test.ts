import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CapabilityError,
  parseDeliveryInput,
  toCapabilityView,
  publicCapabilitySummary,
  isHybrid,
  locationRequired,
  uniqueModes,
} from "@/core/specialist/deliveryCapabilities";
import { DEFAULT_PAYMENT_POLICY } from "@/core/finance/paymentPolicy";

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

function throwsCode(fn: () => void, code: string): boolean {
  try {
    fn();
    return false;
  } catch (e) {
    return e instanceof CapabilityError && e.code === code;
  }
}

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

console.log("\n🛠️  Specialist delivery capabilities");
console.log("=".repeat(50));

check("Online-only is valid without location", (() => {
  const v = parseDeliveryInput({ deliveryModes: ["online"] });
  return v.deliveryModes[0] === "online" && !locationRequired(uniqueModes(v.deliveryModes));
})());

check("On-site without area is rejected", throwsCode(
  () => parseDeliveryInput({ deliveryModes: ["on_site"] }),
  "SERVICE_AREA_REQUIRED"
));

check("On-site with radius is valid", (() => {
  const v = parseDeliveryInput({
    deliveryModes: ["on_site"],
    serviceArea: { radiusKm: 25, cityIds: [], allowsOutsideArea: false },
  });
  return v.serviceArea.radiusKm === 25;
})());

check("On-site can fall back to specialist city", (() => {
  const v = parseDeliveryInput({ deliveryModes: ["on_site"] }, { cityId: "tehran-city-0" });
  return v.deliveryModes.includes("on_site");
})());

check("Visit without presence is rejected", throwsCode(
  () => parseDeliveryInput({ deliveryModes: ["online"], requiresVisit: true }),
  "VISIT_REQUIRES_PRESENCE"
));

check("Invalid mode is rejected", throwsCode(
  () => parseDeliveryInput({ deliveryModes: ["teleport"] }),
  "DELIVERY_MODE_INVALID"
));

check("Empty modes rejected on save", throwsCode(
  () => parseDeliveryInput({ deliveryModes: [] }),
  "DELIVERY_MODE_REQUIRED"
));

check("Hybrid = online + on_site", isHybrid(["online", "on_site"]) === true);

check("Client cannot set paymentMode", throwsCode(
  () => parseDeliveryInput({ deliveryModes: ["online"], paymentMode: "post_completion" }),
  "PAYMENT_POLICY_SERVER_CONTROLLED"
));

check("Client cannot set contactUnlockRule", throwsCode(
  () => parseDeliveryInput({ deliveryModes: ["online"], contactUnlockRule: "never" }),
  "PAYMENT_POLICY_SERVER_CONTROLLED"
));

check("Milestone preference does not change platform policy", (() => {
  const view = toCapabilityView(parseDeliveryInput({
    deliveryModes: ["online"],
    acceptsMilestoneWork: true,
  }));
  return view.acceptsMilestoneWork === true && view.platformPaymentMode === DEFAULT_PAYMENT_POLICY.paymentMode;
})());

check("Unconfigured specialists are not treated as filtered-out", (() => {
  const s = publicCapabilitySummary([]);
  return s.configured === false && s.modes.length === 0;
})());

check("Inactive configs are ignored in public summary", (() => {
  const s = publicCapabilitySummary([
    { deliveryModes: ["online"], requiresVisit: false, acceptsUrgent: true, isActive: false },
  ]);
  return s.configured === false && s.acceptsUrgent === false;
})());

const apiSrc = read("src/app/api/specialists/me/service-booking-configs/route.ts");
check("Own-config API uses session specialist profile, not body.specialistId",
  apiSrc.includes("getSpecialistProfileForUser") && !apiSrc.includes("body.specialistId")
);

check("Explore default listing does not require delivery_modes", (() => {
  const src = read("src/app/api/specialists/route.ts");
  return src.includes("Opt-in capability filter") && src.includes('deliveryMode === "online"');
})());

check("Contact unlock policy module is unchanged as server-controlled", (() => {
  const src = read("src/core/finance/contactUnlock.ts");
  return src.includes("DEFAULT_PAYMENT_POLICY.contactUnlockRule");
})());

check("Migration is additive (IF NOT EXISTS, default empty modes)", (() => {
  const sql = read("drizzle/0021_service_delivery_capabilities.sql");
  return sql.includes("ADD COLUMN IF NOT EXISTS") && sql.includes("delivery_modes") && sql.includes("'[]'");
})());

console.log("=".repeat(50));
console.log(failed === 0 ? `🎉 ${passed}/${passed + failed} PASSED\n` : `⚠️ ${failed} failed, ${passed} passed\n`);
if (failed > 0) process.exit(1);
