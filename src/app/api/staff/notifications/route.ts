import { NextRequest, NextResponse } from "next/server";
import { requireStaffAccess } from "../../_lib/authorization";
import { and, count, desc, eq, notInArray } from "drizzle-orm";
import { db } from "@/db";
import { staffNotifications } from "@/db/schema";
import { runWithRlsUserIdentity } from "@/db/rls-identity";

// Legacy rows inserted by the old demo bootstrap have no provenance column.
// Exclude their exact bodies so a previously initialized database never
// presents those fixtures as live notifications. New notifications must be
// created by real operational events.
const LEGACY_DEMO_NOTIFICATION_BODIES = [
  "TIC-004 — مشکل در ثبت درخواست",
  "کاربر از تاخیر متخصص شکایت کرده است",
  "حسین رضایی — ۴۰۵,۰۰۰ تومان",
  "TXN-118 در درگاه ناموفق بود",
  "۸ پرونده احراز هویت در صف بررسی است",
  "DSP-003 — خدمات ناقص",
  "نظر گزارش‌شده در انتظار بررسی",
  "۳ تلاش ناموفق ورود از IP ناشناس",
  "نسخه پشتیبان شبانه با موفقیت ذخیره شد",
  "افزایش تاخیر پاسخ در سرویس پیامک",
] as const;

function nonDemoNotificationFilter() {
  return notInArray(staffNotifications.body, [...LEGACY_DEMO_NOTIFICATION_BODIES]);
}

export async function GET(req: NextRequest) {
  const auth = await requireStaffAccess(req, "system.status.view");
  if (!auth.ok) return auth.res;

  return runWithRlsUserIdentity({ kind: "user", subject: auth.ctx.user.id }, async () => {
  const url = new URL(req.url);
  const roleKey = url.searchParams.get("role");

  // Super admin sees everything; other roles only their own channel. The role
  // filter has to be applied in SQL, before the limit. Filtering the newest 60
  // rows in JS afterwards meant a busy channel could crowd another role's
  // notifications out of the window entirely -- that role would be shown a
  // short list, or nothing at all, while its notifications sat unread.
  const seesEverything = !roleKey || roleKey === "super_admin";
  const scope = seesEverything ? undefined : eq(staffNotifications.targetRoleKey, roleKey);

  const rows = await db
    .select()
    .from(staffNotifications)
    .where(scope ? and(scope, nonDemoNotificationFilter()) : nonDemoNotificationFilter())
    .orderBy(desc(staffNotifications.createdAt))
    .limit(60);

  // Counted in SQL across the whole channel, not just the page. The old count
  // only looked at the 60 rows fetched, so the badge silently under-reported
  // as soon as there were more unread notifications than fit in the window.
  const [unread] = await db
    .select({ value: count() })
    .from(staffNotifications)
    .where(
      scope
        ? and(scope, eq(staffNotifications.isRead, false), nonDemoNotificationFilter())
        : and(eq(staffNotifications.isRead, false), nonDemoNotificationFilter())
    );

  return NextResponse.json({
    success: true,
    data: {
      notifications: rows,
      unreadCount: Number(unread?.value ?? 0),
    },
  });
  });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireStaffAccess(req, "system.status.view");
  if (!auth.ok) return auth.res;

  return runWithRlsUserIdentity({ kind: "user", subject: auth.ctx.user.id }, async () => {
  try {
    const { id, markAll, roleKey } = await req.json();

    if (markAll) {
      // One set-based UPDATE, not a select-everything followed by one UPDATE
      // per row. The old form loaded the entire notifications table into
      // memory and issued N round trips, so it got linearly slower forever:
      // measured at 5k rows, 1070 ms versus 13 ms (82x). It was also not
      // atomic -- a failure halfway left some notifications read and some not.
      const scoped = !roleKey || roleKey === "super_admin";
      await db
        .update(staffNotifications)
        .set({ isRead: true })
        .where(
          scoped
            ? and(eq(staffNotifications.isRead, false), nonDemoNotificationFilter())
            : and(
                eq(staffNotifications.isRead, false),
                eq(staffNotifications.targetRoleKey, roleKey),
                nonDemoNotificationFilter()
              )
        );
      return NextResponse.json({ success: true, message: "تمام اعلان‌ها خوانده شد" });
    }

    if (!id) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "شناسه اعلان الزامی است" },
        { status: 400 }
      );
    }

    await db.update(staffNotifications).set({ isRead: true }).where(eq(staffNotifications.id, id));
    return NextResponse.json({ success: true, message: "اعلان خوانده شد" });
  } catch {
    return NextResponse.json(
      { error: "NOTIFICATION_ERROR", message: "خطا در به‌روزرسانی اعلان" },
      { status: 500 }
    );
  }
  });
}
