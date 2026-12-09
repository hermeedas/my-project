import { NextRequest, NextResponse } from "next/server";
import { and, eq, notInArray } from "drizzle-orm";
import { db } from "@/db";
import { marketplaceRequests, categories, provinces, cities } from "@/db/schema";
import { DEVELOPMENT_ONLY_REQUEST_IDS } from "@/core/dev/testData";

// ─── KARIXO PUBLIC REQUEST DETAIL ─────────────────────────────────────────
// Public marketplace view of a single open request. Returns ONLY public
// fields — the owner identity, contact info, private address and payment
// data are never exposed. Requires no authentication.

export const PUBLIC_REQUEST_STATUSES = ["waiting_for_offers", "offers_received"] as const;

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  const [row] = await db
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
      liveOfferCount: marketplaceRequests.liveOfferCount,
      status: marketplaceRequests.status,
      createdAt: marketplaceRequests.createdAt,
      preferredDate: marketplaceRequests.preferredDate,
    })
    .from(marketplaceRequests)
    .leftJoin(categories, eq(marketplaceRequests.categoryId, categories.id))
    .leftJoin(provinces, eq(marketplaceRequests.provinceId, provinces.id))
    .leftJoin(cities, eq(marketplaceRequests.cityId, cities.id))
    .where(and(
      eq(marketplaceRequests.id, id),
      notInArray(marketplaceRequests.id, [...DEVELOPMENT_ONLY_REQUEST_IDS]),
    ))
    .limit(1);

  if (!row) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "درخواست یافت نشد" },
      { status: 404 }
    );
  }

  // Only marketplace-eligible requests are publicly viewable.
  if (!(PUBLIC_REQUEST_STATUSES as readonly string[]).includes(row.status)) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "این درخواست در بازار فعال نیست" },
      { status: 404 }
    );
  }

  // The security-barrier projection computes the count without exposing offers.
  return NextResponse.json({
    success: true,
    data: {
      id: row.id,
      title: row.title,
      // Public full description — the request is intentionally public once
      // published; only owner identity/contact/address stay hidden.
      description: row.description,
      categoryId: row.categoryId,
      categoryName: row.categoryName,
      provinceName: row.provinceName,
      cityName: row.cityName,
      budgetMin: row.budgetMin == null ? null : Number(row.budgetMin),
      budgetMax: row.budgetMax == null ? null : Number(row.budgetMax),
      isUrgent: row.isUrgent,
      offerCount: Number(row.liveOfferCount),
      status: row.status,
      createdAt: row.createdAt.toISOString(),
      preferredDate: row.preferredDate?.toISOString() ?? null,
    },
  });
}
