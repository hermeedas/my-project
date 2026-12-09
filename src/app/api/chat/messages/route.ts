import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, getTableColumns, inArray, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { bookings, chatSecurityLogs, conversations, messages, notifications, requests, userActivityLogs } from "@/db/schema";
import { chatAttachmentPath, resolveChatFile } from "../../_lib/chat-attachments";
import { accessUrlForFile } from "../../_lib/files";
import { enforceRateLimit } from "../../_lib/rate-limit";
import { CHAT_PRIVATE, chatBlockExists, chatError, chatMembership, chatNotFound, isChatId, lockChatPair, readChatJson, withChatCaller } from "../../_lib/chat-access";
import { chatParticipantStateEnabled, chatPrivacyFiltersEnabled, visibleChatMessage } from "../../_lib/chat-personal";
import { isUuid } from "@/core/validation/identifiers";
import { safeServiceErrorCode } from "@/core/observability/error-code";
import { createNotification } from "../../_lib/notify";
import { detectCircumvention, isConversationBeforeContract } from "@/core/booking/antiCircumvention";

const PAGE_SIZE = 50;
const CHAT_WRITE = { max: 60, windowMs: 60_000 };
const isoUtc = (value: unknown) => sql<string>`to_char(${value} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const messageColumns = () => ({ ...getTableColumns(messages),
  sent: isoUtc(messages.createdAt), read: isoUtc(messages.readAt).mapWith((value) => value as string | null),
  delivered: chatParticipantStateEnabled() ? isoUtc(sql`messages.delivered_at`).mapWith((value) => value as string | null) : sql<null>`null`,
});
function serialize(m: typeof messages.$inferSelect & { sent: string; read: string | null; delivered: string | null }) {
  return {
    id: m.id, deliveredAt: m.delivered, senderId: m.senderId, content: m.content ?? "",
    attachmentUrl: m.attachmentUrl ? chatAttachmentPath(m.id) : null,
    attachmentType: m.attachmentType, createdAt: m.sent, isRead: m.isRead, readAt: m.read,
  };
}
function json(data: unknown, extra?: object) {
  return NextResponse.json({ success: true, data, ...extra }, { headers: CHAT_PRIVATE });
}
function invalid() { return chatError(400, "VALIDATION_ERROR", "اطلاعات پیام معتبر نیست"); }

export async function GET(req: NextRequest) {
  return withChatCaller(req, async (auth) => {
  const { searchParams } = new URL(req.url);
  const conversationId = searchParams.get("conversationId");
  const before = searchParams.get("before");
  const q = searchParams.get("q")?.trim() || "";
  if (!isChatId(conversationId) || (before !== null && !isUuid(before)) || q.length > 100 || q.includes("\0")) return invalid();
  const limited = await enforceRateLimit(req, "chat:history", { max: 120, windowMs: 60_000 }, auth.callerUser.user.id);
  if (limited) return limited;
  if (!await chatMembership(conversationId, auth.callerUser.user)) return chatNotFound();
  const privacy = await chatPrivacyFiltersEnabled();
  if (before) {
    const [cursor] = await db.select({ id: messages.id }).from(messages)
      .where(and(eq(messages.id, before), eq(messages.conversationId, conversationId))).limit(1);
    if (!cursor) return chatError(400, "INVALID_CURSOR", "صفحهٔ گفتگو را دوباره بارگذاری کنید");
  }
  // PostgreSQL retains the full timestamp precision; a JS Date cursor would
  // skip rows within the same millisecond. Search is a literal substring.
  const rows = await db.select(messageColumns()).from(messages).where(and(
    eq(messages.conversationId, conversationId),
    visibleChatMessage(auth.callerUser.user.id, privacy),
    before ? sql`(${messages.createdAt}, ${messages.id}) < (select created_at, id from messages where id = ${before} and conversation_id = ${conversationId})` : undefined,
    q ? sql`strpos(lower(${messages.content}), lower(${q})) > 0` : undefined,
  )).orderBy(desc(messages.createdAt), desc(messages.id)).limit(PAGE_SIZE + 1);
  const page = rows.slice(0, PAGE_SIZE);
  return json(page.map(serialize).reverse(), { nextCursor: rows.length > PAGE_SIZE ? page.at(-1)?.id : null });
  });
}

/** Mark only displayed incoming messages; listing and searching are read-only. */
export async function PATCH(req: NextRequest) {
  return withChatCaller(req, async (auth) => {
  const user = auth.callerUser.user;
  const body = await readChatJson(req);
  if (!body || !isChatId(body.conversationId) || !Array.isArray(body.messageIds) ||
      body.messageIds.length < 1 || body.messageIds.length > PAGE_SIZE || !body.messageIds.every(isUuid)) return invalid();
  if (body.action !== undefined && body.action !== "delivered") return invalid();
  const deliveryOnly = body.action === "delivered";
  const receiptsEnabled = chatParticipantStateEnabled();
  if (deliveryOnly && !receiptsEnabled) return chatError(503, "DELIVERY_DISABLED");
  const { conversationId } = body as { conversationId: string };
  const ids = [...new Set<string>(body.messageIds.map((id: string) => id.toLowerCase()))];
  const member = await chatMembership(conversationId, user);
  if (!member) return chatNotFound();
  const limited = await enforceRateLimit(req, deliveryOnly ? "chat:deliver" : "chat:read", CHAT_WRITE, user.id);
  if (limited) return limited;
  const privacy = await chatPrivacyFiltersEnabled();
  const updated = await db.transaction(async (tx) => {
    if (member.counterpart) await lockChatPair(tx, user.id, member.counterpart);
    if ((await chatMembership(conversationId, user, tx))?.counterpart !== member.counterpart) return null;
    const where = and(eq(messages.conversationId, conversationId), ne(messages.senderId, user.id), visibleChatMessage(user.id, privacy), inArray(messages.id, ids));
    if (receiptsEnabled) {
      const delivery = await tx.execute(sql`update messages set delivered_at = greatest(clock_timestamp(), created_at)
        where ${where} and delivered_at is null`);
      if (deliveryOnly) return delivery.rowCount ?? 0;
    }
    const now = sql`clock_timestamp()`;
    const incoming = await tx.update(messages).set({ isRead: true, readAt: now })
      .where(and(where, eq(messages.isRead, false))).returning({ id: messages.id });
    if (incoming.length) await tx.update(notifications).set({ isRead: true, readAt: now }).where(and(
      eq(notifications.userId, user.id), eq(notifications.type, "chat"), eq(notifications.isRead, false),
      inArray(sql<string>`${notifications.metadata}->>'messageId'`, incoming.map(({ id }) => id)),
    ));
    return incoming.length;
  });
  return updated === null ? chatNotFound() : json({ updated });
  });
}

export async function POST(req: NextRequest) {
  return withChatCaller(req, async (auth) => {
  const user = auth.callerUser.user;
  const body = await readChatJson(req);
  if (!body || !isChatId(body.conversationId) || (body.content != null && typeof body.content !== "string") ||
      (body.clientMessageId != null && !isUuid(body.clientMessageId))) return invalid();
  if (body.expectedSenderId != null && body.expectedSenderId !== user.id) {
    return chatError(409, "SESSION_CHANGED", "نشست کاربر تغییر کرده است");
  }
  const content = (body.content ?? "").trim() as string;
  const { conversationId, clientMessageId, attachmentFileId, attachmentUrl: legacyUrl } = body;
  if (content.length > 2000 || content.includes("\0") || (!content && !attachmentFileId && !legacyUrl)) return invalid();
  const member = await chatMembership(conversationId, user);
  if (!member) return chatNotFound();
  const limited = await enforceRateLimit(req, "chat:send", CHAT_WRITE, user.id);
  if (limited) return limited;
  let attachmentUrl: string | null = null;
  let attachmentType: string | null = null;
  if (attachmentFileId != null || legacyUrl != null || body.attachmentType != null) {
    const file = isUuid(attachmentFileId) && legacyUrl == null
      ? await resolveChatFile(user.id, attachmentFileId)
      : attachmentFileId == null && typeof legacyUrl === "string" && legacyUrl.length <= 500
        ? await resolveChatFile(user.id, null, legacyUrl) : null;
    if (!file || file.visibility !== "private") return chatError(400, "INVALID_ATTACHMENT", "پیوست مجاز نیست");
    attachmentUrl = accessUrlForFile(file.id);
    attachmentType = file.contentType;
  }
  try {
    return await db.transaction(async (tx) => {
      const { counterpart } = member;
      if (!counterpart || counterpart === user.id) return chatError(409, "CONVERSATION_INACTIVE", "طرف مقابل گفتگو در دسترس نیست");
      await lockChatPair(tx, user.id, counterpart);
      const current = await chatMembership(conversationId, user, tx);
      if (!current || current.counterpart !== counterpart) return chatNotFound();
      const conv = current.conversation;
      const conflict = () => chatError(409, "MESSAGE_CONFLICT", "شناسهٔ ارسال قبلاً استفاده شده است");
      if (clientMessageId) {
        const [existing] = await tx.select(messageColumns()).from(messages).where(eq(messages.id, clientMessageId)).limit(1);
        if (existing) {
          if (existing.conversationId !== conv.id || existing.senderId !== user.id ||
              (existing.content ?? "") !== content || existing.attachmentUrl !== attachmentUrl) return conflict();
          const [visible] = await tx.select({ id: messages.id }).from(messages).where(and(eq(messages.id, existing.id), visibleChatMessage(user.id, await chatPrivacyFiltersEnabled(tx))));
          return visible ? json(serialize(existing)) : chatNotFound();
        }
      }
      if (!conv.isActive || conv.status !== "active") return chatError(409, "CONVERSATION_INACTIVE", "این گفتگو بسته است");
      if (await chatBlockExists(tx, user.id, counterpart)) return chatError(403, "CONVERSATION_BLOCKED", "این گفتگو مسدود است و امکان ارسال پیام وجود ندارد");
      const [request] = conv.requestId ? await tx.select({ status: requests.status }).from(requests).where(eq(requests.id, conv.requestId)).limit(1) : [];
      const [booking] = conv.bookingId ? await tx.select({ status: bookings.status }).from(bookings).where(eq(bookings.id, conv.bookingId)).limit(1) : [];
      const before = isConversationBeforeContract(request?.status, booking?.status);
      const check = detectCircumvention(content, before);
      const [message] = await tx.insert(messages).values({
        ...(clientMessageId ? { id: clientMessageId } : {}), conversationId, senderId: user.id,
        content, messageType: attachmentUrl ? "attachment" : "text", attachmentUrl, attachmentType, createdAt: sql`greatest(clock_timestamp(), (select max(created_at) + interval '1 microsecond' from messages where conversation_id = ${conversationId}))`,
      }).onConflictDoNothing({ target: messages.id }).returning(messageColumns());
      if (!message) return conflict();
      const preview = attachmentUrl ? (attachmentType?.startsWith("image/") ? "[تصویر]" : "[فایل]") : content.slice(0, 120);
      await tx.update(conversations).set({ lastMessagePreview: preview, lastMessageAt: sql`(select created_at from messages where id = ${message.id})`, updatedAt: sql`clock_timestamp()` }).where(eq(conversations.id, conv.id));
      // Inbox and message commit together; notifications never export message text.
      await createNotification({ userId: counterpart, actorUserId: user.id, operation: "chat_message",
        type: "chat", title: "پیام جدید دارید", link: `/chat?conversation=${encodeURIComponent(conv.id)}`,
        metadata: { messageId: message.id } }, tx);
      await tx.transaction(async (logging) => {
        await logging.insert(userActivityLogs).values({ userId: user.id, action: "message_sent",
          entityType: "conversation", entityId: conversationId, metadata: { attachment: Boolean(attachmentUrl) } });
        if (check.detected) await logging.insert(chatSecurityLogs).values({ conversationId, requestId: conv.requestId, bookingId: conv.bookingId,
          senderId: user.id, messageContent: "[redacted]", detectedType: check.type, detectedValue: null,
          riskLevel: check.riskLevel, actionTaken: "flag", isBeforeContract: before });
      }).catch((error: unknown) => console.warn("Chat audit metadata unavailable", { code: safeServiceErrorCode(error) }));
      return json({ ...serialize(message), ...(check.shouldWarn ? { warning: check.messageFa } : {}) });
    });
  } catch (error) {
    console.warn("Chat send unavailable", { code: safeServiceErrorCode(error) });
    return chatError(503, "MESSAGE_ERROR", "ارسال پیام تأیید نشد؛ دوباره تلاش کنید");
  }
  });
}
