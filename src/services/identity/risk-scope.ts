import type { Pool, PoolClient } from "pg";
import { getServiceRiskProfile } from "@/db/service-risk";

// DB-authoritative risk resolution for a service slug (override → seeded →
// fail closed). Raw-SQL twin of resolveRiskProfiles() in src/db/catalog.ts,
// for the raw-pool identity modules. Returns null when the service cannot be
// resolved or classified — callers treat null as not-approvable.
export async function resolveRiskForSlug(
  c: Pick<Pool | PoolClient, "query">,
  slug: string
): Promise<{ risk: string; requiresLicense: boolean; allowExperiential: boolean } | null> {
  const svc = (
    await c.query<{ id: string; slug: string }>(
      `SELECT id, slug FROM services WHERE slug = $1 OR id = $1 LIMIT 1`,
      [slug]
    )
  ).rows[0];
  if (svc) {
    const o = (
      await c.query<{ risk_level: string; requires_license: boolean }>(
        `SELECT risk_level, requires_license FROM service_risk_overrides WHERE service_id = $1 LIMIT 1`,
        [svc.id]
      )
    ).rows[0];
    if (o) {
      return {
        risk: o.risk_level,
        requiresLicense: o.requires_license,
        allowExperiential: !o.requires_license && o.risk_level !== "CRITICAL",
      };
    }
    const seeded = getServiceRiskProfile(svc.slug);
    return seeded
      ? { risk: seeded.risk, requiresLicense: seeded.requiresLicense, allowExperiential: seeded.allowExperiential }
      : null;
  }
  const seeded = getServiceRiskProfile(slug);
  return seeded
    ? { risk: seeded.risk, requiresLicense: seeded.requiresLicense, allowExperiential: seeded.allowExperiential }
    : null;
}
