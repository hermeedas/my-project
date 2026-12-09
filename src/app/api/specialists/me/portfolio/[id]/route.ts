import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { specialistPortfolio } from "@/db/schema";
import { requireCallerUser } from "../../../../_lib/slice";
import { getSpecialistContext } from "../../../../_lib/specialist";
import { logActivity } from "../../../../_lib/activity";
import { requireCapability } from "../../../../_lib/capability";
import { isUuid } from "@/core/validation/identifiers";

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;
  if (!isUuid(id)) {
    return NextResponse.json({ error: "NOT_FOUND", message: "نمونه‌کار یافت نشد" }, { status: 404 });
  }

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

  // Ownership: only the specialist who owns the item may delete it.
  const [item] = await db
    .select()
    .from(specialistPortfolio)
    .where(eq(specialistPortfolio.id, id))
    .limit(1);
  if (!item || item.specialistId !== ctx.profile.id) {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "این نمونه‌کار متعلق به شما نیست" },
      { status: 403 }
    );
  }

  await db
    .delete(specialistPortfolio)
    .where(eq(specialistPortfolio.id, id));

  await logActivity({
    userId: auth.callerUser.user.id,
    action: "portfolio_item_deleted",
    entityType: "portfolio",
    entityId: id,
  });

  return NextResponse.json({
    success: true,
    message: "نمونه‌کار حذف شد",
  });
}
