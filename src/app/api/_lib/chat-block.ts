import { and, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { userBlocks } from "@/db/schema";
import { CHAT_PRIVATE, chatError, chatMembership, chatNotFound, isChatId, lockChatPair, readChatJson, requireChatCaller } from "./chat-access";
import { logActivity } from "./activity";
import { enforceRateLimit } from "./rate-limit";

export async function changeChatBlock(req: NextRequest, block: boolean) {
  const auth = await requireChatCaller(req);
  if (!auth.ok) return auth.res;
  const user = auth.callerUser.user;
  const body = await readChatJson(req);
  if (!body || !isChatId(body.conversationId)) return chatError(400, "VALIDATION_ERROR", "شناسه گفتگو الزامی است");
  const conversationId: string = body.conversationId;
  const member = await chatMembership(conversationId, user);
  if (!member) return chatNotFound();
  const counterpart = member.counterpart;
  if (!counterpart || user.id === counterpart) return chatError(409, "CONVERSATION_INACTIVE", "طرف مقابل گفتگو در دسترس نیست");
  const limit = await enforceRateLimit(req, "chat:block", { max: 20, windowMs: 60_000 }, user.id);
  if (limit) return limit;
  const reason = typeof body.reason === "string" ? body.reason.replaceAll("\0", "").trim().slice(0, 200) || null : null;
  const result = await db.transaction(async (tx) => {
    await lockChatPair(tx, user.id, counterpart);
    if ((await chatMembership(conversationId, user, tx))?.counterpart !== counterpart) return null;
    if (block) return tx.insert(userBlocks).values({ blockerId: user.id, blockedId: counterpart, conversationId, reason })
      .onConflictDoNothing().returning({ id: userBlocks.id });
    return tx.delete(userBlocks).where(and(eq(userBlocks.blockerId, user.id), eq(userBlocks.blockedId, counterpart)))
      .returning({ id: userBlocks.id });
  });
  if (!result) return chatNotFound();
  if (result.length) await logActivity({ userId: user.id, action: block ? "user_blocked" : "user_unblocked",
    entityType: "conversation", entityId: conversationId, metadata: { blockedUserId: counterpart } });
  return NextResponse.json({ success: true, message: block ? "کاربر مسدود شد" : "مسدودیت شما برداشته شد", data: { conversationId } }, { headers: CHAT_PRIVATE });
}
