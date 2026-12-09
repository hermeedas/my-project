import { useEffect, type RefObject } from "react";
import { useDeliveredMessagesMutation, useReadMessagesMutation } from "./queries/chat";

/** An open tab is not proof of reading; observe only visible incoming bubbles. */
export function useChatReadReceipts(userId: string, conversationId: string | null,
  viewport: RefObject<HTMLDivElement | null>, enabled: boolean, renderVersion: unknown) {
  const { mutate } = useReadMessagesMutation(userId);
  useEffect(() => {
    const root = viewport.current;
    if (!root || !enabled || !conversationId || typeof IntersectionObserver === "undefined") return;
    const visible = new Map<Element, string>();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      if (document.visibilityState !== "visible" || !document.hasFocus()) return;
      const ids = [...new Set(visible.values())];
      for (let i = 0; i < ids.length; i += 50) mutate({ conversationId, messageIds: ids.slice(i, i + 50) });
    };
    const schedule = () => { clearTimeout(timeout); timeout = setTimeout(flush, 450); };
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const id = (entry.target as HTMLElement).dataset.unreadMessage;
        if (entry.isIntersecting && entry.intersectionRatio >= 0.4 && id) visible.set(entry.target, id);
        else visible.delete(entry.target);
      }
      schedule();
    }, { root, threshold: 0.4 });
    root.querySelectorAll("[data-unread-message]").forEach((bubble) => observer.observe(bubble));
    window.addEventListener("focus", schedule);
    document.addEventListener("visibilitychange", schedule);
    return () => {
      clearTimeout(timeout);
      observer.disconnect();
      window.removeEventListener("focus", schedule);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [conversationId, enabled, mutate, renderVersion, viewport]);
}

/** After REST history reaches the recipient app, acknowledge receipt separately from viewing. */
export function useChatDeliveryReceipts(userId: string, conversationId: string | null, enabled: boolean,
  pages: { pages: { data: { id: string; senderId: string; deliveredAt?: string | null; isRead: boolean }[] }[] } | undefined) {
  const { mutate } = useDeliveredMessagesMutation(userId);
  useEffect(() => {
    if (!enabled || !conversationId || !pages) return;
    const pending = [...new Set(pages.pages.flatMap(({ data }) => data.filter((msg) => msg.senderId !== userId && !msg.deliveredAt && !msg.isRead).map((msg) => msg.id)))];
    for (let i = 0; i < pending.length; i += 50) mutate({ conversationId, messageIds: pending.slice(i, i + 50) });
  }, [conversationId, enabled, mutate, pages, userId]);
}
