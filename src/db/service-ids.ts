// ─── SERVICE ID CONVENTIONS ─────────────────────────────────────────────────
// The ONE implementation of the deterministic service id convention shared by
// the seed, the migrations, and every runtime module. No taxonomy data lives
// here — only the pure slug ↔ id derivation, so runtime code can depend on
// this module without importing the seed taxonomy.
//
//   slug ("ac-repair")  ⇄  id ("svc_ac_repair")   — injective: slugs never
//                                                    contain underscores.
// Admin-created services may also mint ids that do NOT follow this rule; those
// resolve only by direct id lookup, never by derivation.

export function serviceIdFromSlug(slug: string): string {
  return `svc_${slug.replace(/-/g, "_")}`;
}

/** Canonical service id (alias of the historical `serviceIdForSlug`). */
export function serviceIdForSlug(slug: string): string {
  return serviceIdFromSlug(slug);
}

/** Inverse of `serviceIdFromSlug`; returns null for non-service ids. */
export function serviceSlugFromId(id: string): string | null {
  const m = /^svc_([a-z0-9_]+)$/.exec(id);
  return m ? m[1].replace(/_/g, "-") : null;
}
