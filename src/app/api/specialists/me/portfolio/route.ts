import { storedFileIdFromAccessPath } from "../../../_lib/files";
import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { specialistPortfolio, categories } from "@/db/schema";
import { requireCallerUser } from "../../../_lib/slice";
import { getSpecialistContext } from "../../../_lib/specialist";
import { logActivity } from "../../../_lib/activity";
import { requireCapability } from "../../../_lib/capability";

// ─── SPECIALIST PORTFOLIO API ──────────────────────────────────────────────
// POST   /api/specialists/me/portfolio   → add a portfolio item
// DELETE /api/specialists/me/portfolio/[id] → remove own portfolio item

export async function POST(req: NextRequest) {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;

  if (auth.callerUser.user.role !== "specialist") {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "این مسیر مخصوص متخصصین است" },
      { status: 403 }
    );
  }

  // Capability gate (§I.3.1 / §I.3.4): re-resolved on EVERY call and never
  // cached, so an account suspended mid-flight loses this action at the next
  // request rather than at the next page load. `hidden` is refused exactly
  // like `locked` — hiding a module in the UI never permits it by URL.
  const capGate = await requireCapability(auth.callerUser, "portfolio");
  if (!capGate.ok) return capGate.res;

  const ctx = await getSpecialistContext(auth.callerUser);
  if (!ctx) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "پروفایل متخصص برای این حساب یافت نشد" },
      { status: 404 }
    );
  }

  try {
    const body = await req.json();
    const title = String(body.title ?? "").trim();
    if (!title || title.length > 200) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "عنوان نمونه‌کار الزامی است (حداکثر ۲۰۰ کاراکتر)" },
        { status: 400 }
      );
    }
    const description = String(body.description ?? "").trim().slice(0, 1000) || null;
    // FORENSIC FIX (audit round 2): the previous code accepted any string
    // for imageUrl. A specialist could store a `javascript:…` URL which
    // is a stored-XSS vector if the value is ever rendered as an anchor
    // href. We adopt the same scheme allowlist as the profile endpoint
    // (https/http/local storage) so the URL is only used as a real
    // resource reference, never an executable URI.
    const rawImageUrl = body.imageUrl ? String(body.imageUrl).slice(0, 500) : null;
    const imageUrl =
      rawImageUrl &&
      (rawImageUrl.startsWith("https://") ||
        rawImageUrl.startsWith("http://") ||
        !!storedFileIdFromAccessPath(rawImageUrl) || rawImageUrl.startsWith("/mock-storage/"))
        ? rawImageUrl
        : null;
    if (body.imageUrl && !imageUrl) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "آدرس تصویر نامعتبر است" },
        { status: 400 }
      );
    }
    const projectDate = body.projectDate ? new Date(String(body.projectDate)) : null;
    if (projectDate && Number.isNaN(projectDate.getTime())) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "تاریخ پروژه نامعتبر است" },
        { status: 400 }
      );
    }

    // Category must exist when provided.
    let categoryId: string | null = null;
    if (body.categoryId) {
      const [category] = await db
        .select({ id: categories.id })
        .from(categories)
        .where(eq(categories.id, String(body.categoryId)))
        .limit(1);
      if (!category) {
        return NextResponse.json(
          { error: "VALIDATION_ERROR", message: "دسته‌بندی انتخابی معتبر نیست" },
          { status: 400 }
        );
      }
      categoryId = category.id;
    }

    const [inserted] = await db
      .insert(specialistPortfolio)
      .values({
        specialistId: ctx.profile.id,
        title,
        description,
        categoryId,
        imageUrl,
        projectDate,
      })
      .returning();

    await logActivity({
      userId: auth.callerUser.user.id,
      action: "portfolio_item_created",
      entityType: "portfolio",
      entityId: inserted.id,
      metadata: { title },
    });

    return NextResponse.json({
      success: true,
      message: "نمونه‌کار با موفقیت افزوده شد",
      data: {
        id: inserted.id,
        title: inserted.title,
        description: inserted.description,
        categoryId: inserted.categoryId,
        imageUrl: inserted.imageUrl,
        projectDate: inserted.projectDate?.toISOString() ?? null,
        createdAt: inserted.createdAt.toISOString(),
      },
    });
  } catch {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "اطلاعات نمونه‌کار معتبر نیست" },
      { status: 400 }
    );
  }
}
