import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { requests, offers } from "@/db/schema";
import {
  fetchRequestDetail,
  getSpecialistProfileForUser,
  withCallerUser,
  PUBLIC_MARKETPLACE_STATUSES,
} from "../../_lib/slice";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  return withCallerUser(req, async (auth) => {
  const { id } = await params;

  const request = await fetchRequestDetail(id, auth.callerUser);
  if (!request) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "درخواست یافت نشد" },
      { status: 404 }
    );
  }

  // Ownership / visibility:
  //   - clients: only their own requests
  //   - specialists: only marketplace-eligible requests
  //   - staff: everything
  const role = auth.callerUser.user.role;
  if (role === "client" && request.userId !== auth.callerUser.user.id) {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "دسترسی به این درخواست مجاز نیست" },
      { status: 403 }
    );
  }
  if (role === "specialist" && !PUBLIC_MARKETPLACE_STATUSES.includes(request.status)) {
    // A specialist may still view a request they have an offer on (accepted
    // projects, pending follow-ups, settled history) — scoped to their own
    // offers only.
    const profile = await getSpecialistProfileForUser(auth.callerUser.user.id);
    const [ownOffer] = profile
      ? await db
          .select({ id: offers.id })
          .from(offers)
          .where(
            and(
              eq(offers.requestId, id),
              eq(offers.specialistId, profile.id)
            )
          )
          .limit(1)
      : [undefined];
    if (!ownOffer) {
      return NextResponse.json(
        { error: "FORBIDDEN", message: "این درخواست دیگر در بازار آزاد نیست" },
        { status: 403 }
      );
    }
  }

  return NextResponse.json({ success: true, data: request });
  });
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  return withCallerUser(req, async (auth) => {
  const { id } = await params;

  const body = await req.json();

  const [existing] = await db
    .select()
    .from(requests)
    .where(eq(requests.id, id))
    .limit(1);
  if (!existing) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "درخواست یافت نشد" },
      { status: 404 }
    );
  }

  // Only the request owner (or staff) may mutate a request.
  const isStaff = ["admin", "super_admin"].includes(auth.callerUser.user.role);
  if (!isStaff && existing.userId !== auth.callerUser.user.id) {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "شما اجازه ویرایش این درخواست را ندارید" },
      { status: 403 }
    );
  }

  // Whitelist of editable fields. Status/id/ownership can never be changed
  // through PATCH — status transitions go through the workflow engine only.
  const allowedFields = [
    "title",
    "description",
    "address",
    "budgetMin",
    "budgetMax",
    "preferredDate",
    "isUrgent",
    "categoryId",
    "provinceId",
    "cityId",
  ] as const;

  const patch: Record<string, unknown> = {};
  for (const field of allowedFields) {
    if (body[field] !== undefined) patch[field] = body[field];
  }
  patch.updatedAt = new Date();

  const [updated] = await db
    .update(requests)
    .set(patch)
    .where(eq(requests.id, id))
    .returning();

  return NextResponse.json({
    success: true,
    message: "درخواست با موفقیت به‌روز شد",
    data: updated,
  });
  });
}
