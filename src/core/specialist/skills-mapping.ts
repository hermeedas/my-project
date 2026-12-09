// ─── SKILLS → SPECIALTY MAPPING — deterministic migration helper ─────────────
// The legacy free-text `specialist_profiles.skills` entries are migrated to
// canonical `specialist_services` claims. This module is the ONLY place that
// decides whether a raw string maps to a service. It never guesses:
//
//   mapped    — exactly one service matches (by normalized name, slug or
//               canonical svc_ id); safe to auto-link.
//   ambiguous — two or more DIFFERENT services match; left for an admin.
//   unmatched — nothing matches; preserved in the unmapped table.
//
// Pure and dependency-light so it is unit-testable and reusable from the
// migration script (scripts/migrate-skills-to-specialties.mjs).

/** Normalizes a raw skill string for comparison (not for display). */
export function normalizeSkill(raw: string): string {
  return (
    String(raw ?? "")
      .normalize("NFKC")
      // Arabic → Persian letter variants
      .replace(/[يى]/g, "ی")
      .replace(/ك/g, "ک")
      .replace(/ة/g, "ه")
      // ZWNJ and BOM become a plain space separator
      .replace(/[\u200c\ufeff]/g, " ")
      // Common punctuation → space
      .replace(/[()\[\]{}<>«»"'،,./\\|+*&^%$#@!?؟:;\-_—–]+/g, " ")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim()
  );
}

export interface MappingCandidate {
  id: string;        // canonical service id (svc_<slug_with_underscores>)
  slug: string;      // service slug
  name: string;      // display name (Persian)
}

export type MappingOutcome =
  | { status: "mapped"; serviceId: string }
  | { status: "ambiguous"; candidateIds: string[] }
  | { status: "unmatched" };

/**
 * Builds the lookup index from the candidate services. Duplicate normalized
 * keys pointing at DIFFERENT service ids are recorded as ambiguous — never
 * auto-resolved to the first hit.
 */
export function buildSkillIndex(candidates: readonly MappingCandidate[]): {
  byKey: Map<string, string>;
  ambiguous: Map<string, string[]>;
} {
  const buckets = new Map<string, Set<string>>();

  const addKey = (key: string, serviceId: string) => {
    if (!key) return;
    const bucket = buckets.get(key) ?? new Set<string>();
    bucket.add(serviceId);
    buckets.set(key, bucket);
  };

  for (const candidate of candidates) {
    addKey(normalizeSkill(candidate.id), candidate.id);
    addKey(normalizeSkill(candidate.slug), candidate.id);
    addKey(normalizeSkill(candidate.slug.replace(/-/g, " ")), candidate.id);
    addKey(normalizeSkill(candidate.name), candidate.id);
  }

  const byKey = new Map<string, string>();
  const ambiguous = new Map<string, string[]>();
  for (const [key, ids] of buckets) {
    const list = [...ids];
    if (list.length === 1) byKey.set(key, list[0]);
    else ambiguous.set(key, list);
  }
  return { byKey, ambiguous };
}

export function mapSkill(
  raw: string,
  index: { byKey: Map<string, string>; ambiguous: Map<string, string[]> }
): MappingOutcome {
  const normalized = normalizeSkill(raw);
  if (!normalized) return { status: "unmatched" };
  const ambiguousIds = index.ambiguous.get(normalized);
  if (ambiguousIds) return { status: "ambiguous", candidateIds: ambiguousIds };
  const serviceId = index.byKey.get(normalized);
  if (!serviceId) return { status: "unmatched" };
  return { status: "mapped", serviceId };
}
