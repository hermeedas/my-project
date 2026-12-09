import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { fetchCatalogTree } from "@/db/catalog";

// ─── ACTIVE CATALOG (read-only) ─────────────────────────────────────────────
// GET /api/catalog/active — the selectable catalog for pickers.
// Only active service + subcategory + top-level category rows are returned.
// No PII, no internal justifications (`reasonFa` is admin-facing). This is the
// same data the public services directory renders, served from the DB — the
// selection path never reads the seed file at runtime.

export async function GET(req: NextRequest) {
  void req;
  const tree = await fetchCatalogTree(db, { activeOnly: true });
  // Strip admin-facing decision notes; keep the public risk label.
  const categories = tree.categories.map((category) => ({
    ...category,
    subcategories: category.subcategories.map((sub) => ({
      ...sub,
      specialties: sub.specialties.map(({ reasonFa: _reasonFa, ...rest }) => rest),
    })),
  }));
  return NextResponse.json(
    { success: true, data: { categories } },
    { headers: { "Cache-Control": "public, max-age=60" } }
  );
}
