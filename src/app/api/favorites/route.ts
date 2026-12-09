import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { favorites, specialistProfiles } from "@/db/schema";
import { requireCallerUser } from "../_lib/slice";
import { logActivity } from "../_lib/activity";

// ─── KARIXO FAVORITES (stability pass) ──────────────────────────────────────
// Database-backed specialist favorites. Identity comes from the SESSION —
// never from a client-supplied token/header (the old in-memory mock resolved
// the user from a raw Bearer string and fell back to usr_client_1 for
// everyone, which let any visitor read another user's favorites).
//
// Contract preserved: GET { favorites, specialistIds }, POST { specialistId },
// DELETE ?specialistId=.

export async function GET(req: NextRequest) {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;

  const rows = await db
    .select({
      id: favorites.id,
      userId: favorites.userId,
      specialistId: favorites.specialistId,
      createdAt: favorites.createdAt,
    })
    .from(favorites)
    .where(eq(favorites.userId, auth.callerUser.user.id))
    .orderBy(favorites.createdAt);

  return NextResponse.json({
    success: true,
    data: {
      favorites: rows.map((r) => ({
        id: r.id,
        userId: r.userId,
        specialistId: r.specialistId,
        createdAt: r.createdAt.toISOString(),
      })),
      specialistIds: rows.map((r) => r.specialistId),
    },
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;

  try {
    const body = await req.json();
    const specialistId = String(body.specialistId ?? "").trim();

    if (!specialistId) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "شناسه متخصص الزامی است" },
        { status: 400 }
      );
    }

    // The specialist must exist (FK safety + no dead links).
    const [specialist] = await db
      .select({ id: specialistProfiles.id })
      .from(specialistProfiles)
      .where(eq(specialistProfiles.id, specialistId))
      .limit(1);
    if (!specialist) {
      return NextResponse.json(
        { error: "NOT_FOUND", message: "متخصص یافت نشد" },
        { status: 404 }
      );
    }

    try {
      const [inserted] = await db
        .insert(favorites)
        .values({
          userId: auth.callerUser.user.id,
          specialistId,
        })
        .returning();

      await logActivity({
        userId: auth.callerUser.user.id,
        action: "favorite_added",
        entityType: "specialist",
        entityId: specialistId,
      });

      return NextResponse.json({
        success: true,
        message: "به علاقه‌مندی‌ها اضافه شد",
        data: {
          id: inserted.id,
          userId: inserted.userId,
          specialistId: inserted.specialistId,
          createdAt: inserted.createdAt.toISOString(),
        },
      });
    } catch (err) {
      const dbErr = err as { code?: string; cause?: { code?: string } };
      // 23505 = idx_favorites_user_specialist_unique (already favorited).
      if (dbErr.code === "23505" || dbErr.cause?.code === "23505") {
        return NextResponse.json({
          success: true,
          message: "این متخصص از قبل در علاقه‌مندی‌ها بود",
          data: { specialistId },
        });
      }
      throw err;
    }
  } catch {
    return NextResponse.json(
      { error: "FAVORITE_ERROR", message: "خطا در افزودن به علاقه‌مندی‌ها" },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;

  const url = new URL(req.url);
  const specialistId = url.searchParams.get("specialistId");

  if (!specialistId) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "شناسه متخصص الزامی است" },
      { status: 400 }
    );
  }

  const deleted = await db
    .delete(favorites)
    .where(
      and(
        eq(favorites.userId, auth.callerUser.user.id),
        eq(favorites.specialistId, specialistId)
      )
    )
    .returning({ id: favorites.id });

  if (deleted.length === 0) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "این متخصص در علاقه‌مندی‌ها نبود" },
      { status: 404 }
    );
  }

  await logActivity({
    userId: auth.callerUser.user.id,
    action: "favorite_removed",
    entityType: "specialist",
    entityId: specialistId,
  });

  return NextResponse.json({
    success: true,
    message: "از علاقه‌مندی‌ها حذف شد",
  });
}
