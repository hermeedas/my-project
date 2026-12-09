import { NextRequest, NextResponse } from "next/server";
import { and, count, eq } from "drizzle-orm";
import { db } from "@/db";
import { notifications } from "@/db/schema";
import { CHAT_PRIVATE, withChatCaller } from "../_lib/chat-access";
import { getUserNotifications } from "../_lib/notify";

export async function GET(req: NextRequest) {
  return withChatCaller(req, async (auth) => {
    const userId = auth.callerUser.user.id;
    if (req.nextUrl.searchParams.get("unread") === "1") {
      const [row] = await db.select({ unread: count() }).from(notifications)
        .where(and(eq(notifications.userId, userId), eq(notifications.isRead, false)));
      return NextResponse.json({ success: true, data: { unread: row?.unread ?? 0 } }, { headers: CHAT_PRIVATE });
    }
    return NextResponse.json({ success: true, data: await getUserNotifications(userId) }, { headers: CHAT_PRIVATE });
  });
}
