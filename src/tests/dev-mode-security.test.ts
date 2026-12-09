// ─── PRODUCTION-RUNTIME GATE (fail closed) ──────────────────────────────────
// Verifies the fail-closed auth-bypass rules against the production/local
// runtime split:
//   * production runtime is ALWAYS detected, even when a stale preview marker
//     is present alongside an explicit production marker,
//   * a client-visible NEXT_PUBLIC flag can NEVER enable dev auth in any
//     deployed or production-mode runtime,
//   * local, undeployed development checkouts are the ONLY place dev tooling
//     may run (no auth bypass with them either),
//   * the real OTP request route never echoes the code or a fixed/test OTP,
//   * the seed route is only reachable from local development.
//
// Runs in its own child process (see run-all).

import {
  isProductionRuntime,
  isLocalDevelopmentRuntime,
} from "@/core/dev/devMode";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { otpChallenges } from "@/db/otp-schema";
import { syntheticPhone } from "./helpers/synthetic-otp";
import { GET as seedRoute } from "@/app/api/seed/route";

function fakeAuthReq(body: unknown): any {
  return {
    json: async () => body,
    headers: { get: () => "1.2.3.4" },
  };
}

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

function withEnv(env: Record<string, string | undefined>, fn: () => void) {
  const backup: Record<string, string | undefined> = {};
  for (const key of Object.keys(env)) {
    backup[key] = process.env[key];
    if (env[key] === undefined) delete process.env[key];
    else process.env[key] = env[key];
  }
  try {
    fn();
  } finally {
    for (const key of Object.keys(env)) {
      if (backup[key] === undefined) delete process.env[key];
      else process.env[key] = backup[key];
    }
  }
}

async function withEnvAsync<T>(env: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> {
  const backup: Record<string, string | undefined> = {};
  for (const key of Object.keys(env)) {
    backup[key] = process.env[key];
    if (env[key] === undefined) delete process.env[key];
    else process.env[key] = env[key];
  }
  try {
    return await fn();
  } finally {
    for (const key of Object.keys(env)) {
      if (backup[key] === undefined) delete process.env[key];
      else process.env[key] = backup[key];
    }
  }
}

async function main() {
  console.log("\n🔐 Production-runtime gate");

  // ── production runtime detection (fail closed) ───────────────────────────
  withEnv(
    { NODE_ENV: "production", CONTEXT: "production", NEXT_PUBLIC_USE_MOCK_API: "true" },
    () => {
      check(
        "explicit production marker wins over any preview flag",
        isProductionRuntime() === true,
        { NODE_ENV: process.env.NODE_ENV, CONTEXT: process.env.CONTEXT }
      );
      check("production runtime is never a local development runtime", isLocalDevelopmentRuntime() === false);
    }
  );

  withEnv(
    { NODE_ENV: "production", CONTEXT: undefined, NEXT_PUBLIC_USE_MOCK_API: undefined },
    () => check("production runtime without any preview marker is production", isProductionRuntime() === true)
  );

  withEnv(
    { NODE_ENV: "production", CONTEXT: "branch-deploy" },
    () => check("a recognized preview context is not a production runtime", isProductionRuntime() === false)
  );

  // ── production-mode previews fail closed regardless of public flags ─────
  withEnv(
    { NODE_ENV: "production", CONTEXT: "deploy-preview", NEXT_PUBLIC_USE_MOCK_API: "true" },
    () => {
      check("production preview is not a production runtime", isProductionRuntime() === false);
      check("production preview is never a local development runtime", isLocalDevelopmentRuntime() === false);
    }
  );

  withEnv(
    { NODE_ENV: "production", CONTEXT: "branch-deploy", NEXT_PUBLIC_USE_MOCK_API: "true", ALLOW_TEST_AUTH: "true", E2E_ALLOW_TEST_AUTH: "true" },
    () => check("server-only test-auth flags cannot make a preview a local development runtime", isLocalDevelopmentRuntime() === false)
  );

  // ── local development stays usable ───────────────────────────────────────
  withEnv(
    { NODE_ENV: "development", CONTEXT: undefined, KARIXO_MANAGED_RUNTIME: undefined, NEXT_PUBLIC_USE_MOCK_API: undefined },
    () => check("local development is a local development runtime", isLocalDevelopmentRuntime() === true)
  );

  withEnv(
    { NODE_ENV: "development", CONTEXT: "production" },
    () => check("a hosting marker makes even development non-local", isLocalDevelopmentRuntime() === false)
  );

  withEnv(
    { NODE_ENV: "development", KARIXO_MANAGED_RUNTIME: "true", CONTEXT: undefined },
    () => check("the managed production image marker makes development non-local", isLocalDevelopmentRuntime() === false)
  );

  // ── the seed route is only reachable from local development ──────────────
  withEnv(
    { NODE_ENV: "production", CONTEXT: "production", KARIXO_MANAGED_RUNTIME: "true" },
    async () => {
      const res = await seedRoute();
      check("seed route refuses a production runtime", res.status === 404, res.status);
    }
  );

  // ── real OTP request route under a production runtime ────────────────────
  // The route's environment is read at call time, so emulating production
  // inside this process and importing the route is the real thing.
  const TEST_PHONE = syntheticPhone();
  const cleanupTestRow = async () => {
    try {
      await db.delete(otpChallenges).where(eq(otpChallenges.phone, TEST_PHONE));
    } catch { /* ignore */ }
    try {
      await db.delete(users).where(eq(users.phone, TEST_PHONE));
    } catch { /* ignore */ }
  };
  try {
    await import("@/db");
    await withEnvAsync(
      {
        NODE_ENV: "production",
        CONTEXT: "production",
        KARIXO_MANAGED_RUNTIME: "true",
        NEXT_PUBLIC_USE_MOCK_API: "true",
        ALLOW_TEST_AUTH: undefined,
        E2E_ALLOW_TEST_AUTH: undefined,
      },
      async () => {
        const { POST: requestOtp } = await import("@/app/api/auth/otp/request/route");
        const res = await requestOtp(
          fakeAuthReq({ phone: TEST_PHONE, register: false })
        );
        const body = await res.json();
        check(
          "production OTP request NEVER returns _dev_otp (even with NEXT_PUBLIC mock=true)",
          (body as Record<string, unknown>)._dev_otp === undefined,
          body
        );
        check(
          "production OTP request never echoes the code in any other field",
          (body as Record<string, unknown>).code === undefined && (body as Record<string, unknown>).otpCode === undefined,
          body
        );
        check(
          "production OTP request keeps the generic enumeration-safe envelope",
          body.error !== "REGISTRATION_REQUIRED" && body.error !== "ALREADY_REGISTERED",
          body
        );
      }
    );
  } finally {
    // The only row this suite may ever create for this phone is the pending
    // row + challenge the real request route writes — delete exactly that.
    await cleanupTestRow();
  }

  // ── module-level baseline (process was started without NODE_ENV=production) ─
  check(
    "baseline runtime classification is coherent",
    (isProductionRuntime() && !isLocalDevelopmentRuntime()) ||
      (!isProductionRuntime() && (isLocalDevelopmentRuntime() || Boolean(process.env.CONTEXT || process.env.KARIXO_MANAGED_RUNTIME === "true") === false)),
    { runtime: isProductionRuntime(), local: isLocalDevelopmentRuntime() }
  );

  console.log(`\n🔐 Production-runtime gate: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error("❌ production-runtime gate suite crashed:", err);
  process.exit(1);
});
