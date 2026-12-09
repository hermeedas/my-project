import { NextResponse } from "next/server";
import { isLocalDevelopmentRuntime } from "@/core/dev/devMode";
import { db } from "@/db";
import { syncFeatureFlagRegistry } from "@/core/config/feature-flags-db";
import {
  provinces,
  cities,
  categories,
  services,
  systemSettings,
  featureFlags,
} from "@/db/schema";
import {
  SEED_PROVINCES,
  SEED_CITIES,
  SEED_SYSTEM_SETTINGS,
} from "@/db/seed";
import { buildTaxonomySeedRows } from "@/db/taxonomy-seed";
import { sql } from "drizzle-orm";

// Seeds initial reference data. Call GET /api/seed to populate the DB.
// Security pass: only reachable in a local development checkout — a public
// re-seed must never be possible in production or a deployed runtime.
export async function GET() {
  if (!isLocalDevelopmentRuntime()) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "یافت نشد" },
      { status: 404 }
    );
  }
  try {
    const results: Record<string, number> = {};

    // Check existing provinces
    const existingProvinces = await db.select({ id: provinces.id }).from(provinces).limit(1);
    if (existingProvinces.length === 0) {
      const insertedProvinces = await db
        .insert(provinces)
        .values(
          SEED_PROVINCES.map((p) => ({
            // id = slug: the app's geography identity domain is slug-based.
            id: p.slug,
            name: p.name,
            slug: p.slug,
            sortOrder: p.sortOrder,
          }))
        )
        .returning({ id: provinces.id, slug: provinces.slug });
      results.provinces = insertedProvinces.length;

      // Insert cities
      const cityRows: Array<{ id: string; provinceId: string; name: string; slug: string; sortOrder: number }> = [];
      insertedProvinces.forEach((p, pi) => {
        const cityList = SEED_CITIES[p.slug] || [];
        cityList.forEach((cityName, ci) => {
          cityRows.push({
            id: `${p.slug}-${ci}`,
            provinceId: p.id,
            name: cityName,
            slug: `${p.slug}-${ci}`,
            sortOrder: ci,
          });
        });
      });
      if (cityRows.length > 0) {
        await db.insert(cities).values(cityRows);
        results.cities = cityRows.length;
      }
    }

    // Check existing categories — seed the FULL taxonomy mirror (25 top +
    // 100 subcategory rows with parent_id + 901 services). Same builder as
    // seed-db.ts: one source of truth (taxonomy.ts), zero hand-maintained rows.
    const existingCats = await db.select({ id: categories.id }).from(categories).limit(1);
    if (existingCats.length === 0) {
      const { categoryRows, serviceRows } = buildTaxonomySeedRows();
      await db.insert(categories).values(categoryRows).onConflictDoNothing();
      results.categories = categoryRows.length;
      if (serviceRows.length > 0) {
        await db.insert(services).values(serviceRows).onConflictDoNothing();
        results.services = serviceRows.length;
      }
    }

    // System settings
    const existingSettings = await db.select({ id: systemSettings.id }).from(systemSettings).limit(1);
    if (existingSettings.length === 0) {
      await db.insert(systemSettings).values(
        SEED_SYSTEM_SETTINGS.map((s) => ({
          key: s.key,
          value: s.value as unknown,
          description: s.description,
          category: s.category,
        }))
      );
      results.settings = SEED_SYSTEM_SETTINGS.length;
    }

    // Feature flags — sync the registry so newly added flags appear even in an
    // environment seeded before they existed (the old all-or-nothing insert
    // skipped everything once a single row was present).
    const createdFlags = await syncFeatureFlagRegistry();
    if (createdFlags > 0) results.featureFlags = createdFlags;

    return NextResponse.json({
      success: true,
      message: "داده‌های اولیه با موفقیت وارد شدند",
      data: results,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        error: "SEED_ERROR",
        message: err instanceof Error ? err.message : "خطا در وارد کردن داده‌های اولیه",
      },
      { status: 500 }
    );
  }
}
