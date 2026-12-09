// ─── KARIXO PRODUCTION-RUNTIME DETECTION ──────────────────────────────────
// Single source of truth for deciding whether the app runs as a production
// deployment. Everything that gates on "is this a deployed production
// runtime" must go through this function — never infer from
// NEXT_PUBLIC_* flags, NODE_ENV alone, or a host marker on its own.
//
// Security rules (fail closed):
//   1. A PRODUCTION RUNTIME is never allowed dev tooling, test accounts,
//      fixed OTPs or preview-only auth shortcuts. `NODE_ENV=production` with
//      an explicit production host marker (CONTEXT=production) is ALWAYS
//      production, even if a preview flag is accidentally present.
//   2. `NEXT_PUBLIC_*` variables are bundled into the browser and MUST NEVER
//      activate an auth bypass. Nothing in this file reads them.
//   3. Recognized preview / branch contexts are the only non-production
//      exceptions to NODE_ENV=production.

export function isProductionRuntime(): boolean {
  if (process.env.NODE_ENV !== "production") return false;

  // An explicit production marker wins over any stale preview marker.
  if (process.env.CONTEXT === "production") return true;

  // Recognized preview / branch contexts are the only non-production
  // exceptions to NODE_ENV=production.
  if (
    process.env.CONTEXT === "deploy-preview" ||
    process.env.CONTEXT === "branch-deploy"
  ) {
    return false;
  }

  // NODE_ENV=production with no explicit preview marker: fail closed as
  // production. Misconfigured deploys must not silently become "dev".
  return true;
}

/**
 * True only for a local, undeployed development checkout. Used to gate
 * administrative seed routes and local-only origin defaults; it must never
 * enable an authentication bypass or select test credentials.
 */
export function isLocalDevelopmentRuntime(): boolean {
  if (isProductionRuntime()) return false;
  // Any real hosting marker (CONTEXT or the managed runtime) means deployed.
  return !process.env.CONTEXT && process.env.KARIXO_MANAGED_RUNTIME !== "true";
}
