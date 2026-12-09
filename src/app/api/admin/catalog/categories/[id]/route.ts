import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { categories } from "@/db/schema";
import { requireStaffAccess } from "../../../../_lib/authorization";
import { logActivity } from "../../../../_lib/activity";

// ─── ADMIN: UPDATE / (DE)ACTIVATE A CATEGORY OR SUBCATEGORY ────────────────
// PATCH /api/admin/catalog/categories/[id]
//   { name?, icon?, isActive?, sortOrder? }
//
// Deactivating a category/subcategory hides the whole subtree from the
// selection path (checked at read-time) — services are NOT individually
// toggled and history is untouched. Reactivation restores visibility.

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const staff = await requireStaffAccess(req, "admin.services.manage");
  if (!staff.ok) return staff.res;

  const { id } = await params;
  const [category] = await db.select().from(categories).where(eq(categories.id, id)).limit(1);
  if (!category) {
    return NextResponse.json({ error: "NOT_FOUND", message: "دسته یافت نشد" }, { status: 404 });
  }

  try {
    const body = await req.json();
    const patch: Partial<typeof categories.$inferInsert> = {};

    if (body.name !== undefined) {
      const name = String(body.name).trim();
      if (name.length < 2 || name.length > 200) {
        return NextResponse.json({ error: "VALIDATION_ERROR", message: "نام دسته باید بین ۲ تا ۲۰۰ کاراکتر باشد" }, { status: 400 });
      }
      patch.name = name;
    }
    if (body.icon !== undefined) patch.icon = body.icon ? String(body.icon).trim().slice(0, 100) : null;
    if (body.isActive !== undefined) patch.isActive = body.isActive === true;
    if (body.sortOrder !== undefined) {
      const sortOrder = Number(body.sortOrder);
      if (!Number.isFinite(sortOrder) || sortOrder < 0 || sortOrder > 99999) {
        return NextResponse.json({ error: "VALIDATION_ERROR", message: "ترتیب نامعتبر است" }, { status: 400 });
      }
      patch.sortOrder = Math.trunc(sortOrder);
    }

    if (Object.keys(patch).length === 0) {
      return NextResponse.json({ error: "VALIDATION_ERROR", message: "تغییری ارسال نشده است" }, { status: 400 });
    }

    await db
      .update(categories)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(categories.id, id));

    await logActivity({
      userId: staff.ctx.user.id,
      action: "catalog_category_updated",
      entityType: "category",
      entityId: id,
      metadata: patch,
    });

    return NextResponse.json({ success: true, message: "دسته به‌روزرسانی شد" });
  } catch {
    return NextResponse.json({ error: "UPDATE_ERROR", message: "خطا در به‌روزرسانی دسته" }, { status: 500 });
  }
}
