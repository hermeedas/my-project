import { NextRequest, NextResponse } from "next/server";
import { and, count, desc, eq, inArray, ne, or, sql, type SQL } from "drizzle-orm";
import { chatParticipantStateEnabled, chatPrivacyFiltersEnabled, personalArchiveStatus, visibleChatMessage, personalLatestMessage } from "../../_lib/chat-personal";
import { decodeChatCursor } from "@/core/chat-cursor";
import { db } from "@/db";
import { conversations, messages, requests, specialistProfiles, users, userBlocks, serviceContracts } from "@/db/schema";
import { isContactUnlocked } from "@/core/finance/contactUnlock";
import { CHAT_PRIVATE, chatError, chatMembership, chatNotFound, isChatId, readChatJson, withChatCaller } from "../../_lib/chat-access";
import { enforceRateLimit } from "../../_lib/rate-limit";
import { safeServiceErrorCode } from "@/core/observability/error-code";

export interface ConversationOutput {
  id: string;
  archived: boolean;
  closed: boolean;
  participantIds: string[];
  participantName: string;
  participantRole: string;
  participantAvatar: string | null;
  /** The counterpart's platform user id (for profile links / blocking). */
  counterpartUserId: string | null;
  /** The counterpart's specialist profile id (when they are a specialist). */
  counterpartProfileId: string | null;
  /** Contact is revealed once the request payment is confirmed. */
  contactUnlocked: boolean;
  /** Counterpart phone — only when contactUnlocked. */
  counterpartPhone: string | null;
  isBlocked: boolean;
  blockedByMe: boolean;
  canSend: boolean;
  lastMessagePreview: string | null;
  lastMessageAt: string | null;
  unreadCount: number;
  relatedRequestId: string | null;
  relatedBookingId: string | null;
  relatedRequestTitle: string | null;
  relatedRequestStatus: string | null;
}

/** @deprecated Use isContactUnlocked with the contract payment policy. */
export const CONTACT_UNLOCKED_STATUSES = [
  "payment_confirmed",
  "contact_unlocked",
  "service_started",
  "service_completed",
  "customer_confirmed",
  "waiting_settlement",
  "settled",
];

/** Conversations the caller belongs to, serialized to the UI contract. */
async function getConversationsForCaller(userId: string, role: string, privacy: boolean, filter?: SQL, cursor?: { at: string; id: string } | null, q = "", size = 30, archive = false) {
  // Specialist callers are identified by their user id; resolve their
  // profile id to match conversations.specialistId.
  let specialistProfileId: string | null = null;
  if (role === "specialist") {
    const [profile] = await db
      .select({ id: specialistProfiles.id })
      .from(specialistProfiles)
      .where(eq(specialistProfiles.userId, userId))
      .limit(1);
    specialistProfileId = profile?.id ?? null;
  }

  const membership = or(eq(conversations.customerId, userId), specialistProfileId ? eq(conversations.specialistId, specialistProfileId) : undefined);
  const archiveStatus = personalArchiveStatus(userId, privacy);
  const rawRows = await db
    .select({
      conversation: conversations,
      cursorAt: sql<string>`to_char(${conversations.updatedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      archived: archiveStatus,
      latest: personalLatestMessage(userId, privacy),
      requestTitle: requests.title,
      requestStatus: requests.status,
      contactUnlockRule: serviceContracts.contactUnlockRule,
      contractStatus: serviceContracts.status,
    })
    .from(conversations)
    .leftJoin(requests, eq(conversations.requestId, requests.id))
    .leftJoin(serviceContracts, and(eq(serviceContracts.requestId, requests.id),
      eq(serviceContracts.customerUserId, conversations.customerId), eq(serviceContracts.specialistId, conversations.specialistId)))
    .where(and(membership, filter,
      !filter ? sql`${archiveStatus} = ${archive}` : undefined,
      cursor ? sql`(${conversations.updatedAt}, ${conversations.id}) < (${cursor.at}::timestamptz, ${cursor.id})` : undefined,
      q ? sql`(strpos(lower(coalesce(${requests.title}, '')), lower(${q})) > 0 OR EXISTS (
        SELECT 1 FROM users u WHERE u.id = CASE WHEN ${conversations.customerId} = ${userId}
          THEN (SELECT p.user_id FROM specialist_profiles p WHERE p.id = ${conversations.specialistId})
          ELSE ${conversations.customerId} END AND strpos(lower(concat_ws(' ', u.first_name, u.last_name)), lower(${q})) > 0
      ))` : undefined,
    )).orderBy(desc(conversations.updatedAt), desc(conversations.id)).limit(size + 1);
  const convRows = rawRows.slice(0, size);
  const last = convRows.at(-1);
  const nextCursor = rawRows.length > size && last ? `${last.cursorAt}|${last.conversation.id}` : null;
  if (!convRows.length) return { data: [], nextCursor: null };

  // Unread counts for the batch (messages to the caller that are unread).
  // Unread count = messages FROM THE OTHER PARTICIPANT that the caller has
  // not read yet.
  const unreadRows = await db
    .select({ conversationId: messages.conversationId, value: count() })
    .from(messages)
    .where(and(eq(messages.isRead, false), ne(messages.senderId, userId),
      visibleChatMessage(userId, privacy),
      inArray(messages.conversationId, convRows.map((row) => row.conversation.id))))
    .groupBy(messages.conversationId);
  const unreadByConv = new Map(unreadRows.map((r) => [r.conversationId, Number(r.value)]));

  // Resolve display names + phones: customer (users by id) + specialist
  // (profile → user).
  const customerIds = [...new Set(convRows.map((r) => r.conversation.customerId).filter(Boolean))];
  const customerUsers = new Map<string, { firstName: string | null; lastName: string | null; phone: string | null }>();
  if (customerIds.length > 0) {
    const rows = await db
      .select({ id: users.id, firstName: users.firstName, lastName: users.lastName, phone: users.phone })
      .from(users)
      .where(
        inArray(users.id, customerIds.filter((id): id is string => !!id))
      );
    rows.forEach((u) => customerUsers.set(u.id, u));
  }

  const profileIds = [...new Set(convRows.map((r) => r.conversation.specialistId).filter(Boolean))];
  const specialistUsers = new Map<string, { firstName: string | null; lastName: string | null; phone: string | null; userId: string | null }>();
  if (profileIds.length > 0) {
    const rows = await db
      .select({
        profileId: specialistProfiles.id,
        firstName: users.firstName,
        lastName: users.lastName,
        phone: users.phone,
        userId: users.id,
      })
      .from(specialistProfiles)
      .innerJoin(users, eq(specialistProfiles.userId, users.id))
      .where(
        inArray(specialistProfiles.id, profileIds.filter((id): id is string => !!id))
      );
    rows.forEach((s) => specialistUsers.set(s.profileId, s));
  }

  // Block map: (blockerId, blockedId) pairs touching this caller.
  const blockedPairs = new Set<string>();
  const blockRows = await db
    .select({ blockerId: userBlocks.blockerId, blockedId: userBlocks.blockedId })
    .from(userBlocks)
    .where(or(eq(userBlocks.blockerId, userId), eq(userBlocks.blockedId, userId)));
  blockRows.forEach((b) => blockedPairs.add(`${b.blockerId}:${b.blockedId}`));

  const data = convRows.map((row): ConversationOutput => {
    const conv = row.conversation;
    const isCustomer = conv.customerId === userId;
    const specialistUser = conv.specialistId
      ? specialistUsers.get(conv.specialistId) ?? { firstName: null, lastName: null, phone: null, userId: null }
      : { firstName: null, lastName: null, phone: null, userId: null };
    const customerUser = conv.customerId
      ? customerUsers.get(conv.customerId) ?? { firstName: null, lastName: null, phone: null }
      : { firstName: null, lastName: null, phone: null };

    const counterpartUserId = isCustomer ? specialistUser.userId : conv.customerId;
    const counterpartProfileId = isCustomer ? conv.specialistId : null;

    const isBlocked = Boolean(counterpartUserId &&
      (blockedPairs.has(`${userId}:${counterpartUserId}`) || blockedPairs.has(`${counterpartUserId}:${userId}`)));
    const contactUnlocked = !isBlocked && row.contractStatus === "active" && row.contactUnlockRule !== null && isContactUnlocked({
      requestStatus: row.requestStatus, contactUnlockRule: row.contactUnlockRule,
    });
    const counterpartPhone = contactUnlocked ? (isCustomer ? specialistUser.phone : customerUser.phone) : null;

    const participantName = isCustomer
      ? `${specialistUser.firstName ?? ""} ${specialistUser.lastName ?? ""}`.trim() || "متخصص"
      : `${customerUser.firstName ?? ""} ${customerUser.lastName ?? ""}`.trim() || "مشتری";
    const participantRole = isCustomer ? "specialist" : "client";

    return {
      id: conv.id,
      archived: row.archived,
      closed: !conv.isActive || conv.status !== "active",
      participantIds: [conv.customerId ?? "", specialistUser.userId ?? ""].filter(Boolean),
      participantName,
      participantRole,
      participantAvatar: null,
      counterpartUserId,
      counterpartProfileId,
      contactUnlocked,
      counterpartPhone,
      isBlocked,
      blockedByMe: Boolean(counterpartUserId && blockedPairs.has(`${userId}:${counterpartUserId}`)),
      canSend: Boolean(counterpartUserId && !isBlocked && conv.isActive && conv.status === "active"),
      lastMessagePreview: row.latest?.preview ?? (conv.bookingId && !conv.lastMessageAt ? "گفتگوی رزرو" : privacy ? null : conv.lastMessagePreview),
      lastMessageAt: privacy ? row.latest?.at ?? null : conv.lastMessageAt?.toISOString() ?? null,
      unreadCount: unreadByConv.get(conv.id) ?? 0,
      relatedRequestId: conv.requestId,
      relatedBookingId: conv.bookingId,
      relatedRequestTitle: row.requestTitle ?? null,
      relatedRequestStatus: row.requestStatus ?? null,
    };
  });
  return { data, nextCursor };
}

export async function GET(req: NextRequest) {
  return withChatCaller(req, async (auth) => {
  const user = auth.callerUser.user;
  const limited = await enforceRateLimit(req, "chat:inbox", { max: 180, windowMs: 60_000 }, user.id);
  if (limited) return limited;
  const privacy = await chatPrivacyFiltersEnabled();
  if (req.nextUrl.searchParams.get("unread") === "1") {
    const [row] = await db.select({ unread: count() }).from(messages)
      .innerJoin(conversations, eq(messages.conversationId, conversations.id))
      .leftJoin(specialistProfiles, eq(conversations.specialistId, specialistProfiles.id))
      .where(and(eq(messages.isRead, false), ne(messages.senderId, user.id), visibleChatMessage(user.id, privacy), or(eq(conversations.customerId, user.id),
        user.role === "specialist" ? eq(specialistProfiles.userId, user.id) : undefined)));
    return NextResponse.json({ success: true, data: { unread: row?.unread ?? 0 } }, { headers: CHAT_PRIVATE });
  }
  const p = req.nextUrl.searchParams;
  const selectors = [p.get("conversation"), p.get("request"), p.get("booking"), p.get("with")];
  const before = p.get("before");
  const cursor = before ? decodeChatCursor(before) : null;
  const q = p.get("q")?.trim() ?? "";
  if (selectors.filter((x) => x !== null).length > 1 || selectors.some((x) => x !== null && !isChatId(x)) ||
      (before !== null && !cursor) || q.length > 100 || q.includes("\0")) return chatError(400, "VALIDATION_ERROR");
  const [id, requestId, bookingId, profile] = selectors;
  const selector = id ? eq(conversations.id, id) : requestId ? eq(conversations.requestId, requestId) : bookingId
    ? eq(conversations.bookingId, bookingId) : profile
      ? and(eq(conversations.customerId, user.id), eq(conversations.specialistId, profile)) : undefined;
  const result = await getConversationsForCaller(user.id, user.role, privacy, selector, selector ? null : cursor, selector ? "" : q, selector ? 1 : 30, p.get("archived") === "1");
  if (selector && !result.data.length) return chatNotFound();
  return NextResponse.json({ success: true, ...result, personalState: chatParticipantStateEnabled(), personalPrivacy: privacy }, { headers: CHAT_PRIVATE });
  });
}

export async function POST(req: NextRequest) {
  return withChatCaller(req, async (auth) => {
  const user = auth.callerUser.user;
  const body = await readChatJson(req);
  if (!body || !isChatId(body.requestId)) return chatError(400, "VALIDATION_ERROR", "شناسه درخواست الزامی است");
  const requestId: string = body.requestId;
  const limited = await enforceRateLimit(req, "chat:open", { max: 30, windowMs: 60_000 }, user.id);
  if (limited) return limited;
  try {
    return await db.transaction(async (tx) => {
      // Align with the offer selection transaction; never create using a
      // stale specialist assignment. No arbitrary profile DM can be created.
      const [request] = await tx.select().from(requests).where(eq(requests.id, requestId)).for("update");
      if (!request) return chatNotFound();
      const [specialist] = request.selectedSpecialistId ? await tx.select({ userId: specialistProfiles.userId })
        .from(specialistProfiles).where(eq(specialistProfiles.id, request.selectedSpecialistId)).limit(1) : [];
      if (request.userId !== user.id && !(user.role === "specialist" && specialist?.userId === user.id)) return chatNotFound();
      if (!request.selectedSpecialistId || !specialist) return chatError(409, "REQUEST_STATE_CONFLICT", "هنوز متخصصی انتخاب نشده است");
      if (specialist.userId === request.userId) return chatError(409, "REQUEST_STATE_CONFLICT", "طرف مقابل معتبر نیست");
      // RETURNING is intentionally avoided here: PostgreSQL applies the
      // SELECT policy to INSERT .. RETURNING as well. A second, participant-
      // scoped SELECT below preserves RLS semantics and distinguishes creates.
      const inserted = await tx.execute(sql`INSERT INTO public.conversations
        (id, request_id, customer_id, specialist_id, status, participant_ids)
        VALUES (${`conv_${requestId}`}, ${requestId}, ${request.userId}, ${request.selectedSpecialistId}, 'active',
          ${JSON.stringify([request.userId, specialist.userId])}::jsonb)
        ON CONFLICT DO NOTHING`);
      const [existing] = await tx.select({ id: conversations.id }).from(conversations)
        .where(eq(conversations.requestId, requestId)).limit(1);
      const id = existing?.id;
      if (!id || !await chatMembership(id, user, tx)) return chatNotFound();
      return NextResponse.json({ success: true, data: { id } }, { status: inserted.rowCount ? 201 : 200, headers: CHAT_PRIVATE });
    });
  } catch (error) {
    console.warn("Chat open unavailable", { code: safeServiceErrorCode(error) });
    return chatError(503, "CHAT_UNAVAILABLE", "گفتگو فعلاً در دسترس نیست");
  }
  });
}
