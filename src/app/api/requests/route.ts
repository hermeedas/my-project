import { NextRequest, NextResponse } from "next/server";
import { isOwnedRequestAttachment, storedFileIdFromAccessPath } from "../_lib/files";
import { eq } from "drizzle-orm";
import { randomBytes } from "crypto";
import { db } from "@/db";
import { requests, categories, services } from "@/db/schema";
import { analyticsService } from "@/core/services/analyticsService";
import { serviceIdFromSlug } from "@/db/service-ids";
import {
  ensureClientProfile,
  fetchRequestsForCaller,
  withCallerUser,
} from "../_lib/slice";

export async function GET(req: NextRequest) {
  return withCallerUser(req, async (auth) => {

  const url = new URL(req.url);
  const result = await fetchRequestsForCaller(auth.callerUser, {
    status: url.searchParams.get("status") ?? undefined,
    categoryId: url.searchParams.get("categoryId") ?? undefined,
    search: url.searchParams.get("search") ?? undefined,
    provinceId: url.searchParams.get("provinceId") ?? undefined,
    cityId: url.searchParams.get("cityId") ?? undefined,
    budgetMin: url.searchParams.get("budgetMin") ?? undefined,
    budgetMax: url.searchParams.get("budgetMax") ?? undefined,
    isUrgent: url.searchParams.get("isUrgent") ?? undefined,
    noOffersOnly: url.searchParams.get("noOffersOnly") ?? undefined,
    requiredTime: url.searchParams.get("requiredTime") ?? undefined,
    recommended: url.searchParams.get("recommended") ?? undefined,
    newOnly: url.searchParams.get("newOnly") ?? undefined,
  });

  return NextResponse.json({
    success: true,
    data: { requests: result, total: result.length },
  });
  });
}

export async function POST(req: NextRequest) {
  return withCallerUser(req, async (auth) => {

  // Role guard (M14 hardening): only customers (and platform admins) may
  // create service requests. Specialists and internal staff are blocked at
  // the API boundary — frontend hiding is never sufficient.
  if (!["client", "admin", "super_admin"].includes(auth.callerUser.user.role)) {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "فقط مشتریان می‌توانند درخواست خدمات ثبت کنند" },
      { status: 403 }
    );
  }

  try {
    const body = await req.json();

    if (!body.title || !String(body.title).trim()) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "عنوان درخواست الزامی است" },
        { status: 400 }
      );
    }
    if (!body.description || !String(body.description).trim()) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "توضیحات درخواست الزامی است" },
        { status: 400 }
      );
    }
    if (!body.categoryId) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "دسته‌بندی درخواست الزامی است" },
        { status: 400 }
      );
    }

    // Category must exist and be ACTIVE (slug id) — FK violation otherwise.
    // DB-authoritative: no seed-based fast path; admin-created categories
    // behave identically to seeded ones.
    const categorySlug = String(body.categoryId).trim();
    const [category] = await db
      .select({ id: categories.id, isActive: categories.isActive })
      .from(categories)
      .where(eq(categories.id, categorySlug))
      .limit(1);
    if (!category || !category.isActive) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "دسته‌بندی انتخاب‌شده معتبر نیست" },
        { status: 400 }
      );
    }

    // Service (specialty) validation — DB-authoritative (admin-created
    // specialties must work without a code deploy). Accepts the slug
    // ("ac-repair"), the canonical DB id ("svc_ac_repair") or the
    // create-request form's `specialtyId` alias. The row must exist and be
    // active; EVERY ancestor in its chain (4th-level group → subcategory →
    // top-level category) must exist and be active — the same rule as the
    // selection path. The service must belong to the chosen category (and
    // subcategory when provided).
    const rawService = String(body.serviceId ?? body.specialtyId ?? "").trim();
    let serviceId: string | undefined;
    if (rawService) {
      // Fast path: canonical svc_ id derived from a seeded slug; else the raw
      // value. The DB is queried either way, so DB-native services resolve too.
      const candidateId = serviceIdFromSlug(rawService);
      let [serviceRow] = await db
        .select({
          id: services.id,
          slug: services.slug,
          isActive: services.isActive,
          subcategoryId: services.categoryId,
        })
        .from(services)
        .where(eq(services.id, candidateId))
        .limit(1);
      // If the caller passed a canonical svc_ id itself, the slug-derived
      // candidate (svc_svc_…) never matches — resolve the raw id directly.
      if (!serviceRow && rawService.startsWith("svc_")) {
        [serviceRow] = await db
          .select({
            id: services.id,
            slug: services.slug,
            isActive: services.isActive,
            subcategoryId: services.categoryId,
          })
          .from(services)
          .where(eq(services.id, rawService))
          .limit(1);
      }
      const byCandidate = serviceRow ?? (
        rawService.startsWith("svc_")
          ? undefined
          : (await db
              .select({
                id: services.id,
                slug: services.slug,
                isActive: services.isActive,
                subcategoryId: services.categoryId,
              })
              .from(services)
              .where(eq(services.slug, rawService))
              .limit(1))[0]
      );
      if (!byCandidate) {
        return NextResponse.json(
          { error: "VALIDATION_ERROR", message: "خدمت انتخاب‌شده معتبر نیست" },
          { status: 400 }
        );
      }
      if (!byCandidate.isActive) {
        return NextResponse.json(
          { error: "VALIDATION_ERROR", message: "خدمت در کاتالوگ فعال نیست" },
          { status: 400 }
        );
      }
      // Walk the tree to the ROOT: service → parent category → … → top-level
      // category. Every ancestor must exist and be active — admin-created
      // catalogs get the same integrity rule as seeded ones, and 4th-level
      // groups fit naturally. Every ancestor id is recorded: the caller's
      // subcategoryId is accepted when it is ANY ancestor of the service
      // (depth-agnostic subtree membership, the same rule the selection path
      // uses), not only when the service's immediate parent matches — a
      // grouped service's immediate parent is its group, not its subcategory.
      let cursor: string | null = byCandidate.subcategoryId;
      let chainOk = true;
      let depthGuard = 0;
      let rootId: string | undefined;
      const ancestorIds: string[] = [];
      while (cursor && depthGuard++ < 8) {
        const [row] = await db
          .select({ id: categories.id, parentId: categories.parentId, isActive: categories.isActive })
          .from(categories)
          .where(eq(categories.id, cursor))
          .limit(1);
        if (!row || !row.isActive) {
          chainOk = false;
          break;
        }
        ancestorIds.push(row.id);
        if (!row.parentId) rootId = row.id;
        cursor = row.parentId;
      }
      if (!chainOk || !rootId) {
        return NextResponse.json(
          { error: "VALIDATION_ERROR", message: "مسیر دسته‌بندی این خدمت فعال نیست" },
          { status: 400 }
        );
      }
      const topId = rootId;
      if (topId !== categorySlug) {
        return NextResponse.json(
          { error: "VALIDATION_ERROR", message: "خدمت انتخاب‌شده در این دسته‌بندی نیست" },
          { status: 400 }
        );
      }
      const subcategoryId = String(body.subcategoryId ?? "").trim();
      if (subcategoryId && !ancestorIds.includes(subcategoryId)) {
        return NextResponse.json(
          { error: "VALIDATION_ERROR", message: "خدمت انتخاب‌شده در زیردسته انتخاب‌شده نیست" },
          { status: 400 }
        );
      }
      serviceId = byCandidate.id;
    }

    // Ownership comes from the session — a client-supplied userId/clientId
    // is never trusted. Only a whitelist of request fields is persisted.
    const clientId = await ensureClientProfile(auth.callerUser.user.id);

    // Optional attachments (M14.1): URLs produced by the global upload
    // pipeline — the raw files never reach this endpoint. Only safe
    // locations are accepted, max 10 items.
    const attachments: string[] = Array.isArray(body.attachments)
      ? body.attachments
          .map((a: unknown) => String(a).trim())
          .filter(
            (a: string) =>
              storedFileIdFromAccessPath(a) || a.startsWith("/mock-storage/") ||
              a.startsWith("https://") ||
              a.startsWith("http://")
          )
          .slice(0, 10)
      : [];

    const owned = await Promise.all(attachments.map((path) => !storedFileIdFromAccessPath(path) || isOwnedRequestAttachment(path, auth.callerUser.user.id)));
    if (owned.some((value) => !value)) return NextResponse.json({ error: "INVALID_ATTACHMENT" }, { status: 400 });

    const newRequest = {
      // FORENSIC FIX (audit round 2): `Date.now()` alone could collide for
      // two requests created in the same millisecond (e.g. a double-click
      // or scripted submission). The session-manager pattern (timestamp +
      // 4 random bytes hex) is the established convention in this repo
      // (see `sess_${Date.now()}_${randomBytes(4).toString("hex")}`),
      // and we adopt it here so the primary-key uniqueness is
      // effectively impossible to violate.
      id: `req_${Date.now()}_${randomBytes(4).toString("hex")}`,
      clientId,
      userId: auth.callerUser.user.id,
      title: String(body.title).trim(),
      description: String(body.description).trim(),
      categoryId: String(body.categoryId),
      ...(serviceId ? { serviceId } : {}),
      ...(body.provinceId ? { provinceId: String(body.provinceId) } : {}),
      ...(body.cityId ? { cityId: String(body.cityId) } : {}),
      ...(body.address ? { address: String(body.address) } : {}),
      ...(body.budgetMin ? { budgetMin: String(body.budgetMin) } : {}),
      ...(body.budgetMax ? { budgetMax: String(body.budgetMax) } : {}),
      ...(body.isUrgent ? { isUrgent: Boolean(body.isUrgent) } : {}),
      attachments,
      // Published straight away so the request is actually visible in the
      // marketplace. It used to be stored as "created" and published by a
      // second, best-effort client call — when that call failed the client was
      // told "منتشر شد" while the request stayed invisible to specialists
      // forever. Publishing is part of creation now (one atomic write).
      status: "waiting_for_offers" as const,
      offerCount: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const [inserted] = await db.insert(requests).values(newRequest).returning();

    analyticsService.trackRequestCreated(inserted.id, inserted.categoryId);

    return NextResponse.json({
      success: true,
      message: "درخواست با موفقیت ثبت شد",
      data: inserted,
    });
  } catch {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "اطلاعات درخواست معتبر نیست" },
      { status: 400 }
    );
  }
  });
}
