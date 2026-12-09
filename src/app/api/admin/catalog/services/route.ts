import { NextRequest, NextResponse } from "next/server";
import { and, eq, max } from "drizzle-orm";
import { db } from "@/db";
import { categories, services, serviceRiskOverrides } from "@/db/schema";
import { requireStaffAccess } from "../../../_lib/authorization";
import { logActivity } from "../../../_lib/activity";
import {
  SERVICE_SLUG_PATTERN,
  serviceIdForSlug,
} from "@/db/catalog";

const RISK_LEVELS = ["LOW", "MEDIUM", "HIGH", "CRITICAL"] as const;
type RiskLevel = (typeof RISK_LEVELS)[number];

// ─── ADMIN: CREATE A SPECIALTY ─────────────────────────────────────────────
// POST /api/admin/catalog/services
//   { subcategoryId, name, slug?, riskLevel, requiresLicense, reasonFa }
//
// Creates a DB-native specialty (taxonomy.ts is seed-only; new services never
// require a code change). The risk decision is MANDATORY and explicit — a new
// specialty can never enter the system with a guessed tier. The service row
// and its `service_risk_overrides` row are written in ONE transaction, so a
// failure anywhere leaves no half-created specialty.

export async function POST(req: NextRequest) {
  const staff = await requireStaffAccess(req, "admin.services.manage");
  if (!staff.ok) return staff.res;

  try {
    const body = await req.json();
    const subcategoryId = String(body.subcategoryId ?? "").trim();
    const name = String(body.name ?? "").trim();
    const slug = String(body.slug ?? "").trim().toLowerCase();
    const riskLevel = String(body.riskLevel ?? "").trim().toUpperCase() as RiskLevel;
    const requiresLicense = body.requiresLicense === true;
    const reasonFa = String(body.reasonFa ?? "").trim();

    if (!subcategoryId) {
      return NextResponse.json({ error: "VALIDATION_ERROR", message: "زیردسته الزامی است" }, { status: 400 });
    }
    if (name.length < 2 || name.length > 200) {
      return NextResponse.json({ error: "VALIDATION_ERROR", message: "نام خدمت باید بین ۲ تا ۲۰۰ کاراکتر باشد" }, { status: 400 });
    }
    if (!SERVICE_SLUG_PATTERN.test(slug)) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "شناسه (slug) باید فقط شامل حروف کوچک انگلیسی، رقم و خط تیره باشد" },
        { status: 400 }
      );
    }
    if (!RISK_LEVELS.includes(riskLevel)) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "سطح ریسک باید یکی از LOW / MEDIUM / HIGH / CRITICAL باشد" },
        { status: 400 }
      );
    }
    // Licensed activities are CRITICAL by definition in this system's rules —
    // refuse an inconsistent pairing instead of silently "fixing" it.
    if (requiresLicense && riskLevel !== "CRITICAL") {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "خدمت دارای مجوز قانونی باید در سطح ریسک CRITICAL ثبت شود" },
        { status: 400 }
      );
    }
    if (reasonFa.length < 4 || reasonFa.length > 500) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "دلیل سطح ریسک الزامی است (۴ تا ۵۰۰ کاراکتر) — بدون قاعدهٔ مشخص، خدمت ثبت نمی‌شود" },
        { status: 400 }
      );
    }

    // The subcategory must exist and must be a subcategory (has a parent).
    const [parent] = await db
      .select({ id: categories.id, parentId: categories.parentId, isActive: categories.isActive })
      .from(categories)
      .where(eq(categories.id, subcategoryId))
      .limit(1);
    if (!parent) {
      return NextResponse.json({ error: "NOT_FOUND", message: "زیردسته یافت نشد" }, { status: 404 });
    }
    if (!parent.parentId) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "تخصص فقط زیر یک زیردسته قابل ثبت است، نه مستقیماً زیر دستهٔ اصلی" },
        { status: 400 }
      );
    }

    const id = serviceIdForSlug(slug);
    const [existing] = await db
      .select({ id: services.id })
      .from(services)
      .where(eq(services.id, id))
      .limit(1);
    if (existing) {
      return NextResponse.json(
        { error: "DUPLICATE", message: "این شناسه قبلاً برای خدمت دیگری استفاده شده است" },
        { status: 409 }
      );
    }
    const [slugClash] = await db
      .select({ id: services.id })
      .from(services)
      .where(eq(services.slug, slug))
      .limit(1);
    if (slugClash) {
      return NextResponse.json(
        { error: "DUPLICATE", message: "این شناسه (slug) قبلاً استفاده شده است" },
        { status: 409 }
      );
    }

    const [{ maxSort }] = await db
      .select({ maxSort: max(services.sortOrder) })
      .from(services)
      .where(eq(services.categoryId, subcategoryId));

    await db.transaction(async (tx) => {
      await tx.insert(services).values({
        id,
        categoryId: subcategoryId,
        name,
        slug,
        sortOrder: (maxSort ?? 0) + 1,
        isActive: true,
      });
      await tx.insert(serviceRiskOverrides).values({
        serviceId: id,
        riskLevel,
        requiresLicense,
        reasonFa,
        createdBy: staff.ctx.user.id,
      });
    });

    await logActivity({
      userId: staff.ctx.user.id,
      action: "catalog_service_created",
      entityType: "service",
      entityId: id,
      metadata: { name, slug, subcategoryId, riskLevel, requiresLicense, reasonFa },
    });

    return NextResponse.json({
      success: true,
      message: "تخصص جدید ثبت شد",
      data: { id, slug, name, categoryId: subcategoryId, isActive: true, riskLevel, requiresLicense, riskSource: "override" },
    });
  } catch {
    return NextResponse.json({ error: "CREATE_ERROR", message: "خطا در ثبت خدمت" }, { status: 500 });
  }
}
