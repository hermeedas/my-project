// ─── CATALOG — server-side read/validation for the DB-authoritative catalog ──
// Owner-approved decision: for the specialist selection path and the admin
// panel, PostgreSQL is the source of truth of the catalog:
//
//   categories (top-level + subcategories via parent_id)  ← active flags honored
//   services   (specialties, FK → the subcategory row)
//   service_risk_overrides  (admin decision point; falls back to the seeded
//                            taxonomy classifier for seeded services)
//
// src/db/taxonomy.ts remains the initial seed ONLY — this module never reads
// it as a runtime reference. Public/SEO surfaces consume THIS module (see
// fetchCatalogTree / fetchCatalogSnapshot).
//
// Consumers: /api/catalog/active (specialist pickers), /api/admin/catalog/*
// (admin panel), /api/specialists/me/specialties (replace-set write path).

import { asc, eq, inArray } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { categories, services, serviceRiskOverrides } from "@/db/schema";
import { getServiceRiskProfile, riskProfileFromOverride, type ServiceRiskLevel, type ServiceRiskProfile } from "@/db/service-risk";
import { serviceSlugFromId, serviceIdForSlug } from "@/db/service-ids";

type Db = NodePgDatabase;

// ─── Types ──────────────────────────────────────────────────────────────────

export interface CatalogSpecialty {
  id: string;
  slug: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  /** Presentation keywords from services.attributes (empty when absent). */
  keywords: string[];
  risk: ServiceRiskLevel | null;
  requiresLicense: boolean;
  riskSource: "override" | "taxonomy" | "none";
  reasonFa: string | null;
}

/**
 * 4th-level visual group (زیرزیردسته) — persisted as a THIRD-level row in
 * `categories` since migration 0099 (self-referential tree; groups are
 * ordinary nodes, not a parallel table).
 */
export interface CatalogGroup {
  id: string;
  slug: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  keywords: string[];
  specialties: CatalogSpecialty[];
}

export interface CatalogSubcategory {
  id: string;
  slug: string;
  name: string;
  icon: string | null;
  sortOrder: number;
  isActive: boolean;
  keywords: string[];
  /** Third-level group nodes (empty for ungrouped subcategories). */
  groups: CatalogGroup[];
  /** Direct specialties + grouped specialties (flat, stable for clients). */
  specialties: CatalogSpecialty[];
}

export interface CatalogCategory {
  id: string;
  slug: string;
  name: string;
  icon: string | null;
  sortOrder: number;
  isActive: boolean;
  keywords: string[];
  subcategories: CatalogSubcategory[];
}

export interface CatalogTree {
  categories: CatalogCategory[];
}

// ─── Risk resolution (single rule for every caller) ─────────────────────────
// precedence:  1) service_risk_overrides row   2) seeded taxonomy classifier
//              3) null — fail closed, never a guessed tier.
// An override always wins (it is the admin's explicit, audited decision), and
// it may lift a seeded LOW service above its classifier tier or pin a
// CRITICAL license requirement; past qualification rows are unaffected.

export interface ResolvedRisk {
  risk: ServiceRiskLevel | null;
  requiresLicense: boolean;
  riskSource: "override" | "taxonomy" | "none";
  reasonFa: string | null;
  /** A full engine-ready profile — null only when unresolvable (fail closed). */
  profile: ServiceRiskProfile | null;
}

export async function resolveRiskProfiles(
  db: Db,
  serviceRows: readonly { id: string; slug: string; name?: string }[]
): Promise<Map<string, ResolvedRisk>> {
  const out = new Map<string, ResolvedRisk>();
  if (serviceRows.length === 0) return out;

  const overrideRows = await db
    .select({
      serviceId: serviceRiskOverrides.serviceId,
      riskLevel: serviceRiskOverrides.riskLevel,
      requiresLicense: serviceRiskOverrides.requiresLicense,
      reasonFa: serviceRiskOverrides.reasonFa,
    })
    .from(serviceRiskOverrides)
    .where(inArray(serviceRiskOverrides.serviceId, [...serviceRows.map((r) => r.id)]));
  const overrides = new Map(overrideRows.map((o) => [o.serviceId, o]));

  for (const row of serviceRows) {
    const slug = serviceSlugFromId(row.id) ?? (row.slug || null) ?? row.id;
    const seeded = slug ? getServiceRiskProfile(slug) : undefined;
    const override = overrides.get(row.id);
    if (override) {
      const risk = override.riskLevel as ServiceRiskLevel;
      out.set(row.id, {
        risk,
        requiresLicense: override.requiresLicense,
        riskSource: "override",
        reasonFa: override.reasonFa,
        profile: riskProfileFromOverride({
          slug,
          name: row.name ?? seeded?.name ?? slug,
          categorySlug: seeded?.categorySlug ?? null,
          subcategorySlug: seeded?.subcategorySlug ?? null,
          risk,
          requiresLicense: override.requiresLicense,
          reasonFa: override.reasonFa,
        }),
      });
      continue;
    }
    if (seeded) {
      out.set(row.id, {
        risk: seeded.risk,
        requiresLicense: seeded.requiresLicense,
        riskSource: "taxonomy",
        reasonFa: seeded.reasonFa,
        profile: seeded,
      });
    } else {
      out.set(row.id, { risk: null, requiresLicense: false, riskSource: "none", reasonFa: null, profile: null });
    }
  }
  return out;
}

/**
 * DB-authoritative: ids of ACTIVE services under a TOP-LEVEL category slug.
 * Replaces the seeded `serviceIdsForCategorySlug()` at runtime — an admin-created
 * service is found by this and missed by the seed. Returns [] for an unknown
 * or deactivated category (callers must handle the empty case).
 */
export async function activeServiceIdsForCategorySlug(
  db: Db,
  categorySlug: string
): Promise<string[]> {
  const tree = await fetchCatalogTree(db, { activeOnly: true });
  const cat = tree.categories.find((c) => c.slug === categorySlug);
  if (!cat) return [];
  return cat.subcategories.flatMap((sub) => sub.specialties.map((s) => s.id));
}

// ─── Catalog tree ───────────────────────────────────────────────────────────

interface RawCategoryRow {
  id: string;
  slug: string;
  name: string;
  icon: string | null;
  parentId: string | null;
  isActive: boolean;
  sortOrder: number;
  attributes: Record<string, unknown> | null;
}

interface RawServiceRow {
  id: string;
  categoryId: string;
  slug: string;
  name: string;
  isActive: boolean;
  sortOrder: number;
  attributes: Record<string, unknown> | null;
}

function presentationKeywords(v: Record<string, unknown> | null | undefined): string[] {
  const k = v?.keywords;
  return Array.isArray(k) ? k.filter((x): x is string => typeof x === "string" && x.length > 0) : [];
}

/**
 * Builds the catalog tree. `activeOnly` (default true) implements the
 * selection-time hiding rule: a service is selectable only when the service,
 * its 4th-level group (if any), its subcategory and its top-level category
 * are all active. Admin views pass `activeOnly: false` to see (and reactivate)
 * everything.
 *
 * Hierarchy (since migration 0099): categories are a self-referential tree
 *   top-level (parent_id NULL)
 *     └─ subcategory (parent_id = top id)
 *          └─ group (parent_id = subcategory id)   ← optional, 4th visual level
 * Services attach to the subcategory (ungrouped) or to a group. The recursion
 * is not special-cased per depth — a node is a "sub" when its parent is a
 * top, a "group" when its parent is a sub; anything else is drift and is
 * surfaced (admin view) or hidden (activeOnly), never guessed.
 */
export async function fetchCatalogTree(
  db: Db,
  opts: { activeOnly?: boolean; includeRisk?: boolean } = {}
): Promise<CatalogTree> {
  const activeOnly = opts.activeOnly ?? true;
  // Risk resolution costs one extra id-bounded query over service_risk_overrides.
  // SEO/search paths never read the risk columns off the tree — they opt out.
  const includeRisk = opts.includeRisk ?? true;

  const categoryRows: RawCategoryRow[] = await db
    .select({
      id: categories.id,
      slug: categories.slug,
      name: categories.name,
      icon: categories.icon,
      parentId: categories.parentId,
      isActive: categories.isActive,
      sortOrder: categories.sortOrder,
      attributes: categories.attributes,
    })
    .from(categories)
    .orderBy(asc(categories.sortOrder), asc(categories.name));

  const serviceRows: RawServiceRow[] = await db
    .select({
      id: services.id,
      categoryId: services.categoryId,
      slug: services.slug,
      name: services.name,
      isActive: services.isActive,
      sortOrder: services.sortOrder,
      attributes: services.attributes,
    })
    .from(services)
    .orderBy(asc(services.sortOrder), asc(services.name));

  const riskMap = includeRisk
    ? await resolveRiskProfiles(db, serviceRows)
    : new Map<string, ResolvedRisk>();

  const toSpecialty = (svc: RawServiceRow): CatalogSpecialty => {
    const resolved = riskMap.get(svc.id) ?? {
      risk: null,
      requiresLicense: false,
      riskSource: "none" as const,
      reasonFa: null,
    };
    return {
      id: svc.id,
      slug: svc.slug,
      name: svc.name,
      sortOrder: svc.sortOrder,
      isActive: svc.isActive,
      keywords: presentationKeywords(svc.attributes),
      risk: resolved.risk,
      requiresLicense: resolved.requiresLicense,
      riskSource: resolved.riskSource,
      reasonFa: resolved.reasonFa,
    };
  };

  const tops = categoryRows.filter((c) => c.parentId === null);
  const subs = categoryRows.filter((c) => c.parentId !== null && tops.some((t) => t.id === c.parentId));
  const subIds = new Set(subs.map((s) => s.id));
  const groups = categoryRows.filter((c) => c.parentId !== null && subIds.has(c.parentId));
  const groupIds = new Set(groups.map((g) => g.id));
  // Anything else (missing/deactivated-parent drift or deeper accidents) is not
  // reachable in the tree; surfaced for admins below.
  const unreachable = categoryRows.filter(
    (c) => c.parentId !== null && !tops.some((t) => t.id === c.parentId) && !subIds.has(c.parentId)
  );

  const servicesByParent = new Map<string, RawServiceRow[]>();
  for (const svc of serviceRows) {
    const list = servicesByParent.get(svc.categoryId) ?? [];
    list.push(svc);
    servicesByParent.set(svc.categoryId, list);
  }

  const groupsBySub = new Map<string, RawCategoryRow[]>();
  for (const g of groups) {
    const list = groupsBySub.get(g.parentId as string) ?? [];
    list.push(g);
    groupsBySub.set(g.parentId as string, list);
  }

  const tree: CatalogCategory[] = [];
  for (const top of tops) {
    if (activeOnly && !top.isActive) continue;
    const children = subs
      .filter((s) => s.parentId === top.id)
      .filter((s) => !activeOnly || s.isActive)
      .map((sub) => {
        const groupNodes: CatalogGroup[] = (groupsBySub.get(sub.id) ?? [])
          .filter((g) => !activeOnly || g.isActive)
          .map((g) => ({
            id: g.id,
            slug: g.slug,
            name: g.name,
            sortOrder: g.sortOrder,
            isActive: g.isActive,
            keywords: presentationKeywords(g.attributes),
            specialties: (servicesByParent.get(g.id) ?? [])
              .filter((svc) => !activeOnly || svc.isActive)
              .map(toSpecialty),
          }));
        const direct = (servicesByParent.get(sub.id) ?? [])
          .filter((svc) => !activeOnly || svc.isActive)
          .map(toSpecialty);
        const grouped = groupNodes.flatMap((g) =>
          g.specialties.map((sp) => ({ ...sp }))
        );
        const specialties = [...direct, ...grouped].sort(
          (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)
        );
        return {
          id: sub.id,
          slug: sub.slug,
          name: sub.name,
          icon: sub.icon,
          sortOrder: sub.sortOrder,
          isActive: sub.isActive,
          keywords: presentationKeywords(sub.attributes),
          groups: groupNodes,
          specialties,
        };
      });
    tree.push({
      id: top.id,
      slug: top.slug,
      name: top.name,
      icon: top.icon,
      sortOrder: top.sortOrder,
      isActive: top.isActive,
      keywords: presentationKeywords(top.attributes),
      subcategories: children,
    });
  }

  // Services whose parent row is missing, unreachable, or ILLEGAL for a
  // specialty (a top-level row — specialties live under subcategories/groups)
  // must not silently vanish — surface them under a synthetic read-only
  // bucket so admins can see and repair them. They are never selectable, and
  // the bucket hangs off the FIRST top-level category exactly once (never
  // duplicated per top).
  if (!activeOnly && tree.length > 0) {
    const unreachableIds = new Set(unreachable.map((u) => u.id));
    const anchored = new Set<string>([...subs.map((s) => s.id), ...groups.map((g) => g.id)]);
    const orphans = serviceRows.filter(
      (svc) => !anchored.has(svc.categoryId) || unreachableIds.has(svc.categoryId)
    );
    if (orphans.length > 0) {
      const top = tree[0];
      top.subcategories.push({
        id: `${top.id}::__orphan__`,
        slug: `${top.slug}__orphan`,
        name: "خدمات بدون مسیر معتبر (نیازمند اصلاح)",
        icon: null,
        sortOrder: 9999,
        isActive: false,
        keywords: [],
        groups: [],
        specialties: orphans.map(toSpecialty),
      });
    }
  }

  return { categories: tree };
}

/**
 * Depth-aware ancestor chain for a single category row id:
 *   root → … → the node itself. Exactly one of the callers' use cases wants
 *   this: booking/capability derivation needs the ROOT slug and whether every
 *   link is active. Never guesses — missing links come back null.
 */
export interface CategoryChainLink {
  id: string;
  slug: string;
  isActive: boolean;
  parentId: string | null;
}

export interface ServiceCategoryChain {
  /** Root (top-level) ancestor — null when the chain is broken. */
  top: CategoryChainLink | null;
  /** Depth-1 ancestor (subcategory) — null when absent. */
  sub: CategoryChainLink | null;
  /** Depth-2 ancestor (4th-level group) — null when the service is ungrouped. */
  group: CategoryChainLink | null;
  /** False when any link is missing or inactive (fail-closed for bookability). */
  fullyActive: boolean;
}

export async function fetchServiceCategoryChain(
  db: Db,
  categoryId: string
): Promise<ServiceCategoryChain> {
  const links: CategoryChainLink[] = [];
  let currentId: string | null = categoryId;
  for (let depth = 0; depth < 4 && currentId; depth += 1) {
    const [row] = await db
      .select({ id: categories.id, slug: categories.slug, parentId: categories.parentId, isActive: categories.isActive })
      .from(categories)
      .where(eq(categories.id, currentId))
      .limit(1);
    if (!row) return { top: null, sub: null, group: null, fullyActive: false };
    links.push(row);
    currentId = row.parentId;
  }
  const byDepth = [...links].reverse(); // root → leaf
  const top = byDepth[0] ?? null;
  const sub = byDepth[1] ?? null;
  const group = byDepth[2] ?? null;
  const fullyActive = links.length > 0 && links.every((l) => l.isActive);
  return { top, sub, group, fullyActive };
}

/**
 * Full presentation snapshot of every service — the DB-authoritative input
 * for SEO/directory surfaces (which used to read taxonomy.ts). Built from the
 * same tree as the selection path so a hidden/inactive subtree disappears
 * from public pages exactly as it disappears from selection. `activeOnly`
 * (default true) applies the same rule.
 */
export interface CatalogFlatSpecialty {
  id: string;
  slug: string;
  name: string;
  isActive: boolean;
  sortOrder: number;
  categorySlug: string;
  categoryName: string;
  categoryIcon: string | null;
  subcategorySlug: string;
  subcategoryName: string;
  /** Present when the specialty lives under a 4th-level group. */
  serviceSlug?: string;
  serviceName?: string;
  nameEn?: string;
  description?: string;
  keywords: string[];
  synonyms: string[];
  relatedSlugs: string[];
}

export async function fetchCatalogSnapshot(
  db: Db,
  opts: { activeOnly?: boolean } = {}
): Promise<CatalogFlatSpecialty[]> {
  const tree = await fetchCatalogTree(db, { activeOnly: opts.activeOnly ?? true, includeRisk: false });
  return catalogSnapshotFromTree(db, tree);
}

/** Snapshot composition over a preloaded tree (single-walk callers). */
export async function catalogSnapshotFromTree(
  db: Db,
  tree: CatalogTree
): Promise<CatalogFlatSpecialty[]> {

  // the rows we are about to emit (two small id-bounded queries).
  const serviceIds: string[] = [];
  const categoryIds: string[] = [];
  for (const top of tree.categories) {
    categoryIds.push(top.id);
    for (const sub of top.subcategories) {
      categoryIds.push(sub.id);
      for (const g of sub.groups) {
        categoryIds.push(g.id);
        for (const sp of g.specialties) serviceIds.push(sp.id);
      }
      for (const sp of sub.specialties) if (!serviceIds.includes(sp.id)) serviceIds.push(sp.id);
    }
  }
  const [svcAttrs, catAttrs] = await Promise.all([
    serviceIds.length
      ? db
          .select({ id: services.id, attributes: services.attributes })
          .from(services)
          .where(inArray(services.id, serviceIds))
      : Promise.resolve([] as { id: string; attributes: Record<string, unknown> | null }[]),
    categoryIds.length
      ? db
          .select({ id: categories.id, attributes: categories.attributes })
          .from(categories)
          .where(inArray(categories.id, categoryIds))
      : Promise.resolve([] as { id: string; attributes: Record<string, unknown> | null }[]),
  ]);
  const svcAttr = new Map(svcAttrs.map((r) => [r.id, r.attributes ?? {}]));
  void catAttrs; // category keywords/icons are already materialized on the tree

  const strList = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length > 0) : [];

  const out: CatalogFlatSpecialty[] = [];
  for (const top of tree.categories) {
    for (const sub of top.subcategories) {
      const emit = (sp: CatalogSpecialty, group?: { slug: string; name: string }) => {
        const a = svcAttr.get(sp.id) ?? {};
        const item: CatalogFlatSpecialty = {
          id: sp.id,
          slug: sp.slug,
          name: sp.name,
          isActive: sp.isActive,
          sortOrder: sp.sortOrder,
          categorySlug: top.slug,
          categoryName: top.name,
          categoryIcon: top.icon,
          subcategorySlug: sub.slug,
          subcategoryName: sub.name,
          keywords: strList(a.keywords),
          synonyms: strList(a.synonyms),
          relatedSlugs: strList(a.relatedSlugs),
        };
        if (group) {
          item.serviceSlug = group.slug;
          item.serviceName = group.name;
        }
        if (typeof a.nameEn === "string" && a.nameEn) item.nameEn = a.nameEn;
        if (typeof a.description === "string" && a.description) item.description = a.description;
        out.push(item);
      };
      for (const g of sub.groups) {
        for (const sp of g.specialties) emit(sp, { slug: g.slug, name: g.name });
      }
      // ungrouped direct specialties (not part of any group)
      for (const sp of sub.specialties) {
        if (sub.groups.some((g) => g.specialties.some((x) => x.id === sp.id))) continue;
        emit(sp);
      }
    }
  }
  return out;
}

// ─── Selection-time validation ──────────────────────────────────────────────

export interface SelectableCheck {
  selectable: { id: string; name: string; slug: string }[];
  rejected: { id: string; reason: string }[];
}

/**
 * Validates client-supplied service ids for the specialist selection write
 * path. A service is selectable only when service + subcategory + top-level
 * category are all active. Unknown ids are rejected explicitly — never
 * silently dropped. Fails closed.
 */
export async function checkSelectableServices(
  db: Db,
  ids: readonly string[]
): Promise<SelectableCheck> {
  const unique = [...new Set(ids.map((id) => String(id).trim()).filter(Boolean))];
  if (unique.length === 0) return { selectable: [], rejected: [] };

  const rows = await db
    .select({
      id: services.id,
      slug: services.slug,
      name: services.name,
      isActive: services.isActive,
      parentId: services.categoryId,
    })
    .from(services)
    .where(inArray(services.id, unique));

  const byId = new Map(rows.map((r) => [r.id, r]));
  const selectable: SelectableCheck["selectable"] = [];
  const rejected: SelectableCheck["rejected"] = [];

  for (const id of unique) {
    const row = byId.get(id);
    if (!row) {
      rejected.push({ id, reason: "SERVICE_NOT_FOUND" });
      continue;
    }
    if (!row.isActive) {
      rejected.push({ id, reason: "SERVICE_INACTIVE" });
      continue;
    }
    // Depth-aware activation: the service's full ancestor chain (group →
    // subcategory → top-level) must exist and be active — a deactivated
    // group hides its specialties exactly like a deactivated subcategory.
    const chain = await fetchServiceCategoryChain(db, row.parentId);
    if (!chain.top) {
      rejected.push({ id, reason: "SUBCATEGORY_MISSING" });
      continue;
    }
    if (chain.group && !chain.group.isActive) {
      rejected.push({ id, reason: "GROUP_INACTIVE" });
      continue;
    }
    if (chain.sub && !chain.sub.isActive) {
      rejected.push({ id, reason: "SUBCATEGORY_INACTIVE" });
      continue;
    }
    if (!chain.top.isActive) {
      rejected.push({ id, reason: "CATEGORY_INACTIVE" });
      continue;
    }
    selectable.push({ id: row.id, name: row.name, slug: row.slug });
  }

  return { selectable, rejected };
}

// ─── Slug / id conventions ──────────────────────────────────────────────────

export const SERVICE_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,120}$/;
export const CATEGORY_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,80}$/;

export { serviceIdForSlug };

/**
 * Search/SEO subcategory index — name + keywords + member specialty slugs for
 * every ACTIVE subcategory (depth-agnostic; grouped memberships included).
 * Built from the same tree as the selection path.
 */
export interface CatalogSubcategoryIndexEntry {
  slug: string;
  name: string;
  keywords: string[];
  specialtySlugs: string[];
}

export async function fetchCatalogSubcategoryIndex(
  db: Db,
  opts: { activeOnly?: boolean } = {}
): Promise<CatalogSubcategoryIndexEntry[]> {
  const tree = await fetchCatalogTree(db, { activeOnly: opts.activeOnly ?? true });
  return tree.categories.flatMap((top) =>
    top.subcategories.map((sub) => ({
      slug: sub.slug,
      name: sub.name,
      keywords: sub.keywords,
      specialtySlugs: sub.specialties.map((s) => s.slug),
    }))
  );
}

/**
 * Everything the global search endpoint needs in ONE tree walk: top-level
 * categories (with icons + specialty counts), subcategories (with keywords,
 * group names/keywords folded in, and specialty counts), and the flat
 * specialty list (with keywords from attributes). Extracted so the search
 * route never re-walks the tree or fans out per level.
 */
export interface CatalogSearchTop {
  slug: string;
  name: string;
  icon: string | null;
  keywords: string[];
  specialtyCount: number;
}

export interface CatalogSearchSub {
  slug: string;
  name: string;
  categorySlug: string;
  categoryName: string;
  categoryIcon: string | null;
  /** Own keywords + 4th-level group names/keywords — the full match surface. */
  terms: string[];
  specialtyCount: number;
}

export interface CatalogSearchIndex {
  tops: CatalogSearchTop[];
  subs: CatalogSearchSub[];
  specialties: CatalogFlatSpecialty[];
}

// The public search path calls this per query; the catalog changes on admin
// writes only, so a short process-level TTL is the right trade (matches the
// `public, max-age=60` contract of /api/catalog/active). Rejections are never
// cached — a transient DB hiccup must not poison the process.
let searchIndexCache: { expires: number; value: Promise<CatalogSearchIndex> } | null = null;
const SEARCH_INDEX_TTL_MS = 60_000;

export async function fetchCatalogSearchIndex(
  db: Db,
  opts: { activeOnly?: boolean } = {}
): Promise<CatalogSearchIndex> {
  const activeOnly = opts.activeOnly ?? true;
  if (!activeOnly) return buildCatalogSearchIndex(db, false);
  const cached = searchIndexCache;
  if (cached && cached.expires > Date.now()) return cached.value;
  const value = buildCatalogSearchIndex(db, true);
  searchIndexCache = { expires: Date.now() + SEARCH_INDEX_TTL_MS, value };
  value.catch(() => {
    if (searchIndexCache?.value === value) searchIndexCache = null;
  });
  return value;
}

async function buildCatalogSearchIndex(
  db: Db,
  activeOnly: boolean
): Promise<CatalogSearchIndex> {
  const tree = await fetchCatalogTree(db, { activeOnly, includeRisk: false });
  const specialties = await catalogSnapshotFromTree(db, tree);

  const tops: CatalogSearchTop[] = tree.categories.map((top) => ({
    slug: top.slug,
    name: top.name,
    icon: top.icon,
    keywords: top.keywords,
    specialtyCount: top.subcategories.reduce((sum, sub) => sum + sub.specialties.length, 0),
  }));

  const subs: CatalogSearchSub[] = tree.categories.flatMap((top) =>
    top.subcategories.map((sub) => ({
      slug: sub.slug,
      name: sub.name,
      categorySlug: top.slug,
      categoryName: top.name,
      categoryIcon: top.icon,
      terms: [
        sub.name,
        ...sub.keywords,
        ...sub.groups.flatMap((group) => [group.name, ...group.keywords]),
      ],
      specialtyCount: sub.specialties.length,
    }))
  );

  return { tops, subs, specialties };
}
