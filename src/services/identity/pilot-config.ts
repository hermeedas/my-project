import { managedPgConfig } from "../../../scripts/managed-postgres.mjs";
import { managedTargetQuery, matchesManagedEndpoint, parseManagedTargetId } from "../../../scripts/managed-target.mjs";

type Env = Readonly<Record<string, string | undefined>>;
/** The identity pilot is enabled only against an independently pinned staging DB. */
export function managedIdentityTarget(env: Env) {
  if (env.KARIXO_MANAGED_RUNTIME !== "true" || env.KARIXO_DEPLOYMENT_ENV !== "staging" || env.CONTEXT !== "production" ||
      env.NODE_ENV !== "production" || env.DATABASE_SSL !== "verify-full" || env.NODE_TLS_REJECT_UNAUTHORIZED === "0" ||
      env.MIGRATION_DATABASE_URL) return null;
  const id = parseManagedTargetId(env.IDENTITY_MANAGED_TARGET_ID);
  if (!id || id !== parseManagedTargetId(env.KARIXO_MANAGED_TARGET_ID)) return null;
  try {
    const db = managedPgConfig(env.DATABASE_URL ?? "");
    if (!/(?:^|[_-])staging(?:[_-]|$)/i.test(db.database || "") || !matchesManagedEndpoint(db,env.KARIXO_MANAGED_TARGET_ENDPOINT)) return null;
    return managedTargetQuery(id,db.database,db.user);
  } catch { return null; }
}

export async function identityTargetAttested(env: Env, query?: (proof: ReturnType<typeof managedTargetQuery>) => Promise<{rows: {matched?: boolean}[]}>) {
  if (env.KARIXO_MANAGED_RUNTIME !== "true") return true;
  const proof = managedIdentityTarget(env);
  if (!proof) return false;
  try {
    if (query) return (await query(proof)).rows[0]?.matched === true;
    const { pool } = await import("@/db");
    return (await pool.query(proof)).rows[0]?.matched === true;
  } catch { return false; }
}

export function pilotEnvironment(env: Env): boolean {
  const runtime = env.KARIXO_MANAGED_RUNTIME === "true" ? !!managedIdentityTarget(env) : env.CONTEXT === "deploy-preview";
  return env.KARIXO_IDENTITY_PILOT === "isolated-staging" && runtime && env.NEXT_PUBLIC_USE_MOCK_API !== "true" &&
    env.E2E_ALLOW_TEST_AUTH !== "true" && env.ALLOW_TEST_AUTH !== "true";
}
export function pilotUser(env: Readonly<Record<string, string | undefined>>, id: string, role: string): boolean {
  return pilotEnvironment(env) && role === "specialist" &&
    (env.IDENTITY_STAGING_USER_IDS ?? "").split(",").some((user) => user.trim() === id);
}
export function pilotFingerprintKey(env: Readonly<Record<string, string | undefined>>): Buffer | null {
  const v = env.IDENTITY_HMAC_KEY;
  if (!v || !/^[a-f0-9]{64}$/i.test(v)) return null;
  return Buffer.from(v, "hex");
}

export function pilotReviewer(env: Readonly<Record<string, string | undefined>>, id: string, role: string): boolean {
  return pilotEnvironment(env) && ["admin", "super_admin", "moderator"].includes(role) &&
    (env.IDENTITY_STAGING_REVIEWER_IDS ?? "").split(",").some((user) => user.trim() === id);
}
