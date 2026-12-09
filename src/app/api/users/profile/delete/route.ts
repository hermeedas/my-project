import { NextRequest, NextResponse } from "next/server";
import { createHash } from "crypto";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import {
  users,
  sessions,
  clientProfiles,
  specialistProfiles,
  specialistPrivateProfiles,
  notifications,
  favorites,
  accountDeletions,
  requests,
  bookings,
} from "@/db/schema";
import { requireCallerUser } from "@/app/api/_lib/slice";
import { logActivity } from "@/app/api/_lib/activity";
import { withRlsUserTransaction } from "@/db/rls-identity";

export async function POST(req: NextRequest) {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;

  try {
    const body = await req.json().catch(() => ({}));
    const reason = body.reason ? String(body.reason).trim().slice(0, 500) : null;
    const userId = auth.callerUser.user.id;

    const result = await withRlsUserTransaction(db, { kind: "user", subject: userId }, async (tx) => {
      const [locked] = await tx.select({ id: users.id, deletedAt: users.deletedAt }).from(users).where(eq(users.id, userId)).for("update").limit(1);
      if (!locked) {
        return { status: "missing" as const };
      }
      if (locked.deletedAt) {
        return { status: "completed" as const };
      }

      const [existingDeletion] = await tx
        .select({ id: accountDeletions.id, status: accountDeletions.status })
        .from(accountDeletions)
        .where(eq(accountDeletions.userId, userId))
        .limit(1);

      if (existingDeletion?.status === "processing") {
        return { status: "processing" as const };
      }
      if (existingDeletion?.status === "completed") {
        return { status: "completed" as const };
      }

      const activeStatuses = [
        "waiting_payment",
        "payment_confirmed",
        "contact_unlocked",
        "service_started",
        "service_completed",
        "customer_confirmed",
        "waiting_settlement",
      ];
      const [activeRequest] = await tx
        .select({ id: requests.id })
        .from(requests)
        .where(and(eq(requests.userId, userId), inArray(requests.status, activeStatuses as never[])))
        .limit(1);

      if (activeRequest) {
        return { status: "active_project" as const };
      }

      const activeBookingStatuses = [
        "pending",
        "confirmed",
        "payment_pending",
        "paid",
        "in_progress",
        "waiting_confirmation",
        "customer_confirmed",
        "waiting_settlement",
        "disputed",
      ];
      const [activeBooking] = await tx
        .select({ id: bookings.id })
        .from(bookings)
        .where(and(eq(bookings.userId, userId), inArray(bookings.status, activeBookingStatuses as never[])))
        .limit(1);
      if (activeBooking) {
        return { status: "active_project" as const };
      }

      const [spec] = await tx
        .select({ id: specialistProfiles.id })
        .from(specialistProfiles)
        .where(eq(specialistProfiles.userId, userId))
        .limit(1);
      if (spec) {
        const [activeAsSpecialist] = await tx
          .select({ id: requests.id })
          .from(requests)
          .where(
            and(
              eq(requests.selectedSpecialistId, spec.id),
              inArray(requests.status, activeStatuses as never[])
            )
          )
          .limit(1);
        if (activeAsSpecialist) {
          return { status: "active_project" as const };
        }

        const [activeSpecialistBooking] = await tx
          .select({ id: bookings.id })
          .from(bookings)
          .where(
            and(eq(bookings.specialistId, spec.id), inArray(bookings.status, activeBookingStatuses as never[]))
          )
          .limit(1);
        if (activeSpecialistBooking) {
          return { status: "active_project" as const };
        }
      }

      if (!existingDeletion) {
        await tx.insert(accountDeletions).values({
          userId,
          reason,
          status: "processing",
        });
      } else {
        await tx
          .update(accountDeletions)
          .set({ status: "processing" })
          .where(eq(accountDeletions.userId, userId));
      }

      const now = new Date();
      const phoneHash = createHash("sha256").update(userId).digest("hex").slice(0, 14);
      const anonymizedPhone = `d${phoneHash}`;

      await tx
        .update(users)
        .set({
          firstName: "کاربر حذف‌شده",
          lastName: "",
          email: null,
          avatarUrl: null,
          phone: anonymizedPhone.slice(0, 15),
          isActive: false,
          deletedAt: now,
          updatedAt: now,
        })
        .where(eq(users.id, userId));

      await tx.update(sessions).set({ revokedAt: now }).where(eq(sessions.userId, userId));
      await tx.delete(notifications).where(eq(notifications.userId, userId));
      await tx.delete(favorites).where(eq(favorites.userId, userId));

      await tx
        .update(clientProfiles)
        .set({
          nationalCode: null,
          birthDate: null,
          address: null,
          postalCode: null,
          updatedAt: now,
        })
        .where(eq(clientProfiles.userId, userId));

      await tx.update(specialistProfiles).set({ bio: null, updatedAt: now })
        .where(eq(specialistProfiles.userId, userId));
      if (spec) {
        await tx.update(specialistPrivateProfiles).set({ nationalCode: null, birthDate: null, address: null, updatedAt: now })
          .where(eq(specialistPrivateProfiles.specialistId, spec.id));
      }

      await tx
        .update(accountDeletions)
        .set({ status: "completed", processedAt: now })
        .where(eq(accountDeletions.userId, userId));

      return { status: "completed" as const };
    });

    if (result.status === "active_project") {
      return NextResponse.json(
        {
          error: "ACTIVE_PROJECT",
          message:
            "شما پروژه فعال با پرداخت در جریان دارید. لطفاً ابتدا پروژه‌های فعال را تکمیل یا لغو کنید.",
        },
        { status: 409 }
      );
    }

    if (result.status === "processing") {
      return NextResponse.json({
        success: true,
        message: "درخواست حذف حساب شما در حال پردازش است.",
        data: { status: "processing" },
      });
    }

    await logActivity({
      userId,
      action: "account_deleted",
      entityType: "user",
      entityId: userId,
      metadata: { reason },
    });

    const response = NextResponse.json({
      success: true,
      message:
        "حساب شما با موفقیت حذف شد. اطلاعات مالی طبق مقررات نگهداری می‌شود. امیدواریم دوباره شما را ببینیم.",
      data: { status: "completed" },
    });
    response.cookies.set("karixo_session", "", {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 0,
    });
    return response;
  } catch (err) {
    console.error("[account-deletion] Error:", err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: "DELETION_ERROR", message: "خطا در حذف حساب" },
      { status: 500 }
    );
  }
}
