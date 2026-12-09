"use client";

// ─── useCatalog — client-side live catalog for pickers ──────────────────────
// Fetches /api/catalog/active (DB-authoritative, active-only) ONCE per page
// load and shares the promise across every consumer. The seeded taxonomy is
// never imported on the client — admin-created categories/specialties appear
// here exactly like seeded ones.

import { useEffect, useState } from "react";

export interface CatalogPickerSpecialty {
  slug: string;
  name: string;
  /** Always populated by /api/catalog/active; null only for group-less legacy shapes. */
  keywords: string[];
}
export interface CatalogPickerSubcategory {
  slug: string;
  name: string;
  specialties: CatalogPickerSpecialty[];
}
export interface CatalogPickerCategory {
  slug: string;
  name: string;
  icon: string | null;
  subcategories: CatalogPickerSubcategory[];
}

interface CatalogApiResponse {
  success?: boolean;
  data?: { categories?: unknown };
}

let catalogPromise: Promise<CatalogPickerCategory[]> | null = null;

function loadCatalog(): Promise<CatalogPickerCategory[]> {
  if (!catalogPromise) {
    catalogPromise = fetch("/api/catalog/active")
      .then(async (res) => {
        if (!res.ok) throw new Error(`CATALOG_UNAVAILABLE_${res.status}`);
        const json = (await res.json()) as CatalogApiResponse;
        const categories = Array.isArray(json?.data?.categories)
          ? (json.data.categories as CatalogPickerCategory[])
          : [];
        return categories.map((category) => ({
          slug: category.slug,
          name: category.name,
          icon: category.icon ?? null,
          subcategories: (category.subcategories ?? []).map((sub) => ({
            slug: sub.slug,
            name: sub.name,
            specialties: (sub.specialties ?? []).map((sp) => ({
              slug: sp.slug,
              name: sp.name,
              keywords: Array.isArray(sp.keywords) ? sp.keywords : [],
            })),
          })),
        }));
      })
      .catch((error) => {
        // Allow retry on the next mount instead of caching a failure forever.
        catalogPromise = null;
        throw error;
      });
  }
  return catalogPromise;
}

export function useCatalog(): {
  categories: CatalogPickerCategory[];
  loading: boolean;
  error: boolean;
} {
  const [categories, setCategories] = useState<CatalogPickerCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    loadCatalog()
      .then((tree) => {
        if (!active) return;
        setCategories(tree);
        setLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setError(true);
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return { categories, loading, error };
}
