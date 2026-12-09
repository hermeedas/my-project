// ─── KARIXO REQUEST/OFFER DB SLICE HELPERS ────────────────────────────────
// Shared query + serialization layer for the PostgreSQL-backed Request/Offer
// vertical slice. Every helper here is identity-safe:
//   - the caller is resolved against the `users` table (never client input)
//   - specialist identity comes from `specialist_profiles` (never client input)
//   - API output is serialized to the exact contract the UI consumes
//     (decimal → number, timestamps → ISO strings, joined names, offerCount)

import { NextRequest, NextResponse } from "next/server";
import { and, count, desc, eq, ilike, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/db";
import {
  users,
  clientProfiles,
  specialistProfiles,
  requests,
  marketplaceRequests,
  offers,
  categories,
  provinces,
  cities,
  services,
  payments,
} from "@/db/schema";
import type { Caller } from "./session";
import { getSessionToken, validateSessionAccount } from "./session-manager";
import { allowsBrowserMutation } from "./request-origin";
import { isContactUnlocked } from "@/core/finance/contactUnlock";
import { getContractByRequest } from "@/services/finance/contract-service";
import { isStaffRole } from "@/core/security/accountStatus";
import { signedProfileCall } from "@/services/profile/signed-profile-db";
import { runWithRlsUserIdentity } from "@/db/rls-identity";

// Second join onto users for the request owner (customer) display name.
const clientUsers = alias(users, "client_users");

// Paid payments alias — the first paid payment anchors the project timeline.
const paidPayments = alias(payments, "paid_payments");
const marketplaceRequestFields = {
  id: marketplaceRequests.id, title: marketplaceRequests.title, description: marketplaceRequests.description,
  categoryId: marketplaceRequests.categoryId, serviceId: marketplaceRequests.serviceId,
  provinceId: marketplaceRequests.provinceId, cityId: marketplaceRequests.cityId,
  budgetMin: marketplaceRequests.budgetMin, budgetMax: marketplaceRequests.budgetMax,
  isUrgent: marketplaceRequests.isUrgent, offerCount: marketplaceRequests.offerCount,
  liveOfferCount: marketplaceRequests.liveOfferCount, status: marketplaceRequests.status,
  createdAt: marketplaceRequests.createdAt, preferredDate: marketplaceRequests.preferredDate,
};

export type SpecialistRuntimeProfile = Omit<
  typeof specialistProfiles.$inferSelect,
  | "nationalCode" | "birthDate" | "address" | "commissionRate" | "trustFactors"
  | "verificationLevelUpdatedAt" | "profileCompletionScore" | "onboardingState" | "accountAgeDays"
  | "lastVerificationAt" | "trustLevel" | "trustScoreUpdatedAt"
>;

const specialistRuntimeProfileFields = {
  id: specialistProfiles.id,
  userId: specialistProfiles.userId,
  provinceId: specialistProfiles.provinceId,
  cityId: specialistProfiles.cityId,
  bio: specialistProfiles.bio,
  experienceYears: specialistProfiles.experienceYears,
  skills: specialistProfiles.skills,
  verificationStatus: specialistProfiles.verificationStatus,
  rating: specialistProfiles.rating,
  totalReviews: specialistProfiles.totalReviews,
  completedJobs: specialistProfiles.completedJobs,
  cancelledJobs: specialistProfiles.cancelledJobs,
  responseTimeMinutes: specialistProfiles.responseTimeMinutes,
  isAvailable: specialistProfiles.isAvailable,
  maxTravelDistance: specialistProfiles.maxTravelDistance,
  minProjectPrice: specialistProfiles.minProjectPrice,
  hourlyRate: specialistProfiles.hourlyRate,
  workHours: specialistProfiles.workHours,
  workHistory: specialistProfiles.workHistory,
  trustScore: specialistProfiles.trustScore,
  verificationLevel: specialistProfiles.verificationLevel,
  createdAt: specialistProfiles.createdAt,
  updatedAt: specialistProfiles.updatedAt,
};

// ─── Caller resolution (DB-authoritative) ───────────────────────────────────

export interface CallerUser {
  caller: Caller;
  user: typeof users.$inferSelect;
}

/** Resolves the session caller against the users table. 401 when absent. */
export async function requireCallerUser(
  req: NextRequest
): Promise<{ ok: true; callerUser: CallerUser } | { ok: false; res: NextResponse }> {
  // CSRF/origin guard for every authenticated mutation. Same-origin or
  // server-to-server calls pass; a cross-site browser mutation is refused
  // before any database work, even if SameSite=Lax is weakened by a
  // misconfigured or oversized cookie. GETs are never affected.
  if (!/^(GET|HEAD|OPTIONS)$/i.test(req.method) && !allowsBrowserMutation(req)) {
    return {
      ok: false,
      res: NextResponse.json(
        { error: "ORIGIN_FORBIDDEN", message: "origin درخواست مجاز نیست" },
        { status: 403 }
      ),
    };
  }

  const token = getSessionToken(req);
  const user = token ? await validateSessionAccount(token) : null;
  if (!user) return { ok: false, res: NextResponse.json(
    { error: "UNAUTHORIZED", message: "لطفا وارد شوید" }, { status: 401 },
  ) };
  return { ok: true, callerUser: { caller: { id: user.id, role: user.role }, user } };
}

/** Run an authenticated route's database work under the verified session identity. */
export async function withCallerUser<T>(
  req: NextRequest,
  work: (auth: { ok: true; callerUser: CallerUser }) => Promise<T>,
): Promise<T | NextResponse> {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;
  return runWithRlsUserIdentity({ kind: "user", subject: auth.callerUser.user.id }, () => work(auth));
}

/**
 * Creates the specialist profile bound to a user account.
 *
 * Registration only writes the `users` row, so an account that signs up as a
 * specialist used to have no `specialist_profiles` row at all — and every
 * specialist feature (offers, portfolio, bank cards, earnings, bookings)
 * answered 403/404 forever. The profile is therefore provisioned with safe
 * defaults; the specialist completes it from the profile page.
 *
 * Idempotent: concurrent calls collapse onto the unique `user_id` constraint.
 */
export async function createSpecialistProfileForUser(
  userId: string
): Promise<SpecialistRuntimeProfile | null> {
  await signedProfileCall(
    (xid, nonce) => `karixo.profile.specialist.create.v1|${xid}|${nonce}|${userId}`,
    (xid, nonce, signature) => sql`SELECT public.karixo_profile_create_specialist(${userId},${xid}::bigint,${nonce}::uuid,${signature})`,
  );
  const [profile] = await db
    .select(specialistRuntimeProfileFields)
    .from(specialistProfiles)
    .where(eq(specialistProfiles.userId, userId))
    .limit(1);
  return profile ?? null;
}

/**
 * Specialist profile bound to a user account (or null).
 *
 * Self-healing: an account whose role is `specialist` but which predates
 * automatic provisioning gets its profile created on first use instead of
 * being locked out of the specialist workspace.
 */
export async function getSpecialistProfileForUser(
  userId: string
): Promise<SpecialistRuntimeProfile | null> {
  const [profile] = await db
    .select(specialistRuntimeProfileFields)
    .from(specialistProfiles)
    .where(eq(specialistProfiles.userId, userId))
    .limit(1);
  if (profile) return profile;

  const [user] = await db
    .select({ role: users.role })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (user?.role !== "specialist") return null;

  return createSpecialistProfileForUser(userId);
}

// ─── Request serialization ──────────────────────────────────────────────────

export interface RequestOutput {
  id: string;
  /** Owner identity — only the owner and staff see it (masked in the marketplace feed). */
  userId: string | null;
  clientId: string | null;
  title: string;
  description: string;
  categoryId: string;
  categoryName: string | null;
  serviceId: string | null;
  serviceName: string | null;
  provinceId: string | null;
  provinceName: string | null;
  cityId: string | null;
  cityName: string | null;
  address: string | null;
  budgetMin?: number;
  budgetMax?: number;
  status: string;
  offerCount: number;
  isUrgent: boolean;
  attachments: string[];
  createdAt: string;
  updatedAt: string;
  preferredDate?: string;
  selectedSpecialistId?: string;
  selectedOfferId?: string;
  selectedOffer?: {
    id: string;
    price: number;
    estimatedDays: number | null;
    specialistName: string;
    specialistPhone?: string | null;
    specialistRating?: number;
  };
}

function toNumber(v: string | null | undefined): number | undefined {
  return v == null ? undefined : Number(v);
}

/** Requests still open for bids on the marketplace. */
export const PUBLIC_MARKETPLACE_STATUSES = ["waiting_for_offers", "offers_received"];

/**
 * Fetches a single request with all display joins and returns it in the
 * exact API shape the UI consumes.
 *
 * `viewer` drives the same privacy pass as the list serializer: while a
 * request is still on the open marketplace, browsing specialists see the
 * city/province but not the client's full street address or account ids.
 */
export async function fetchRequestDetail(
  id: string,
  viewer?: { user: { id: string; role: string } }
): Promise<RequestOutput | null> {
  const rows = await db
    .select({
      request: requests,
      categoryName: categories.name,
      provinceName: provinces.name,
      cityName: cities.name,
      serviceName: services.name,
      selectedSpecialistFirstName: users.firstName,
      selectedSpecialistLastName: users.lastName,
      selectedSpecialistPhone: users.phone,
      selectedSpecialistRating: specialistProfiles.rating,
    })
    .from(requests)
    .leftJoin(categories, eq(requests.categoryId, categories.id))
    .leftJoin(provinces, eq(requests.provinceId, provinces.id))
    .leftJoin(cities, eq(requests.cityId, cities.id))
    .leftJoin(services, eq(requests.serviceId, services.id))
    .leftJoin(specialistProfiles, eq(requests.selectedSpecialistId, specialistProfiles.id))
    .leftJoin(users, eq(specialistProfiles.userId, users.id))
    .where(eq(requests.id, id))
    .limit(1);

  const row = rows[0];
  if (!row && viewer?.user.role === "specialist") {
    const [publicRow] = await db.select({ request: marketplaceRequestFields, categoryName: categories.name,
      provinceName: provinces.name, cityName: cities.name, serviceName: services.name })
      .from(marketplaceRequests).leftJoin(categories,eq(marketplaceRequests.categoryId,categories.id))
      .leftJoin(provinces,eq(marketplaceRequests.provinceId,provinces.id)).leftJoin(cities,eq(marketplaceRequests.cityId,cities.id))
      .leftJoin(services,eq(marketplaceRequests.serviceId,services.id)).where(eq(marketplaceRequests.id,id)).limit(1);
    if (!publicRow) return null;
    const r=publicRow.request;
    return { id:r.id,userId:null,clientId:null,title:r.title,description:r.description,categoryId:r.categoryId,
      categoryName:publicRow.categoryName,serviceId:r.serviceId,serviceName:publicRow.serviceName,
      provinceId:r.provinceId,provinceName:publicRow.provinceName,cityId:r.cityId,cityName:publicRow.cityName,
      address:null,budgetMin:toNumber(r.budgetMin),budgetMax:toNumber(r.budgetMax),status:r.status,
      offerCount:Number(r.liveOfferCount),isUrgent:r.isUrgent,attachments:[],createdAt:r.createdAt.toISOString(),
      updatedAt:r.createdAt.toISOString(),preferredDate:r.preferredDate?.toISOString() };
  }
  if (!row) return null;

  const r = row.request;
  const [offerCountRow] = await db
    .select({ value: count() })
    .from(offers)
    .where(eq(offers.requestId, r.id));

  let selectedOffer: RequestOutput["selectedOffer"];
  if (r.selectedOfferId) {
    const [offer] = await db
      .select({
        offer: offers,
        specialistFirstName: users.firstName,
        specialistLastName: users.lastName,
        specialistPhone: users.phone,
        specialistRating: specialistProfiles.rating,
      })
      .from(offers)
      .leftJoin(specialistProfiles, eq(offers.specialistId, specialistProfiles.id))
      .leftJoin(users, eq(specialistProfiles.userId, users.id))
      .where(eq(offers.id, r.selectedOfferId))
      .limit(1);
    if (offer) {
      const contract = await getContractByRequest(r.id);
      const unlocked = isContactUnlocked({
        requestStatus: r.status,
        contactUnlockRule: contract?.contactUnlockRule,
      });
      selectedOffer = {
        id: offer.offer.id,
        price: Number(offer.offer.price),
        estimatedDays: offer.offer.estimatedDays,
        specialistName: `${offer.specialistFirstName ?? ""} ${offer.specialistLastName ?? ""}`.trim() || "متخصص",
        specialistPhone: unlocked ? offer.specialistPhone : null,
        specialistRating: offer.specialistRating == null ? undefined : Number(offer.specialistRating),
      };
    }
  }

  const isMarketplaceBrowser =
    viewer?.user.role === "specialist" &&
    PUBLIC_MARKETPLACE_STATUSES.includes(r.status);

  const output: RequestOutput = {
    id: r.id,
    userId: isMarketplaceBrowser ? null : r.userId,
    clientId: isMarketplaceBrowser ? null : r.clientId,
    title: r.title,
    description: r.description,
    categoryId: r.categoryId,
    categoryName: row.categoryName,
    serviceId: r.serviceId,
    serviceName: row.serviceName,
    provinceId: r.provinceId,
    provinceName: row.provinceName,
    cityId: r.cityId,
    cityName: row.cityName,
    address: isMarketplaceBrowser ? null : r.address,
    budgetMin: toNumber(r.budgetMin),
    budgetMax: toNumber(r.budgetMax),
    status: r.status,
    offerCount: Number(offerCountRow?.value ?? 0),
    isUrgent: r.isUrgent,
    attachments: r.attachments,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    preferredDate: r.preferredDate?.toISOString(),
    selectedSpecialistId: r.selectedSpecialistId ?? undefined,
    selectedOfferId: r.selectedOfferId ?? undefined,
    selectedOffer,
  };
  return output;
}

export interface RequestListFilters {
  status?: string;
  categoryId?: string;
  search?: string;
  // Specialist marketplace filters (role-based job search).
  provinceId?: string;
  cityId?: string;
  budgetMin?: string;
  budgetMax?: string;
  isUrgent?: string;
  /** Only requests with zero offers (بدون متخصص). */
  noOffersOnly?: string;
  /** urgent | multi_day | long_term — derived from isUrgent + preferredDate. */
  requiredTime?: string;
  /** For specialists: requests matching their skills/province first. */
  recommended?: string;
  /** Only requests created within the last 24 hours (جدید). */
  newOnly?: string;
}

/** Requests the current user is allowed to see (client: own; else marketplace). */
export async function fetchRequestsForCaller(
  callerUser: CallerUser,
  filters: RequestListFilters = {}
): Promise<RequestOutput[]> {
  const conditions = [];
  if (callerUser.user.role === "client") {
    conditions.push(eq(requests.userId, callerUser.user.id));
  } else if (callerUser.user.role === "specialist") {
    // Specialists only ever see marketplace-eligible requests.
    conditions.push(inArray(requests.status, ["waiting_for_offers", "offers_received"]));
  }
  if (filters.status) conditions.push(eq(requests.status, filters.status as never));
  if (filters.categoryId) conditions.push(eq(requests.categoryId, filters.categoryId));
  if (filters.search) {
    conditions.push(
      sql`(${requests.title} ilike ${`%${filters.search}%`} or ${requests.description} ilike ${`%${filters.search}%`})`
    );
  }
  if (filters.provinceId) conditions.push(eq(requests.provinceId, filters.provinceId));
  if (filters.cityId) conditions.push(eq(requests.cityId, filters.cityId));
  if (filters.budgetMin) {
    // Overlap rule: request budget range intersects [budgetMin, budgetMax].
    const min = Number(filters.budgetMin);
    if (Number.isFinite(min)) {
      conditions.push(
        sql`(${requests.budgetMax} is null or ${requests.budgetMax}::numeric >= ${min})`
      );
    }
  }
  if (filters.budgetMax) {
    const max = Number(filters.budgetMax);
    if (Number.isFinite(max)) {
      conditions.push(
        sql`(${requests.budgetMin} is null or ${requests.budgetMin}::numeric <= ${max})`
      );
    }
  }
  if (filters.isUrgent === "1") conditions.push(eq(requests.isUrgent, true));
  if (filters.isUrgent === "0") conditions.push(eq(requests.isUrgent, false));
  if (filters.requiredTime === "urgent") conditions.push(eq(requests.isUrgent, true));
  if (filters.requiredTime === "multi_day") {
    conditions.push(
      sql`(${requests.isUrgent} = false and ${requests.preferredDate} is not null and ${requests.preferredDate} <= ${new Date(Date.now() + 7 * 86400000)})`
    );
  }
  if (filters.requiredTime === "long_term") {
    conditions.push(
      sql`(${requests.isUrgent} = false and (${requests.preferredDate} is null or ${requests.preferredDate} > ${new Date(Date.now() + 7 * 86400000)}))`
    );
  }
  if (filters.noOffersOnly === "1") {
    conditions.push(
      sql`not exists (select 1 from offers where offers.request_id = ${requests.id})`
    );
  }
  if (filters.newOnly === "1") {
    conditions.push(sql`${requests.createdAt} >= ${new Date(Date.now() - 24 * 3600000)}`);
  }
  if (filters.recommended === "1" && callerUser.user.role === "specialist") {
    // "درخواست‌های مناسب من": requests whose category name matches one of
    // the specialist's skills, or located in the specialist's province.
    const profile = await getSpecialistProfileForUser(callerUser.user.id);
    if (profile) {
      const skillTerms = (profile.skills ?? [])
        .filter((s) => s.length >= 2)
        .slice(0, 10);
      const skillLike = skillTerms
        .map((s) => `%${s}%`)
        .map((p) => sql`${categories.name} ilike ${p}`)
        .map((expr) => expr);
      const matchesSkill =
        skillLike.length > 0
          ? sql`(${skillLike.reduce((acc, cur) => sql`${acc} or ${cur}`)})`
          : sql`false`;
      if (profile.provinceId) {
        conditions.push(
          sql`(${matchesSkill} or ${requests.provinceId} = ${profile.provinceId})`
        );
      } else {
        conditions.push(matchesSkill);
      }
    }
  }

  if (callerUser.user.role === "specialist") {
    const publicConditions = [inArray(marketplaceRequests.status, ["waiting_for_offers", "offers_received"] as never[])];
    if (filters.status) publicConditions.push(eq(marketplaceRequests.status, filters.status as never));
    if (filters.categoryId) publicConditions.push(eq(marketplaceRequests.categoryId, filters.categoryId));
    if (filters.search) publicConditions.push(sql`(${marketplaceRequests.title} ilike ${`%${filters.search}%`} or ${marketplaceRequests.description} ilike ${`%${filters.search}%`})`);
    if (filters.provinceId) publicConditions.push(eq(marketplaceRequests.provinceId, filters.provinceId));
    if (filters.cityId) publicConditions.push(eq(marketplaceRequests.cityId, filters.cityId));
    if (filters.budgetMin && Number.isFinite(Number(filters.budgetMin))) publicConditions.push(sql`(${marketplaceRequests.budgetMax} is null or ${marketplaceRequests.budgetMax}::numeric >= ${Number(filters.budgetMin)})`);
    if (filters.budgetMax && Number.isFinite(Number(filters.budgetMax))) publicConditions.push(sql`(${marketplaceRequests.budgetMin} is null or ${marketplaceRequests.budgetMin}::numeric <= ${Number(filters.budgetMax)})`);
    if (filters.isUrgent === "1") publicConditions.push(eq(marketplaceRequests.isUrgent, true));
    if (filters.isUrgent === "0") publicConditions.push(eq(marketplaceRequests.isUrgent, false));
    if (filters.requiredTime === "urgent") publicConditions.push(eq(marketplaceRequests.isUrgent, true));
    if (filters.requiredTime === "multi_day") publicConditions.push(sql`(${marketplaceRequests.isUrgent}=false AND ${marketplaceRequests.preferredDate} IS NOT NULL AND ${marketplaceRequests.preferredDate} <= ${new Date(Date.now()+7*86400000)})`);
    if (filters.requiredTime === "long_term") publicConditions.push(sql`(${marketplaceRequests.isUrgent}=false AND (${marketplaceRequests.preferredDate} IS NULL OR ${marketplaceRequests.preferredDate} > ${new Date(Date.now()+7*86400000)}))`);
    if (filters.newOnly === "1") publicConditions.push(sql`${marketplaceRequests.createdAt} >= ${new Date(Date.now()-24*3600000)}`);
    if (filters.recommended === "1") {
      const profile = await getSpecialistProfileForUser(callerUser.user.id);
      if (profile) {
        const terms = (profile.skills ?? []).filter((skill) => skill.length >= 2).slice(0, 10).map((skill) => sql`${categories.name} ilike ${`%${skill}%`}`);
        const matches = terms.length ? sql`(${terms.reduce((left,right) => sql`${left} or ${right}`)})` : sql`false`;
        publicConditions.push(profile.provinceId ? sql`(${matches} or ${marketplaceRequests.provinceId}=${profile.provinceId})` : matches);
      }
    }
    const rows = await db.select({ request: marketplaceRequestFields, categoryName: categories.name, provinceName: provinces.name, cityName: cities.name, serviceName: services.name })
      .from(marketplaceRequests).leftJoin(categories,eq(marketplaceRequests.categoryId,categories.id))
      .leftJoin(provinces,eq(marketplaceRequests.provinceId,provinces.id)).leftJoin(cities,eq(marketplaceRequests.cityId,cities.id))
      .leftJoin(services,eq(marketplaceRequests.serviceId,services.id)).where(and(...publicConditions)).orderBy(desc(marketplaceRequests.createdAt));
    return rows.map(({request:r,categoryName,provinceName,cityName,serviceName})=>({
      id:r.id,userId:null,clientId:null,title:r.title,description:r.description,categoryId:r.categoryId,categoryName,
      serviceId:r.serviceId,serviceName,provinceId:r.provinceId,provinceName,cityId:r.cityId,cityName,address:null,
      budgetMin:toNumber(r.budgetMin),budgetMax:toNumber(r.budgetMax),status:r.status,offerCount:Number(r.offerCount),
      isUrgent:r.isUrgent,attachments:[],createdAt:r.createdAt.toISOString(),updatedAt:r.createdAt.toISOString(),
      preferredDate:r.preferredDate?.toISOString(),
    }));
  }

  const rows = await db
    .select({
      request: requests,
      categoryName: categories.name,
      provinceName: provinces.name,
      cityName: cities.name,
      serviceName: services.name,
    })
    .from(requests)
    .leftJoin(categories, eq(requests.categoryId, categories.id))
    .leftJoin(provinces, eq(requests.provinceId, provinces.id))
    .leftJoin(cities, eq(requests.cityId, cities.id))
    .leftJoin(services, eq(requests.serviceId, services.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(requests.createdAt));

  // offerCount for the whole batch in one grouped query.
  const counts = await db
    .select({ requestId: offers.requestId, value: count() })
    .from(offers)
    .groupBy(offers.requestId);
  const countByRequest = new Map(counts.map((c) => [c.requestId, Number(c.value)]));

  // Privacy pass: the full street address and the client's account ids are
  // only revealed to the request owner and staff. Specialists browsing the
  // marketplace see the city/province (enough to bid) — contact details are
  // gated by the contract's unlock rules anyway.
  const role = callerUser.user.role;
  const isStaff = ["admin", "super_admin", "support_agent", "financial_manager", "moderator"].includes(role);
  return rows.map((row) => {
    const r = row.request;
    const revealIdentity = r.userId === callerUser.user.id || isStaff;
    return {
      id: r.id,
      userId: revealIdentity ? r.userId : null,
      clientId: revealIdentity ? r.clientId : null,
      title: r.title,
      description: r.description,
      categoryId: r.categoryId,
      categoryName: row.categoryName,
      serviceId: r.serviceId,
      serviceName: row.serviceName,
      provinceId: r.provinceId,
      provinceName: row.provinceName,
      cityId: r.cityId,
      cityName: row.cityName,
      address: revealIdentity ? r.address : null,
      budgetMin: toNumber(r.budgetMin),
      budgetMax: toNumber(r.budgetMax),
      status: r.status,
      offerCount: countByRequest.get(r.id) ?? 0,
      isUrgent: r.isUrgent,
      attachments: r.attachments,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
      preferredDate: r.preferredDate?.toISOString(),
      selectedSpecialistId: r.selectedSpecialistId ?? undefined,
      selectedOfferId: r.selectedOfferId ?? undefined,
    };
  });
}

// ─── Offer serialization ────────────────────────────────────────────────────

export interface OfferOutput {
  id: string;
  requestId: string;
  specialistId: string;
  specialistName: string;
  specialistRating?: number;
  price: number;
  estimatedDays: number | null;
  description: string | null;
  attachments: string[];
  status: string;
  createdAt: string;
  updatedAt: string;
  /** Joined request info (marketplace context for the offers page). */
  requestTitle: string | null;
  requestStatus: string | null;
  categoryName: string | null;
  /** Customer display name — only revealed once the offer is accepted. */
  clientName: string | null;
  /** M14.1 project timeline anchors. */
  requestCreatedAt: string | null;
  paymentPaidAt: string | null;
}

/** Statuses that mean a request is no longer open for new offers. */
const CLOSED_FOR_OFFERS = [
  "specialist_selected",
  "waiting_payment",
  "payment_confirmed",
  "contact_unlocked",
  "service_started",
  "service_completed",
  "customer_confirmed",
  "waiting_settlement",
  "settled",
  "disputed",
  "cancelled",
];

/**
 * Lazily marks a specialist's stale pending offers as `expired` when their
 * request has left the marketplace. Read-time derivation, persisted so the
 * status column stays truthful for every consumer.
 */
async function expireStaleOffersFor(profileId: string): Promise<void> {
  const stale = await db
    .select({ id: offers.id })
    .from(offers)
    .innerJoin(requests, eq(offers.requestId, requests.id))
    .where(
      and(
        eq(offers.specialistId, profileId),
        eq(offers.status, "pending"),
        inArray(requests.status, CLOSED_FOR_OFFERS as never[])
      )
    );
  for (const row of stale) {
    await db
      .update(offers)
      .set({ status: "expired", updatedAt: new Date() })
      .where(eq(offers.id, row.id));
  }
}

/** Fetches offers with specialist display joins, honoring caller scoping. */
export async function fetchOffersForCaller(
  callerUser: CallerUser,
  filters: { requestId?: string; specialistId?: string; status?: string } = {}
): Promise<{ offers: OfferOutput[] } | { error: string; message: string; status: number }> {
  const conditions = [];

  if (callerUser.user.role === "specialist") {
    const profile = await getSpecialistProfileForUser(callerUser.user.id);
    if (!profile) return { offers: [] };
    // A specialist may only ever view their own offers.
    if (filters.specialistId && filters.specialistId !== profile.id) {
      return { error: "FORBIDDEN", message: "دسترسی به پیشنهادهای سایر متخصصین مجاز نیست", status: 403 };
    }
    conditions.push(eq(offers.specialistId, profile.id));
    // Stale pending offers are expired lazily before the list is built.
    await expireStaleOffersFor(profile.id);
  } else if (callerUser.user.role === "client") {
    // Clients may only view offers on their own requests.
    if (!filters.requestId) return { offers: [] };
    const [request] = await db
      .select({ userId: requests.userId })
      .from(requests)
      .where(eq(requests.id, filters.requestId))
      .limit(1);
    if (!request || request.userId !== callerUser.user.id) {
      return { error: "FORBIDDEN", message: "دسترسی به پیشنهادهای این درخواست مجاز نیست", status: 403 };
    }
    conditions.push(eq(offers.requestId, filters.requestId));
  } else {
    if (filters.requestId) conditions.push(eq(offers.requestId, filters.requestId));
    if (filters.specialistId) conditions.push(eq(offers.specialistId, filters.specialistId));
  }
  if (filters.status) conditions.push(eq(offers.status, filters.status as never));

  const rows = await db
    .select({
      offer: offers,
      specialistFirstName: users.firstName,
      specialistLastName: users.lastName,
      specialistRating: specialistProfiles.rating,
      requestTitle: requests.title,
      requestStatus: requests.status,
      requestUserId: requests.userId,
      requestCreatedAt: requests.createdAt,
      paymentPaidAt: paidPayments.paidAt,
      categoryName: categories.name,
      clientFirstName: clientUsers.firstName,
      clientLastName: clientUsers.lastName,
    })
    .from(offers)
    .leftJoin(specialistProfiles, eq(offers.specialistId, specialistProfiles.id))
    .leftJoin(users, eq(specialistProfiles.userId, users.id))
    .leftJoin(requests, eq(offers.requestId, requests.id))
    .leftJoin(categories, eq(requests.categoryId, categories.id))
    .leftJoin(clientProfiles, eq(requests.clientId, clientProfiles.id))
    .leftJoin(clientUsers, eq(clientProfiles.userId, clientUsers.id))
    // First paid payment of the request (timeline anchor).
    .leftJoin(paidPayments, eq(paidPayments.requestId, requests.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(offers.createdAt));

  return {
    offers: rows.map((row) => {
      // The customer's identity is revealed only after acceptance (the
      // same moment chat/contact unlocks).
      const clientName =
        row.offer.status === "accepted"
          ? `${row.clientFirstName ?? ""} ${row.clientLastName ?? ""}`.trim() || null
          : null;
      return {
        id: row.offer.id,
        requestId: row.offer.requestId,
        specialistId: row.offer.specialistId,
        specialistName:
          `${row.specialistFirstName ?? ""} ${row.specialistLastName ?? ""}`.trim() || "متخصص",
        specialistRating: row.specialistRating == null ? undefined : Number(row.specialistRating),
        price: Number(row.offer.price),
        estimatedDays: row.offer.estimatedDays,
        description: row.offer.description,
        attachments: row.offer.attachments ?? [],
        status: row.offer.status,
        createdAt: row.offer.createdAt.toISOString(),
        updatedAt: row.offer.updatedAt.toISOString(),
        requestTitle: row.requestTitle,
        requestStatus: row.requestStatus,
        categoryName: row.categoryName,
        clientName,
        requestCreatedAt: row.requestCreatedAt?.toISOString() ?? null,
        paymentPaidAt: row.paymentPaidAt?.toISOString() ?? null,
      };
    }),
  };
}

// ─── Client profile ensure (for request creation by new users) ──────────────

export async function ensureClientProfile(userId: string): Promise<string> {
  const [existing] = await db
    .select({ id: clientProfiles.id })
    .from(clientProfiles)
    .where(eq(clientProfiles.userId, userId))
    .limit(1);
  if (existing) return existing.id;
  const id = `cli_${userId}`;
  await db.insert(clientProfiles).values({ id, userId }).onConflictDoNothing();
  return id;
}
