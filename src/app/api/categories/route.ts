import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { fetchCatalogTree } from "@/db/catalog";

/**
 * Public catalog endpoint — the API face of the SELECTABLE catalog.
 *
 * Source of truth: THE DATABASE (`services`/`categories`, active rows only),
 * the same rows the marketplace and the booking path read. Admin-created
 * specialties appear here with no redeploy; an admin deactivation disappears.
 *
 *   /api/categories                  → full tree (categories → subs → specialties)
 *   /api/categories?category=slug    → one category's subtree (404 when deactivated)
 *   /api/categories?flat=specialties → flat specialty list (for pickers)
 *
 * 4th-level grouping metadata (`services` arrays) comes from the DATABASE —
 * groups are third-level `categories` rows (migration 0099). Every specialty
 * listed is filtered against the ACTIVE DB rows, so the endpoint can never
 * advertise a service that cannot be booked. Admin-created specialties (no
 * group) surface in the flattened `specialties` list of their subcategory.
 */

const CACHE_HEADERS = { "Cache-Control": "public, max-age=60" } as const;

function specialtyOut(s: { id: string; slug: string; name: string }) {
  // DB ids are authoritative; seed-derived `svc_*` ids are recomputed only as a
  // parity fallback for legacy rows minted before the id convention landed.
  return { id: s.id, slug: s.slug, name: s.name };
}

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const categorySlug = url.searchParams.get("category");
  const flat = url.searchParams.get("flat");

  const tree = await fetchCatalogTree(db, { activeOnly: true });
  const allSpecialties = tree.categories.flatMap((category) =>
    category.subcategories.flatMap((sub) =>
      sub.specialties.map((s) => ({
        ...s,
        categorySlug: category.slug,
        categoryName: category.name,
        categoryIcon: category.icon,
        subcategorySlug: sub.slug,
        subcategoryName: sub.name,
      }))
    )
  );
  if (flat === "specialties") {
    return NextResponse.json(
      {
        success: true,
        data: allSpecialties.map((specialty) => ({
          // `slug` is the service slug; `id` is the DB `services.id` the
          // API/booking contract uses. Clients must never confuse the two:
          // sending `svc_<slug-with-hyphens>` to a service endpoint 404s.
          id: specialty.id,
          slug: specialty.slug,
          name: specialty.name,
          categorySlug: specialty.categorySlug,
          categoryName: specialty.categoryName,
          categoryIcon: specialty.categoryIcon,
          subcategorySlug: specialty.subcategorySlug,
          subcategoryName: specialty.subcategoryName,
        })),
        total: allSpecialties.length,
      },
      { headers: CACHE_HEADERS }
    );
  }

  // Visible 4th-level groups for one subcategory — straight from the DB
  // tree (active-aware). Groups with no active DB service are hidden entirely.
  function visibleGroups(sub: (typeof tree.categories)[number]["subcategories"][number]) {
    return sub.groups
      .map((group) => ({
        slug: group.slug,
        name: group.name,
        specialties: group.specialties.map(specialtyOut),
      }))
      .filter((group) => group.specialties.length > 0);
  }

  const mapCategory = (category: (typeof tree.categories)[number]) => ({
    id: category.slug,
    slug: category.slug,
    name: category.name,
    icon: category.icon,
    subcategories: category.subcategories.map((sub) => ({
      slug: sub.slug,
      name: sub.name,
      // 4th-level groups when the subcategory is organized into them
      // (DB rows; empty when no group has an active service).
      services: visibleGroups(sub),
      // Flattened specialty list (DB-authoritative) — stable for clients.
      specialties: sub.specialties.map(specialtyOut),
    })),
    specialtyCount: category.subcategories.reduce(
      (sum, sub) => sum + sub.specialties.length,
      0
    ),
  });

  if (categorySlug) {
    const category = tree.categories.find((c) => c.slug === categorySlug);
    if (!category) {
      return NextResponse.json(
        { error: "NOT_FOUND", message: "دسته‌بندی یافت نشد" },
        { status: 404 }
      );
    }
    return NextResponse.json(
      { success: true, data: mapCategory(category) },
      { headers: CACHE_HEADERS }
    );
  }

  return NextResponse.json(
    {
      success: true,
      data: tree.categories.map(mapCategory),
      stats: {
        categories: tree.categories.length,
        subcategories: tree.categories.reduce(
          (sum, c) => sum + c.subcategories.length,
          0
        ),
        serviceGroups: tree.categories.reduce(
          (sum, c) =>
            sum +
            c.subcategories.reduce(
              (s, sub) => s + visibleGroups(sub).length,
              0
            ),
          0
        ),
        specialties: allSpecialties.length,
        // Signals to consumers that counts come from the live catalog, not the
        // seed — the whole point of this endpoint being DB-backed.
        source: "database",
      },
    },
    { headers: CACHE_HEADERS }
  );
}
