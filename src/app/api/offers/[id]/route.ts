import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { offers, requests } from "@/db/schema";
import { getSpecialistProfileForUser, withCallerUser } from "../../_lib/slice";
import { logActivity } from "../../_lib/activity";

// ─── EDIT OFFER (SPECIALIST) ────────────────────────────────────────────────
// PATCH /api/offers/[id]
//
// A specialist may edit their own PENDING offer (price, estimated days,
// description, attachments) while the request is still open for offers.
// Accepted / rejected / withdrawn / expired offers are immutable.

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  return withCallerUser(req, async (auth) => {
  const { id } = await params;

  if (auth.callerUser.user.role !== "specialist") {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "فقط متخصصین می‌توانند پیشنهاد را ویرایش کنند" },
      { status: 403 }
    );
  }

  const profile = await getSpecialistProfileForUser(auth.callerUser.user.id);
  if (!profile) {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "حساب شما به پروفایل متخصص متصل نیست" },
      { status: 403 }
    );
  }

  const [offer] = await db
    .select()
    .from(offers)
    .where(eq(offers.id, id))
    .limit(1);
  if (!offer) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "پیشنهاد یافت نشد" },
      { status: 404 }
    );
  }
  if (offer.specialistId !== profile.id) {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "این پیشنهاد متعلق به شما نیست" },
      { status: 403 }
    );
  }
  if (offer.status !== "pending") {
    return NextResponse.json(
      { error: "OFFER_LOCKED", message: "فقط پیشنهادهای در انتظار قابل ویرایش هستند" },
      { status: 409 }
    );
  }

  // The request must still be open for offers.
  const [request] = await db
    .select({ status: requests.status })
    .from(requests)
    .where(eq(requests.id, offer.requestId))
    .limit(1);
  if (!request || !["waiting_for_offers", "offers_received"].includes(request.status)) {
    return NextResponse.json(
      { error: "REQUEST_CLOSED", message: "این درخواست دیگر امکان دریافت پیشنهاد ندارد" },
      { status: 409 }
    );
  }

  try {
    const body = await req.json();

    const patch: Record<string, unknown> = {};
    if (body.price !== undefined) {
      const price = Number(body.price);
      if (!Number.isFinite(price) || price < 10000 || price > 1000000000) {
        return NextResponse.json(
          { error: "VALIDATION_ERROR", message: "قیمت پیشنهاد نامعتبر است" },
          { status: 400 }
        );
      }
      patch.price = price.toFixed(2);
    }
    if (body.estimatedDays !== undefined) {
      const estimatedDays = Number(body.estimatedDays);
      if (!Number.isFinite(estimatedDays) || estimatedDays < 1 || estimatedDays > 365) {
        return NextResponse.json(
          { error: "VALIDATION_ERROR", message: "زمان انجام باید بین ۱ تا ۳۶۵ روز باشد" },
          { status: 400 }
        );
      }
      patch.estimatedDays = estimatedDays;
    }
    if (body.description !== undefined) {
      const description = String(body.description).trim();
      if (description.length < 10) {
        return NextResponse.json(
          { error: "VALIDATION_ERROR", message: "توضیحات پیشنهاد باید حداقل ۱۰ کاراکتر باشد" },
          { status: 400 }
        );
      }
      patch.description = description;
    }
    if (body.attachments !== undefined) {
      const attachments = Array.isArray(body.attachments)
        ? body.attachments
            .map((a: unknown) => String(a).trim())
            .filter((a: string) => a.startsWith("/mock-storage/") || a.startsWith("https://") || a.startsWith("http://"))
            .slice(0, 10)
        : [];
      patch.attachments = attachments;
    }
    if (Object.keys(patch).length === 0) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "هیچ فیلدی برای ویرایش ارسال نشده است" },
        { status: 400 }
      );
    }
    patch.updatedAt = new Date();

    const [updated] = await db
      .update(offers)
      .set(patch)
      .where(eq(offers.id, id))
      .returning();

    await logActivity({
      userId: auth.callerUser.user.id,
      action: "offer_updated",
      entityType: "offer",
      entityId: id,
      metadata: { requestId: offer.requestId, fields: Object.keys(patch) },
    });

    return NextResponse.json({
      success: true,
      message: "پیشنهاد با موفقیت ویرایش شد",
      data: {
        id: updated.id,
        price: Number(updated.price),
        estimatedDays: updated.estimatedDays,
        description: updated.description,
        attachments: updated.attachments ?? [],
        status: updated.status,
        updatedAt: updated.updatedAt.toISOString(),
      },
    });
  } catch {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "اطلاعات پیشنهاد معتبر نیست" },
      { status: 400 }
    );
  }
  });
}
