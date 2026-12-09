// ─── KARIXO COMPREHENSIVE TEST SUITE RUNNER ─────────────────────────────────
// Executes all core test suites in sequence and prints an executive report.

import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";

const suites = [
  { name: "1. Autonomous AI Agent Core", file: "src/tests/agent-core.test.ts" },
  { name: "2. Security & Penetration Hardening", file: "src/tests/security-audit.test.ts" },
  { name: "3. Input Validation & Data Normalization", file: "src/tests/validation.test.ts" },
  { name: "4. Escrow & Business Rules Engine", file: "src/tests/business-rules.test.ts" },
  { name: "5. Platform Stability & Role Boundaries", file: "src/tests/stability.test.ts" },
  { name: "6. OTP & Melipayamak Registration Flow", file: "src/tests/registration-flow.test.ts" },
  { name: "7. Specialist Role & Bank Card Verification", file: "src/tests/specialist-role.test.ts" },
  { name: "8. Provider Failures & Graceful Recovery", file: "src/tests/provider-failures.test.ts" },
  { name: "9. External Integrations & Gateway Matrix", file: "src/tests/external-integrations.test.ts" },
  { name: "10. API Authorization & Rate-Limit Regressions", file: "src/tests/api-authorization.test.ts" },
  { name: "11. Database Schema Health & Index Coverage", file: "src/tests/schema-health.test.ts" },
  { name: "12. Concurrency Safety & Transaction Integrity", file: "src/tests/concurrency-safety.test.ts" },
  { name: "13. Input Hardening & Pagination Bounds", file: "src/tests/input-hardening.test.ts" },
  { name: "14. Connection Pool Resilience", file: "src/tests/pool-resilience.test.ts" },
  { name: "15. Proxy Bundle Contract", file: "src/tests/proxy-bundle.test.ts" },
  { name: "16. API Robustness & Identifier Guards", file: "src/tests/api-robustness.test.ts" },
  { name: "17. Financial Architecture & Ledger Guards", file: "src/tests/financial-architecture.test.ts" },
  { name: "18. Mobile Landing Geometry", file: "src/tests/mobile-landing-geometry.test.ts" },
  { name: "19. Specialist Delivery Capabilities", file: "src/tests/delivery-capabilities.test.ts" },
  { name: "20. Financial Language & Trust Messaging", file: "src/tests/financial-language.test.ts" },
  { name: "21. Customer Dashboard Journey", file: "src/tests/customer-dashboard.test.ts" },
  { name: "22. Production Mock Payment Fail-Closed", file: "src/tests/production-mock-payment.test.ts" },
  { name: "23. Production Hardening (OTP / files / IDOR / sessions)", file: "src/tests/production-hardening.test.ts" },
  { name: "24. Scheduled Jobs (auto-release / orchestrator / worker auth)", file: "src/tests/scheduled-jobs.test.ts" },
  { name: "25. Search Consistency (DB-first search / sitemap / seed parity)", file: "src/tests/search-consistency.test.ts" },
  { name: "26. Observability (Sentry PII scrub / logger / error handler)", file: "src/tests/observability.test.ts" },
  { name: "27. Realtime (Supabase JWT mint/verify / channel mapping / RLS)", file: "src/tests/realtime.test.ts" },
  { name: "28. Query Keys (TanStack contract / optimistic rollback / money safety)", file: "src/tests/query-keys.test.ts" },
  { name: "29. UI Accessibility Contract (Radix swaps / shims / geometry)", file: "src/tests/ui-a11y.test.ts" },
  { name: "30. Booking Timezone (zoned min-advance / DST / calendar math / leases)", file: "src/tests/booking-timezone.test.ts" },
  { name: "31. Slot Reservations (lease renew / contention / consume / purge)", file: "src/tests/slot-reservation.test.ts" },
  { name: "32. RBAC Drift (matrix ↔ DB mirror / sync invariant)", file: "src/tests/rbac-drift.test.ts" },
  { name: "33. Recovery Codes (HMAC storage / single-use claim / login)", file: "src/tests/recovery-codes.test.ts" },
  { name: "34. Staff TOTP (RFC 6238 vectors / encrypted secret / fail-closed gate)", file: "src/tests/totp.test.ts" },
  { name: "35. Session Management (list / revoke / ownership / self-revoke guard)", file: "src/tests/session-management.test.ts" },
  { name: "36. Dispute Workflow (ticket→case promotion / escrow hold / auth)", file: "src/tests/dispute-workflow.test.ts" },
  { name: "37. Taxonomy Integrity (SSOT invariants / 4th-level groups / search / DB parity)", file: "src/tests/taxonomy-integrity.test.ts" },
  { name: "38. Verification & Service Qualification (risk engine / 10 scenarios / forgery / migration / marketplace)", file: "src/tests/verification-qualification.test.ts" },
  { name: "39. SEO Indexability & Discovery (gate SSOT / service+location supply / truthful JSON-LD / sitemap parity)", file: "src/tests/seo-indexability.test.ts" },
  { name: "40. SEO Local + Opportunity (city gate / GSC opportunity model / brand entity / no fabricated volume)", file: "src/tests/seo-local-and-opportunity.test.ts" },
  { name: "41. Identity Vocabulary & Phase-0 Unification (spelling parity / one review writer / one trust+completion formula / derived deposit policy)", file: "src/tests/identity-vocabulary.test.ts" },
  { name: "42. Service Workflow & Capability Config (901-service derivation / risk→mode invariants / requirement registry / migration 0032 hygiene / DB mirror parity)", file: "src/tests/service-workflow.test.ts" },
  { name: "43. Specialist Capability Engine (pure+total resolver / §I.1 gate order / no dead-end locks / server enforcement of §D.5 / onboarding_state is UX-only)", file: "src/tests/capability-engine.test.ts" },
  { name: "44. Central Dashboard & Capability Presentation (one engine keyed by capability / three render modes / locked is never a redirect / client never decides / flag-gated rollout)", file: "src/tests/capability-presentation.test.ts" },
  { name: "45. Capability Presentation Render (resolver → serializer → real components → DOM / three modes verified per capability / inert locked bodies / no PII rendered / hostile states)", file: "src/tests/capability-render.test.ts" },
  { name: "46. Phase 4 — Service Workflows, Per-Service Pricing & Resumable Onboarding (price_override validated once and reject-never-clamp / workflow facts derived not restated / grouping fails closed / onboarding is UX-only / nav is a ladder)", file: "src/tests/phase4-workflows.test.ts" },
  { name: "47. SEO Surface (robots disallow / sitemap structure / 404 noindex / private layouts noindex / canonical absolute / OG / JSON-LD / server-rendered profile / dynamic OG images)", file: "src/tests/seo-surface.test.ts" },
  { name: "48. Authoritative Redirect & Server Page Guard (server-side destination / role-safe next / legacy token removed / verification review RBAC)", file: "src/tests/auth-redirect.test.ts" },
  { name: "49. WebAuthn / Passkey (challenge digest & single-use / staff-eligibility / credential ownership / counter regression / enumeration-safe login)", file: "src/tests/webauthn.test.ts" },
  { name: "50. First Super Admin Bootstrap (env-secret / one-time / rate-limit / audit / authoritative session)", file: "src/tests/super-admin-bootstrap.test.ts" },
  { name: "51. Sensitive-Action Step-Up (server freshness / assurance / TOTP step-up / guard in request path)", file: "src/tests/step-up.test.ts" },
  { name: "52. Durable Rate Limiting (postgres backend in auth path / persisted windows / no in-memory auth calls)", file: "src/tests/durable-rate-limit.test.ts" },
  { name: "53. Dev-Mode / Test-Auth Production Gate (fail-closed runtime detection / no client-visible env auth bypass)", file: "src/tests/dev-mode-security.test.ts" },
  { name: "54. Separated Auth Entries (one screen per audience / public entry passkey removed / entry↔role enforced server-side / no-guard-loop)", file: "src/tests/auth-entries.test.ts" },
  { name: "55. Unified Ticket System (taxonomy SSOT / SLA clock / fair routing / staff vs customer contract)", file: "src/tests/ticket-system.test.ts" },
  { name: "56. Idle-aware Performance (hero/GPU budgets / scroll RAF / deferred homepage data / hidden-tab timers)", file: "src/tests/performance-contract.test.ts" },
  { name: "62. Staff Username + Password Auth (scrypt verifier / lockout / policy / entry-credential separation / panel provisioning)", file: "src/tests/staff-password-auth.test.ts" },
  { name: "63. Financial Payment Hardening (gateway boundary / refund fail-closed / payout evidence)", file: "src/tests/financial-payment-hardening.test.ts" },
  { name: "64. Analytics Integrity (real denominators / no fabricated KPIs / truthful error states)", file: "src/tests/analytics-integrity.test.ts" },
  { name: "65. Provider Truthfulness (storage fail-closed / notification delivery / health status)", file: "src/tests/provider-truthfulness.test.ts" },
  { name: "66. Booking Availability Contract (IDOR / date bounds / private calendar / stale UI state)", file: "src/tests/availability-contract.test.ts" },
  { name: "67. Public Profile Privacy (published-only access / least-privilege select / bounded reviews)", file: "src/tests/public-profile-privacy.test.ts" },
  { name: "68. Public Specialist Search Isolation (verified-only API / no internal user IDs / admin boundary)", file: "src/tests/public-specialists-search.test.ts" },
  { name: "69. Admin User Data Access (least-privilege columns / role mutation boundary / PII admin scope)", file: "src/tests/admin-data-access.test.ts" },
  { name: "69b. RBAC Tamper (fresh step-up / no staff grant from user editor / role-change invalidation / self-lockout / forged origin)", file: "src/tests/rbac-tamper.test.ts" },
  { name: "69c. Cross-Entry Role Boundaries (staff identity immutability / stale-profile drift / profile adoption / OTP role rewrite)", file: "src/tests/security-role-boundaries.test.ts" },
  { name: "70. KIV Architecture (fail-closed state machine / human-only decisions / explicit consent / safe pending migration)", file: "src/tests/kiv-architecture.test.ts" },
  { name: "71. KIV Model Supply Chain (offline-only local artifacts / approved license / path containment / pinned SHA-256)", file: "src/tests/kiv-model-artifact.test.ts" },
  { name: "72. KIV Encrypted Artifact Storage (AES-256-GCM / key rotation / serverless fail-closed / retention deletion)", file: "src/tests/kiv-storage.test.ts" },
  { name: "73. KIV Bounded Multipart Upload (stream limits / allowlisted fields / no pre-buffering)", file: "src/tests/kiv-multipart.test.ts" },
  { name: "74. KIV One-Time Migration Runner (checksum / ledger / interruption detection / fail-closed replay guard)", file: "src/tests/kiv-migration-runner.test.ts" },
  { name: "75. KIV Security Boundary (storage / access scope / logs / telemetry / external services)", file: "src/tests/kiv-security-boundary.test.ts" },
  { name: "76. Public Fixture Exclusion (production seed guard / no fabricated user-facing data)", file: "src/tests/public-fixture-exclusion.test.ts" },
  { name: "77. Runtime De-Seed (resolver never reads the seed / context gap-fills from DB rows / booking resolver is seed-free / DB override reaches every gate)", file: "src/tests/deseed-runtime.test.ts" },
  { name: "78. Trusted Client-IP (XFF trust model / IPv4+IPv6 validation / proxy hops / source contract)", file: "src/tests/client-ip.test.ts" },
];

// Include standalone suites even if a contributor forgot to add a report label.
const enrolled = new Set(suites.map((suite) => suite.file));
for (const name of readdirSync("src/tests").filter((name) => name.endsWith(".test.ts")).sort()) {
  const file = `src/tests/${name}`;
  if (!enrolled.has(file)) suites.push({ name, file });
}

console.log("\n=======================================================");
console.log("🚀 KARIXO PLATFORM COMPREHENSIVE TEST SUITE");
console.log("=======================================================");

let allPassed = true;
let totalPassedSuites = 0;

for (const suite of suites) {
  console.log(`\n⏳ Running: ${suite.name}...`);
  // These two identity suites deliberately expose synthetic provider seams
  // only when NODE_ENV=test. The local dotenv is commonly development and
  // production-like test runs are safer by default, so scope the override to
  // the test processes that need the explicit seam.
  const suiteEnv = ["src/tests/identity-assurance.test.ts", "src/tests/identity-pilot.test.ts"].includes(suite.file)
    ? { ...process.env, NODE_ENV: "test" as const }
    : process.env;
  const result = spawnSync(process.execPath, ["--import", "tsx", suite.file], {
    stdio: "inherit",
    env: suiteEnv,
    timeout: 120_000,
    killSignal: "SIGKILL",
  });

  if (result.status === 0) {
    totalPassedSuites++;
  } else {
    allPassed = false;
    console.error(`❌ Suite failed: ${suite.name}${result.error ? ` (${result.error.message})` : ""}`);
  }
}

console.log("\n=======================================================");
if (allPassed) {
  console.log(`🎉 ALL ${totalPassedSuites}/${suites.length} TEST SUITES PASSED WITH 100% GREEN!`);
} else {
  console.error(`⚠️ SOME TEST SUITES FAILED (${totalPassedSuites}/${suites.length} passed).`);
}
console.log("=======================================================\n");

process.exit(allPassed ? 0 : 1);
