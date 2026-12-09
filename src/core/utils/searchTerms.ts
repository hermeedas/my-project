// ─── SERVICE SEARCH-TERM DERIVATION (Persian) ───────────────────────────────
// Pure heuristic term expansion shared by search, the agent and the SEO
// opportunity model. Derived from an entity's own name/keywords/synonyms —
// never from a global list, so it works identically for seeded and for
// admin-created services (DB rows carry their keywords in `attributes`).

export interface SearchTermInput {
  slug: string;
  name: string;
  nameEn?: string;
  keywords?: string[];
  synonyms?: string[];
  seoKeywords?: string[];
}

/**
 * Colloquial Persian search terms for one service. Pure — no taxonomy data is
 * read at runtime; the caller supplies the entity (seed row or DB catalog row).
 */
export function getSpecialtySearchTerms(specialty: SearchTermInput): string[] {
  const baseTerms = [specialty.name, ...(specialty.keywords ?? []), ...(specialty.synonyms ?? []), ...(specialty.seoKeywords ?? [])];
  if (specialty.nameEn) baseTerms.push(specialty.nameEn);
  const extra: string[] = [];
  const name = specialty.name;
  const isRepair = name.includes("تعمیر") || specialty.slug.includes("repair") || name.includes("سرویس");
  const isInstall = name.includes("نصب") || specialty.slug.includes("install");
  if (isRepair) {
    const baseName = name.replace(/^تعمیر و /, "").replace(/^تعمیر\s+/, "").replace(/^سرویس\s+/, "").trim();
    if (baseName && baseName !== name) {
      extra.push(`${baseName} خراب`);
      extra.push(`${baseName} خرابی`);
      extra.push(`${baseName} خراب شده`);
      extra.push(`${baseName} خرابه`);
      extra.push(`سرویس ${baseName}`);
    }
    for (const kw of specialty.keywords ?? []) {
      if (kw.length >= 3) {
        extra.push(`${kw} خراب`);
        extra.push(`${kw} خراب شده`);
        extra.push(`تعمیر ${kw}`);
        extra.push(`سرویس ${kw}`);
      }
    }
    if (name.includes("کولر گازی") || (specialty.keywords ?? []).some((k:string)=>k.includes("کولر گازی")||k.includes("اسپلیت"))) {
      extra.push("کولر گازی خراب");
      extra.push("سرویس اسپلیت");
      extra.push("تعمیر اسپلیت");
      extra.push("اسپلیت خراب");
    }
  }
  if (isInstall) {
    const baseName = name.replace(/^نصب و راه اندازی\s+/, "").replace(/^نصب و /, "").replace(/^نصب\s+/, "").trim();
    if (baseName && baseName !== name) {
      extra.push(`نصاب ${baseName}`);
    }
  }
  const all = [...baseTerms, ...extra];
  // Colloquial intent patterns (audit of 50 real-user queries): phrases like
  // «کولرم خراب شده» / «سماور میخوام» should resolve to the service. These
  // are matched against the FULL normalized query, so long patterns stay
  // precise and never explode into noise.
  const nameBase = name.replace(/[ـ ]/g, "").trim();
  if (nameBase.length >= 3) {
    all.push(`${nameBase} میخوام`);
    all.push(`${nameBase} می‌خوام`);
    all.push(`${nameBase} فوری`);
    all.push(`${nameBase} نزدیک من`);
    all.push(`${nameBase} ارزان`);
    all.push(`برای ${nameBase}`);
    all.push(`نیاز به ${nameBase}`);
  }
  return [...new Set(all)];
}
