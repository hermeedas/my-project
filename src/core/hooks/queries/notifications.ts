import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "./keys";
import { apiQueryFn, apiMutate } from "./apiQuery";
import { useCurrentUser } from "@/core/hooks/useCurrentUser";
import { wsService } from "@/core/services/wsService";

export interface Notification {
  id: string;
  type: string;
  title: string;
  body?: string;
  link?: string;
  isRead: boolean;
  createdAt: string;
}

export const notificationUserKey = (userId: string | null) => [...queryKeys.notifications.all, { userId }] as const;
const scoped = (userId: string | null) => userId ? { "X-Karixo-Expected-User": userId } : undefined;
const unavailable = (error: Error | null) => [401, 403, 409].includes((error as (Error & { status?: number }) | null)?.status ?? 0);
const options = { refetchInterval: 30_000, refetchIntervalInBackground: false, refetchOnWindowFocus: true };

export function useUnreadNotifications(userId: string | null) {
  const client = useQueryClient();
  useEffect(() => {
    if (!userId) return;
    const invalidate = () => { void client.invalidateQueries({ queryKey: notificationUserKey(userId) }); };
    const off = wsService.on("notification:new", invalidate, userId);
    const catchUp = wsService.on("transport:subscribed", invalidate, userId);
    const release = wsService.connect(userId);
    return () => { off(); catchUp(); release(); };
  }, [client, userId]);
  const query = useQuery({ ...options, enabled: !!userId, queryKey: [...notificationUserKey(userId), "unread"],
    queryFn: ({ signal }) => apiQueryFn<{ unread: number }>("/api/notifications?unread=1", { signal, headers: scoped(userId) }) });
  return userId && !unavailable(query.error) ? query.data?.unread ?? 0 : 0;
}

export function useNotificationsQuery() {
  const userId = useCurrentUser().user?.id ?? null;
  const query = useQuery({ ...options, enabled: !!userId, queryKey: notificationUserKey(userId),
    queryFn: ({ signal }) => apiQueryFn<Notification[]>("/api/notifications", { signal, headers: scoped(userId) }) });
  return { ...query, data: userId && !unavailable(query.error) ? query.data : undefined };
}

function useNotificationRead(all: boolean) {
  const userId = useCurrentUser().user?.id ?? null;
  const client = useQueryClient();
  const key = notificationUserKey(userId);
  return useMutation({
    mutationFn: (id?: string) => {
      if (!userId || (!all && !id)) throw new Error("نشست در دسترس نیست");
      return apiMutate(all ? "/api/notifications/read-all" : `/api/notifications/${encodeURIComponent(id!)}/read`, {
        method: "PATCH", headers: scoped(userId),
      });
    },
    // Apply acknowledged reads only; rolling back a whole optimistic snapshot
    // can overwrite another read that succeeded while the first was in flight.
    onSuccess: (_result, id) => {
      if (!userId) return;
      client.setQueryData<Notification[]>(key, (rows) => rows?.map((row) => all || row.id === id ? { ...row, isRead: true } : row));
    },
    onSettled: () => { void client.invalidateQueries({ queryKey: key }); },
  });
}

export function useMarkNotificationReadMutation() { return useNotificationRead(false); }
export function useMarkAllNotificationsReadMutation() { return useNotificationRead(true); }
