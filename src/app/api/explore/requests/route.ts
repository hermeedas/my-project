import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, gte, lte, sql, inArray, notInArray } from "drizzle-orm";
import { db } from "@/db";
import { marketplaceRequests, offers, categories, cities, provinces } from "@/db/schema";
import { parseLimit, parsePage } from "../../_lib/pagination";
import { DEVELOPMENT_ONLY_REQUEST_IDS } from "@/core/dev/testData";

// ─── KARIXO EXPLORE REQUESTS (PUBLIC MARKETPLACE) ─────────────────────────
// Public discovery of open marketplace requests. ONLY marketplace-eligible requests are
// exposed (waiting_for_offers / offers_received). Private data (address,
// contact info, owner identity, full description) is never returned.

export const PUBLIC_REQUEST_STATUSES = ["waiting_for_offers", "offers_received"] as const;


export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const page = parsePage(url.searchParams.get("page"));
  const limit = parseLimit(url.searchParams.get("limit"), 12);
  const search = url.searchParams.get("q")?.trim() || "";
  const category = url.searchParams.get("category") || "";
  const province = url.searchParams.get("province") || "";
  const city = url.searchParams.get("city") || "";
  const minBudget = Number(url.searchParams.get("minBudget") || 0);
  const maxBudget = Number(url.searchParams.get("maxBudget") || 0);
  const urgent = url.searchParams.get("urgent");
  const status = url.searchParams.get("status") || "";
  const sort = url.searchParams.get("sort") || "newest";

  const conditions = [
    inArray(marketplaceRequests.status, [...PUBLIC_REQUEST_STATUSES]),
    notInArray(marketplaceRequests.id, [...DEVELOPMENT_ONLY_REQUEST_IDS]),
  ];
  if (category) conditions.push(eq(marketplaceRequests.categoryId, category));
  if (province) conditions.push(eq(marketplaceRequests.provinceId, province));
  if (city) conditions.push(eq(marketplaceRequests.cityId, city));
  if (minBudget > 0) conditions.push(gte(marketplaceRequests.budgetMax ?? sql`0`, String(minBudget)));
  if (maxBudget > 0) conditions.push(lte(marketplaceRequests.budgetMin ?? sql`0`, String(maxBudget)));
  if (urgent === "true") conditions.push(eq(marketplaceRequests.isUrgent, true));
  if (PUBLIC_REQUEST_STATUSES.includes(status as never)) {
    conditions.push(eq(marketplaceRequests.status, status as never));
  }
  if (search) {
    conditions.push(
      sql`(${marketplaceRequests.title} ilike ${`%${search}%`} or ${marketplaceRequests.description} ilike ${`%${search}%`})`
    );
  }

  const orderBy =
    sort === "budget"
      ? desc(marketplaceRequests.budgetMax)
      : sort === "offers"
      ? desc(marketplaceRequests.offerCount)
      : desc(marketplaceRequests.createdAt);

  const totalRows = await db
    .select({ value: sql<number>`count(*)` })
    .from(marketplaceRequests)
    .where(and(...conditions));

  const rows = await db
    .select({
      id: marketplaceRequests.id,
      title: marketplaceRequests.title,
      description: marketplaceRequests.description,
      categoryId: marketplaceRequests.categoryId,
      categoryName: categories.name,
      provinceName: provinces.name,
      cityName: cities.name,
      budgetMin: marketplaceRequests.budgetMin,
      budgetMax: marketplaceRequests.budgetMax,
      isUrgent: marketplaceRequests.isUrgent,
      offerCount: marketplaceRequests.offerCount,
      status: marketplaceRequests.status,
      createdAt: marketplaceRequests.createdAt,
    })
    .from(marketplaceRequests)
    .leftJoin(categories, eq(marketplaceRequests.categoryId, categories.id))
    .leftJoin(provinces, eq(marketplaceRequests.provinceId, provinces.id))
    .leftJoin(cities, eq(marketplaceRequests.cityId, cities.id))
    .where(and(...conditions))
    .orderBy(orderBy)
    .limit(limit)
    .offset((page - 1) * limit);

  const items = rows.map((r) => ({
    id: r.id,
    title: r.title,
    // Short, public excerpt — never the full private description.
    excerpt: (r.description ?? "").slice(0, 140),
    categoryId: r.categoryId,
    categoryName: r.categoryName,
    provinceName: r.provinceName,
    cityName: r.cityName,
    budgetMin: r.budgetMin == null ? null : Number(r.budgetMin),
    budgetMax: r.budgetMax == null ? null : Number(r.budgetMax),
    isUrgent: r.isUrgent,
    offerCount: Number(r.offerCount),
    status: r.status,
    createdAt: r.createdAt.toISOString(),
  }));

  return NextResponse.json({
    success: true,
    data: {
      items,
      total: Number(totalRows[0]?.value ?? 0),
      page,
      pageSize: limit,
      hasMore: page * limit < Number(totalRows[0]?.value ?? 0),
    },
  });
}
