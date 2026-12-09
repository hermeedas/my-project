import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, gte, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import {
  specialistProfiles,
  users,
  marketplaceSpecialistAccounts,
} from "@/db/schema";
import { PUBLIC_SPECIALIST_CONDITIONS } from "@/services/search/specialistSearch";
import { parseBoundedInt, parsePage } from "../../_lib/pagination";
import { computeTrustScore } from "@/core/trust/marketplaceTrust";

// ─── KARIXO EXPLORE SPECIALISTS (PUBLIC) ───────────────────────────────────
// Public specialist discovery: verified + available specialists only.
// Exposes public profile data (name, bio, rating, completed jobs, skills) —
// no contact info, no private account data.

const PAGE_SIZE = 8;

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const page = parsePage(url.searchParams.get("page"));
  const search = url.searchParams.get("q")?.trim() || "";
  const sort = url.searchParams.get("sort") || "rating";
  // Guarded: Number("abc") is NaN, and NaN silently disables the filter
  // rather than being reported, so parse it explicitly.
  const minRating = parseBoundedInt(url.searchParams.get("minRating"), { fallback: 0, min: 0, max: 5 });
  const province = url.searchParams.get("province") || "";
  const city = url.searchParams.get("city") || "";

  const conditions: SQL[] = [...PUBLIC_SPECIALIST_CONDITIONS];
  if (minRating > 0) conditions.push(gte(specialistProfiles.rating, String(minRating)));
  if (province) conditions.push(eq(specialistProfiles.provinceId, province));
  if (city) conditions.push(eq(specialistProfiles.cityId, city));
  if (search) {
    conditions.push(
      sql`(${marketplaceSpecialistAccounts.firstName} ilike ${`%${search}%`} or ${marketplaceSpecialistAccounts.lastName} ilike ${`%${search}%`} or ${specialistProfiles.bio} ilike ${`%${search}%`})`
    );
  }

  const orderBy =
    sort === "jobs"
      ? desc(specialistProfiles.completedJobs)
      : sort === "reviews"
      ? desc(specialistProfiles.totalReviews)
      : desc(specialistProfiles.rating);

  const totalRows = await db
    .select({ value: sql<number>`count(*)` })
    .from(specialistProfiles)
    .innerJoin(marketplaceSpecialistAccounts, eq(specialistProfiles.userId, marketplaceSpecialistAccounts.userId))
    .where(and(...conditions));

  const rows = await db
    .select({
      id: specialistProfiles.id,
      firstName: marketplaceSpecialistAccounts.firstName,
      lastName: marketplaceSpecialistAccounts.lastName,
      bio: specialistProfiles.bio,
      rating: specialistProfiles.rating,
      totalReviews: specialistProfiles.totalReviews,
      completedJobs: specialistProfiles.completedJobs,
      experienceYears: specialistProfiles.experienceYears,
      responseTimeMinutes: specialistProfiles.responseTimeMinutes,
      skills: specialistProfiles.skills,
    })
    .from(specialistProfiles)
    .innerJoin(marketplaceSpecialistAccounts, eq(specialistProfiles.userId, marketplaceSpecialistAccounts.userId))
    .where(and(...conditions))
    .orderBy(orderBy)
    .limit(PAGE_SIZE)
    .offset((page - 1) * PAGE_SIZE);

  const items = rows.map((r) => ({
    id: r.id,
    name: `${r.firstName ?? ""} ${r.lastName ?? ""}`.trim() || "متخصص",
    bio: r.bio,
    rating: r.rating == null || r.totalReviews <= 0 ? null : Number(r.rating),
    totalReviews: r.totalReviews,
    completedJobs: r.completedJobs,
    experienceYears: r.experienceYears,
    responseTimeMinutes: r.responseTimeMinutes,
    skills: r.skills,
    // Trust score: derived from rating + completed jobs + review volume.
    trustScore: computeTrustScore(r.rating, r.completedJobs, r.totalReviews),
  }));

  return NextResponse.json({
    success: true,
    data: {
      items,
      total: Number(totalRows[0]?.value ?? 0),
      page,
      pageSize: PAGE_SIZE,
      hasMore: page * PAGE_SIZE < Number(totalRows[0]?.value ?? 0),
    },
  });
}
