// ─── KARIXO CHAT QUERIES (P6) ──────────────────────────────────────────────
// TanStack hooks for the messaging UI. REST + DB remain the system of record;
// the P1 realtime transport pushes `message:new` events that simply invalidate
// these same keys (the page refetches — no double source of truth).
//
// The send mutation is optimistic but UI-only (a message is not money): the
// optimistic row is appended to the messages cache instantly, rolled back on
// failure, and replaced by the server truth on success (invalidate → refetch
// dedupes the temporary row). The pure helpers below are unit-tested in
// src/tests/query-keys.test.ts.

import { useEffect } from "react";
import { wsService } from "@/core/services/wsService";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { notificationUserKey } from "./notifications";
import { queryKeys } from "./keys";
import { apiQueryFn, apiQueryEnvelope, apiMutate } from "./apiQuery";

export interface Conversation {
  id: string;
  participantIds: string[];
  participantName: string;
  participantRole: string;
  participantAvatar: string | null;
  counterpartUserId: string | null;
  counterpartProfileId: string | null;
  contactUnlocked: boolean;
  counterpartPhone: string | null;
  isBlocked: boolean;
  archived: boolean;
  closed: boolean;
  blockedByMe: boolean;
  canSend: boolean;
  lastMessagePreview: string | null;
  lastMessageAt: string | null;
  unreadCount: number;
  relatedBookingId?: string | null;
  relatedRequestId?: string | null;
  relatedRequestTitle?: string | null;
  relatedRequestStatus?: string | null;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  content: string;
  attachmentUrl?: string | null;
  attachmentType?: string | null;
  createdAt: string;
  isRead: boolean;
  deliveredAt?: string | null;
  readAt?: string | null;
}

const isAccessError = (error: Error | null) => [401, 403, 404, 409].includes((error as (Error & { status?: number }) | null)?.status ?? 0);
const userHeaders = (userId: string | null) => userId ? { "X-Karixo-Expected-User": userId } : undefined;
const polling = { refetchInterval: 15_000, refetchIntervalInBackground: false, refetchOnReconnect: "always" as const,
  retry: (count: number, error: Error) => !isAccessError(error) && count < 1 };

export function useConversationsQuery(userId: string | null) {
  return useQuery({
    queryKey: queryKeys.conversations.forUser(userId), enabled: !!userId, ...polling,
    queryFn: ({ signal }) => apiQueryFn<Conversation[]>("/api/chat/conversations", { signal, headers: userHeaders(userId) }),
  });
}

type InboxPage = { data: Conversation[]; nextCursor: string | null; personalState: boolean; personalPrivacy: boolean };
export function useChatInbox(userId: string, search: string, archived: boolean) {
  return useInfiniteQuery({
    ...polling, queryKey: [...queryKeys.conversations.forUser(userId), "inbox", search, archived],
    initialPageParam: null as string | null,
    getNextPageParam: (last: InboxPage) => last.nextCursor,
    queryFn: ({ signal, pageParam }) => {
      const params = new URLSearchParams();
      if (search) params.set("q", search);
      if (archived) params.set("archived", "1");
      if (pageParam) params.set("before", pageParam);
      return apiQueryEnvelope<Conversation[], InboxPage>(`/api/chat/conversations?${params}`, { signal, headers: userHeaders(userId) });
    },
  });
}

export function useChatTarget(userId: string, selector: [string, string] | null) {
  return useQuery({ ...polling, enabled: !!selector,
    queryKey: [...queryKeys.conversations.forUser(userId), "target", selector],
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams(selector ? [selector] : []);
      return (await apiQueryFn<Conversation[]>(`/api/chat/conversations?${params}`, { signal, headers: userHeaders(userId) }))[0];
    },
  });
}

export function useChatUnread(userId: string | null) {
  const client = useQueryClient();
  useEffect(() => {
    if (!userId) return;
    const invalidate = () => { void client.invalidateQueries({ queryKey: queryKeys.conversations.forUser(userId) }); };
    const off = wsService.on("message:new", invalidate, userId);
    const catchUp = wsService.on("transport:subscribed", invalidate, userId);
    const disconnect = wsService.connect(userId);
    return () => { off(); catchUp(); disconnect(); };
  }, [client, userId]);
  const query = useQuery({ ...polling, refetchInterval: 30_000, enabled: !!userId,
    queryKey: [...queryKeys.conversations.forUser(userId), "unread"],
    queryFn: ({ signal }) => apiQueryFn<{ unread: number }>("/api/chat/conversations?unread=1", { signal, headers: userHeaders(userId) }),
  });
  return userId && !isAccessError(query.error) ? query.data?.unread ?? 0 : 0;
}

type MessagePage = { data: ChatMessage[]; nextCursor: string | null };
export function useMessagesQuery(conversationId: string | null, userId: string | null, search = "") {
  return useInfiniteQuery({
    queryKey: [...queryKeys.conversations.messages(conversationId ?? "", userId), search],
    enabled: !!conversationId && !!userId, ...polling,
    initialPageParam: null as string | null,
    getNextPageParam: (last: MessagePage) => last.nextCursor,
    queryFn: async ({ signal, pageParam }): Promise<MessagePage> => {
      const params = new URLSearchParams({ conversationId: conversationId ?? "" });
      if (search) params.set("q", search);
      if (pageParam) params.set("before", pageParam);
      return apiQueryEnvelope<ChatMessage[], MessagePage>(`/api/chat/messages?${params}`, { signal, headers: userHeaders(userId) });
    },
  });
}

export function useDeliveredMessagesMutation(userId: string) {
  return useMutation({
    mutationFn: ({ conversationId, messageIds }: { conversationId: string; messageIds: string[] }) => apiMutate("/api/chat/messages", {
      method: "PATCH", headers: userHeaders(userId), body: { conversationId, messageIds, action: "delivered" },
    }),
  });
}

export function useReadMessagesMutation(userId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ conversationId, messageIds }: { conversationId: string; messageIds: string[] }) => apiMutate<{ updated: number }>("/api/chat/messages", {
      method: "PATCH", headers: userHeaders(userId), body: { conversationId, messageIds },
    }),
    onSuccess: (result, { conversationId, messageIds }) => {
      const ids = new Set(messageIds);
      client.setQueryData<InfiniteData<MessagePage>>([...queryKeys.conversations.messages(conversationId, userId), ""], (previous) => previous && ({
        ...previous, pages: previous.pages.map((page) => ({ ...page, data: page.data.map((message) => ids.has(message.id) ? { ...message, isRead: true } : message) })),
      }));
      if (result.data?.updated) {
        void client.invalidateQueries({ queryKey: queryKeys.conversations.forUser(userId) });
        void client.invalidateQueries({ queryKey: notificationUserKey(userId) });
      }
    },
  });
}

// ── Pure optimistic helpers (unit-tested) ──────────────────────────────────

export function buildOptimisticMessage(
  input: { conversationId: string; content: string; attachment?: { id: string; type: string } },
  senderId: string | null
): ChatMessage {
  return {
    id: `tmp_${crypto.randomUUID()}`,
    senderId: senderId || "unknown",
    content: input.content,
    attachmentUrl: null,
    attachmentType: input.attachment?.type ?? null,
    createdAt: new Date().toISOString(),
    isRead: false,
  };
}

export function appendOptimisticMessage(list: ChatMessage[], message: ChatMessage): ChatMessage[] {
  return [...list, message];
}

export function removeOptimisticMessage(list: ChatMessage[], tmpId: string): ChatMessage[] {
  return list.filter((m) => m.id !== tmpId);
}

// ── Send mutation (optimistic append + rollback + invalidate) ──────────────

export interface SendMessageInput {
  conversationId: string;
  clientMessageId?: string;
  content: string;
  attachment?: { id: string; type: string };
}

export interface SendMessageResult {
  id: string;
  createdAt: string;
  warning?: string;
}

export function useSendMessageMutation(currentUserId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: SendMessageInput): Promise<SendMessageResult> => {
      const envelope = await apiMutate<SendMessageResult>("/api/chat/messages", {
        method: "POST",
        body: {
          conversationId: input.conversationId,
          expectedSenderId: currentUserId,
          clientMessageId: input.clientMessageId,
          content: input.content,
          ...(input.attachment
            ? {
                attachmentFileId: input.attachment.id,
              }
            : {}),
        },
      });
      if (!envelope.data?.id) throw new Error("ارسال پیام تأیید نشد");
      return envelope.data;
    },
    onMutate: async (input) => {
      const key = [...queryKeys.conversations.messages(input.conversationId, currentUserId), ""];
      await queryClient.cancelQueries({ queryKey: key, exact: true });
      const optimistic = buildOptimisticMessage(input, currentUserId);
      queryClient.setQueryData<InfiniteData<MessagePage>>(key, (previous) => previous?.pages.length ? {
        ...previous, pages: [{ ...previous.pages[0], data: appendOptimisticMessage(previous.pages[0].data, optimistic) }, ...previous.pages.slice(1)],
      } : previous);
      return { tmpId: optimistic.id };
    },
    onError: (_err, input, context) => {
      if (!context) return;
      const key = [...queryKeys.conversations.messages(input.conversationId, currentUserId), ""];
      queryClient.setQueryData<InfiniteData<MessagePage>>(key, (previous) => previous && ({
        ...previous, pages: previous.pages.map((page) => ({ ...page, data: removeOptimisticMessage(page.data, context.tmpId) })),
      }));
    },
    onSettled: (_data, _error, input) => {
      // Server truth wins: refetch the thread + the conversation list.
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversations.forUser(currentUserId) });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.conversations.messages(input.conversationId, currentUserId),
      });
    },
  });
}
