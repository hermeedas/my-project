// ─── KARIXO NOTIFICATION SERVICE ──────────────────────────────────────────

import { apiService } from "./apiService";

export interface Notification {
  id: string;
  type: "info" | "success" | "warning" | "error" | "chat" | "payment" | "verification" | "request" | "offer" | "system";
  title: string;
  body?: string;
  link?: string;
  isRead: boolean;
  createdAt: string;
}

type NotificationCallback = (notifications: Notification[]) => void;

/**
 * Normalizes every possible API response shape into a plain array:
 *   - array                       → as-is
 *   - { notifications: [...] }    → .notifications
 *   - { data: [...] }             → .data
 *   - { data: { notifications } } → nested
 *   - null / undefined / invalid  → []
 * The service layer never crashes on a non-array response.
 */
export function normalizeNotifications(payload: unknown): Notification[] {
  if (Array.isArray(payload)) return payload as Notification[];
  if (payload && typeof payload === "object") {
    const obj = payload as Record<string, unknown>;
    if (Array.isArray(obj.notifications)) return obj.notifications as Notification[];
    if (Array.isArray(obj.data)) return obj.data as Notification[];
    if (obj.data && typeof obj.data === "object") {
      const inner = obj.data as Record<string, unknown>;
      if (Array.isArray(inner.notifications)) return inner.notifications as Notification[];
    }
  }
  return [];
}

class NotificationService {
  private notifications: Notification[] = [];
  private unreadCount = 0;
  private listeners: NotificationCallback[] = [];
  private pollInterval: ReturnType<typeof setInterval> | null = null;

  subscribe(callback: NotificationCallback): () => void {
    this.listeners.push(callback);
    callback([...this.notifications]);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== callback);
    };
  }

  private notify() {
    this.unreadCount = this.notifications.filter((n) => !n.isRead).length;
    this.listeners.forEach((cb) => cb([...this.notifications]));
  }

  getUnreadCount(): number {
    return this.unreadCount;
  }

  async fetchNotifications(): Promise<void> {
    try {
      const res = await apiService.get<Notification[]>("/notifications");
      if (res.success) {
        this.notifications = normalizeNotifications(res.data);
        this.notify();
      }
    } catch {
      // Network/parse failures are non-fatal: keep the previous snapshot.
    }
  }

  async markAsRead(notificationId: string): Promise<void> {
    await apiService.patch(`/notifications/${notificationId}/read`);
    const notif = this.notifications.find((n) => n.id === notificationId);
    if (notif) {
      notif.isRead = true;
      this.notify();
    }
  }

  async markAllAsRead(): Promise<void> {
    await apiService.patch("/notifications/read-all");
    this.notifications.forEach((n) => (n.isRead = true));
    this.notify();
  }

  addLocal(notification: Omit<Notification, "id" | "isRead" | "createdAt">) {
    const newNotif: Notification = {
      ...notification,
      id: `local_${Date.now()}`,
      isRead: false,
      createdAt: new Date().toISOString(),
    };
    this.notifications.unshift(newNotif);
    this.notify();
  }

  startPolling(intervalMs = 30000) {
    this.stopPolling();
    this.pollInterval = setInterval(() => this.fetchNotifications(), intervalMs);
  }

  stopPolling() {
    if (this.pollInterval) {
      clearInterval(this.pollInterval);
      this.pollInterval = null;
    }
  }
}

export const notificationService = new NotificationService();
