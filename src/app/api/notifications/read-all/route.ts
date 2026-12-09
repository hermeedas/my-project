import { NextRequest, NextResponse } from "next/server";
import { CHAT_PRIVATE, withChatCaller } from "../../_lib/chat-access";
import { markAllNotificationsRead } from "../../_lib/notify";

export async function PATCH(req: NextRequest) {
  return withChatCaller(req, async (auth) => {
    await markAllNotificationsRead(auth.callerUser.user.id);
    return NextResponse.json({ success: true, message: "تمام اعلان‌ها خوانده شدند" }, { headers: CHAT_PRIVATE });
  });
}
