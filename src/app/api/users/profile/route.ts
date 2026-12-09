import { storedFileIdFromAccessPath } from "../../_lib/files";
import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users, clientProfiles } from "@/db/schema";
import { requireCallerUser } from "../../_lib/slice";
import { logActivity } from "../../_lib/activity";
import { withRlsUserTransaction } from "@/db/rls-identity";

// ─── KARIXO USER PROFILE API (M14 hardening) ───────────────────────────────
// PATCH /api/users/profile
//
// The shared profile page (/profile) persists through this endpoint — the
// users table is the single source of truth:
//   - first_name / last_name / email   → users
//   - address                          → client_profiles (auto-created)
//   - avatar_url                       → users (URL from the global upload
//     pipeline — the raw file never reaches this endpoint)
//
// Identity comes from the session; a client-supplied user id is never
// trusted.

const MAX_NAME = 100;
const MAX_EMAIL = 255;
const MAX_ADDRESS = 500;
const MAX_AVATAR = 500;
const profileFields = { address: clientProfiles.address, provinceId: clientProfiles.provinceId, cityId: clientProfiles.cityId };
const editableFields = ["firstName", "lastName", "email", "avatarUrl", "address", "provinceId", "cityId"] as const;

function isSafeAvatarUrl(url: string): boolean {
  return (
    !!storedFileIdFromAccessPath(url) || url.startsWith("/mock-storage/") ||
    url.startsWith("https://")
  );
}

export async function GET(req: NextRequest) {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;

  const snapshot = await withRlsUserTransaction(db, { kind: "user", subject: auth.callerUser.user.id }, async (tx) => {
    const [user] = await tx.select({
      id: users.id, phone: users.phone, firstName: users.firstName, lastName: users.lastName,
      email: users.email, avatarUrl: users.avatarUrl,
    }).from(users).where(eq(users.id, auth.callerUser.user.id)).limit(1);
    const [profile] = await tx.select(profileFields).from(clientProfiles)
      .where(eq(clientProfiles.userId, auth.callerUser.user.id)).limit(1);
    return { user, profile };
  });
  const { user, profile } = snapshot;

  if (!user) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "کاربر یافت نشد" },
      { status: 404 }
    );
  }

  return NextResponse.json({
    success: true,
    data: {
      id: user.id,
      firstName: user.firstName ?? null,
      lastName: user.lastName ?? null,
      phone: user.phone,
      email: user.email ?? null,
      avatarUrl: user.avatarUrl ?? null,
      address: profile?.address ?? null,
      provinceId: profile?.provinceId ?? null,
      cityId: profile?.cityId ?? null,
    },
  });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;

  try {
    const body: unknown = await req.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "VALIDATION_ERROR", message: "بدنه درخواست معتبر نیست" }, { status: 400 });
    }
    const input = body as Record<string, unknown>;
    const unknownFields = Object.keys(input).filter((key) => !(editableFields as readonly string[]).includes(key));
    if (unknownFields.length > 0) {
      return NextResponse.json({ error: "FORBIDDEN_FIELD", message: "تغییر این فیلد از مسیر پروفایل مجاز نیست" }, { status: 400 });
    }
    if (Object.keys(input).length === 0) {
      return NextResponse.json({ error: "VALIDATION_ERROR", message: "هیچ تغییری ارسال نشده است" }, { status: 400 });
    }

    const patch: Partial<typeof users.$inferInsert> = {};
    if (input.firstName !== undefined) {
      const firstName = String(input.firstName).trim().slice(0, MAX_NAME);
      if (!firstName) return NextResponse.json({ error: "VALIDATION_ERROR", message: "نام نمی‌تواند خالی باشد" }, { status: 400 });
      patch.firstName = firstName;
    }
    if (input.lastName !== undefined) {
      const lastName = String(input.lastName).trim().slice(0, MAX_NAME);
      if (!lastName) return NextResponse.json({ error: "VALIDATION_ERROR", message: "نام خانوادگی نمی‌تواند خالی باشد" }, { status: 400 });
      patch.lastName = lastName;
    }
    if (input.email !== undefined) {
      const email = String(input.email ?? "").trim().slice(0, MAX_EMAIL);
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return NextResponse.json({ error: "VALIDATION_ERROR", message: "ایمیل معتبر نیست" }, { status: 400 });
      }
      patch.email = email || null;
    }
    if (input.avatarUrl !== undefined) {
      if (input.avatarUrl === null) patch.avatarUrl = null;
      else if (typeof input.avatarUrl === "string" && input.avatarUrl.length <= MAX_AVATAR && isSafeAvatarUrl(input.avatarUrl)) patch.avatarUrl = input.avatarUrl;
      else return NextResponse.json({ error: "VALIDATION_ERROR", message: "آدرس تصویر پروفایل نامعتبر است" }, { status: 400 });
    }

    const hasClientProfileChanges = ["address", "provinceId", "cityId"].some((key) => Object.hasOwn(input, key));
    const now = new Date();
    const updated = await withRlsUserTransaction(db, { kind: "user", subject: auth.callerUser.user.id }, async (tx) => {
      const userId = auth.callerUser.user.id;
      const [locked] = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update").limit(1);
      if (!locked) return null;
      if (Object.keys(patch).length > 0) {
        await tx.update(users).set({ ...patch, updatedAt: now }).where(eq(users.id, userId));
      }

      if (hasClientProfileChanges) {
        const [existing] = await tx.select({ id: clientProfiles.id }).from(clientProfiles)
          .where(eq(clientProfiles.userId, userId)).for("update").limit(1);
        const clientId = existing?.id ?? `cli_${userId}`;
        if (!existing) await tx.insert(clientProfiles).values({ id: clientId, userId }).onConflictDoNothing();
        const profilePatch: Partial<typeof clientProfiles.$inferInsert> = {};
        if (input.address !== undefined) profilePatch.address = String(input.address ?? "").trim().slice(0, MAX_ADDRESS) || null;
        if (input.provinceId !== undefined) profilePatch.provinceId = input.provinceId ? String(input.provinceId).slice(0, 100) : null;
        if (input.cityId !== undefined) profilePatch.cityId = input.cityId ? String(input.cityId).slice(0, 100) : null;
        if (Object.keys(profilePatch).length > 0) {
          await tx.update(clientProfiles).set({ ...profilePatch, updatedAt: now }).where(eq(clientProfiles.userId, userId));
        }
      }

      const [freshUser] = await tx.select({
        id: users.id, firstName: users.firstName, lastName: users.lastName, email: users.email, avatarUrl: users.avatarUrl,
      }).from(users).where(eq(users.id, userId)).limit(1);
      const [freshProfile] = await tx.select(profileFields).from(clientProfiles).where(eq(clientProfiles.userId, userId)).limit(1);
      return { freshUser, freshProfile };
    });
    if (!updated) return NextResponse.json({ error: "NOT_FOUND", message: "کاربر یافت نشد" }, { status: 404 });

    await logActivity({
      userId: auth.callerUser.user.id,
      action: "profile_updated",
      entityType: "user",
      entityId: auth.callerUser.user.id,
      metadata: { fields: editableFields.filter((key) => Object.hasOwn(input, key)) },
    });

    return NextResponse.json({
      success: true,
      message: "پروفایل با موفقیت به‌روزرسانی شد",
      data: {
        id: updated.freshUser?.id,
        firstName: updated.freshUser?.firstName ?? null,
        lastName: updated.freshUser?.lastName ?? null,
        email: updated.freshUser?.email ?? null,
        avatarUrl: updated.freshUser?.avatarUrl ?? null,
        address: updated.freshProfile?.address ?? null,
        provinceId: updated.freshProfile?.provinceId ?? null,
        cityId: updated.freshProfile?.cityId ?? null,
      },
    });
  } catch {
    return NextResponse.json({ error: "VALIDATION_ERROR", message: "اطلاعات پروفایل معتبر نیست" }, { status: 400 });
  }
}
