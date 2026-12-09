import { NextRequest, NextResponse } from "next/server";
import { eq, isNull, max } from "drizzle-orm";
import { db } from "@/db";
import { categories } from "@/db/schema";
import { requireStaffAccess } from "../../../_lib/authorization";
import { logActivity } from "../../../_lib/activity";
import { CATEGORY_SLUG_PATTERN } from "@/db/catalog";

// ─── ADMIN: CREATE A CATEGORY OR SUBCATEGORY ───────────────────────────────
// POST /api/admin/catalog/categories
//   { name, slug, parentId?, icon?, sortOrder? }
// parentId omitted/null → top-level category; otherwise a subcategory of an
// existing TOP-LEVEL category (two DB levels — 4th-level service groups are
// taxonomy-seed content and are not admin-manageable yet).

export async function POST(req: NextRequest) {
  const staff = await requireStaffAccess(req, "admin.services.manage");
  if (!staff.ok) return staff.res;

  try {
    const body = await req.json();
    const name = String(body.name ?? "").trim();
    const slug = String(body.slug ?? "").trim().toLowerCase();
    const parentId = body.parentId ? String(body.parentId).trim() : null;
    const icon = body.icon ? String(body.icon).trim().slice(0, 100) : null;

    if (name.length < 2 || name.length > 200) {
      return NextResponse.json({ error: "VALIDATION_ERROR", message: "نام دسته باید بین ۲ تا ۲۰۰ کاراکتر باشد" }, { status: 400 });
    }
    if (!CATEGORY_SLUG_PATTERN.test(slug)) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "شناسه (slug) باید فقط شامل حروف کوچک انگلیسی، رقم و خط تیره باشد" },
        { status: 400 }
      );
    }

    const [clash] = await db.select({ id: categories.id }).from(categories).where(eq(categories.id, slug)).limit(1);
    if (clash) {
      return NextResponse.json({ error: "DUPLICATE", message: "این شناسه قبلاً استفاده شده است" }, { status: 409 });
    }

    if (parentId) {
      const [parent] = await db.select({ id: categories.id, parentId: categories.parentId }).from(categories).where(eq(categories.id, parentId)).limit(1);
      if (!parent) {
        return NextResponse.json({ error: "NOT_FOUND", message: "دستهٔ والد یافت نشد" }, { status: 404 });
      }
      if (parent.parentId) {
        return NextResponse.json(
          { error: "VALIDATION_ERROR", message: "فقط دو سطح دسته‌بندی مجاز است — والد باید دستهٔ اصلی باشد" },
          { status: 400 }
        );
      }
    }

    const sortScope = parentId
      ? eq(categories.parentId, parentId)
      : isNull(categories.parentId);
    const [{ maxSort }] = await db
      .select({ maxSort: max(categories.sortOrder) })
      .from(categories)
      .where(sortScope);

    await db.insert(categories).values({
      id: slug,
      name,
      slug,
      icon,
      parentId,
      sortOrder: (maxSort ?? 0) + 1,
      isActive: true,
    });

    await logActivity({
      userId: staff.ctx.user.id,
      action: "catalog_category_created",
      entityType: "category",
      entityId: slug,
      metadata: { name, slug, parentId, icon },
    });

    return NextResponse.json({
      success: true,
      message: parentId ? "زیردسته ثبت شد" : "دسته اصلی ثبت شد",
      data: { id: slug, name, slug, parentId },
    });
  } catch {
    return NextResponse.json({ error: "CREATE_ERROR", message: "خطا در ثبت دسته" }, { status: 500 });
  }
}
