import { NextRequest, NextResponse } from "next/server";
import {
  PROVINCES,
  getCitiesByProvince,
  getCountiesByProvince,
  GEOGRAPHY_STATS,
} from "@/db/geography";

/**
 * Geography endpoint — the API face of the single geography source.
 *   /api/locations                    → all provinces
 *   /api/locations?province=tehran    → cities of that province
 *   /api/locations?province=x&counties=1 → counties of that province
 */
export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const provinceSlug = url.searchParams.get("province");
  const wantCounties = url.searchParams.get("counties") === "1";

  if (provinceSlug) {
    if (wantCounties) {
      return NextResponse.json({
        success: true,
        data: getCountiesByProvince(provinceSlug).map((county) => ({
          id: county.slug,
          slug: county.slug,
          name: county.name,
          cityCount: county.cities.length,
        })),
      });
    }

    return NextResponse.json({
      success: true,
      data: getCitiesByProvince(provinceSlug).map((city) => ({
        id: city.slug,
        slug: city.slug,
        name: city.name,
        countyName: city.countyName,
        provinceSlug: city.provinceSlug,
      })),
    });
  }

  return NextResponse.json({
    success: true,
    data: {
      provinces: PROVINCES.map((province) => ({
        id: province.slug,
        slug: province.slug,
        name: province.name,
        nameEn: province.nameEn,
        countyCount: province.counties.length,
      })),
      stats: GEOGRAPHY_STATS,
    },
  });
}
