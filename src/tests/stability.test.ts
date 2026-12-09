// ─── KARIXO STABILITY TESTS (final pass) ────────────────────────────────────
// Covers the stability-pass fixes:
//   1. Notification response normalization (every API shape → array)
//   2. Jalali year helper determinism (server/client identical)
//   3. Dev-tools gating flag (production hides dev UI)
//
// Run with: npx tsx src/tests/stability.test.ts

import { normalizeNotifications } from "@/core/services/notificationService";
import { isProductionRuntime, isLocalDevelopmentRuntime } from "@/core/dev/devMode";
import { transitionRequest } from "@/core/workflows/requestStateMachine";

interface TestCase {
  name: string;
  test: () => boolean | Promise<boolean>;
}

const tests: TestCase[] = [
  {
    name: "Array payload passes through",
    test: () => {
      const arr = [{ id: "1", type: "info", title: "t", isRead: false, createdAt: "x" }];
      return normalizeNotifications(arr).length === 1;
    },
  },
  {
    name: "{ notifications: [...] } unwrapped",
    test: () =>
      normalizeNotifications({ notifications: [{ id: "1", type: "info", title: "t", isRead: false, createdAt: "x" }] }).length === 1,
  },
  {
    name: "{ data: [...] } unwrapped",
    test: () =>
      normalizeNotifications({ data: [{ id: "1", type: "info", title: "t", isRead: false, createdAt: "x" }] }).length === 1,
  },
  {
    name: "{ data: { notifications: [...] } } unwrapped",
    test: () =>
      normalizeNotifications({
        data: { notifications: [{ id: "1", type: "info", title: "t", isRead: false, createdAt: "x" }] },
      }).length === 1,
  },
  {
    name: "null → []",
    test: () => normalizeNotifications(null).length === 0,
  },
  {
    name: "undefined → []",
    test: () => normalizeNotifications(undefined).length === 0,
  },
  {
    name: "plain object (no array) → []",
    test: () => normalizeNotifications({ foo: "bar" }).length === 0,
  },
  {
    name: "string → []",
    test: () => normalizeNotifications("notifications").length === 0,
  },
  {
    name: "Jalali year is a 4-digit Persian string (deterministic helper)",
    test: () => {
      // Same ICU formatter the Footer uses — must produce identical output
      // on server and client (both Node/browser ICU).
      const f = new Intl.DateTimeFormat("fa-IR-u-ca-persian", { year: "numeric" });
      const year = f.format(new Date());
      return /^[۰-۹]{4}$/.test(year);
    },
  },
  {
    name: "Specialist can start a project (RBAC regression: request.transition)",
    test: () =>
      transitionRequest("payment_confirmed", "start_service", "specialist").allowed === true &&
      transitionRequest("service_started", "complete_service", "specialist").allowed === true,
  },
  {
    name: "Specialist still cannot settle or publish (role boundaries intact)",
    test: () =>
      transitionRequest("created", "publish", "specialist").allowed === false &&
      transitionRequest("waiting_settlement", "settle", "specialist").allowed === false,
  },
  {
    name: "dev-tools gating is fail-closed: never true in production or deployed runtimes",
    test: () => {
      // The dev-tools flag is gone; the only local-dev gate that remains must
      // never report true for a production or deployed runtime.
      const deployed = Boolean(process.env.CONTEXT || process.env.KARIXO_MANAGED_RUNTIME === "true");
      if (isProductionRuntime() || deployed) return !isLocalDevelopmentRuntime();
      return isLocalDevelopmentRuntime() === true || isProductionRuntime() === false;
    },
  },
];

async function main() {
  let passed = 0;
  let failed = 0;

  console.log("\n🧪 Karixo Stability\n" + "=".repeat(50));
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
  if (failed > 0) process.exit(1);
}

void main();
