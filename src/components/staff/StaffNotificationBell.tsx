"use client";

import { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import { Bell, CheckCheck, AlertTriangle, Info, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { showToast } from "@/components/ui/Toast";
import { formatRelativeTime } from "@/core/utils/jalali";

interface StaffNotification {
  id: string;
  category: string;
  severity: "info" | "warning" | "error";
  title: string;
  body: string | null;
  link: string | null;
  isRead: boolean;
  createdAt: string;
}

const severityMeta: Record<string, { icon: React.ReactNode; color: string }> = {
  info: { icon: <Info size={15} />, color: "text-accent" },
  warning: { icon: <AlertTriangle size={15} />, color: "text-warning" },
  error: { icon: <XCircle size={15} />, color: "text-danger" },
};

/** Role-scoped internal notification centre for staff panels. */
export function StaffNotificationBell({ roleKey }: { roleKey: string }) {
  const [items, setItems] = useState<StaffNotification[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(true);

  const fetchNotifications = useCallback(async () => {
    const res = await fetch(`/api/staff/notifications?role=${roleKey}`, { cache: "no-store" });
    return res.json();
  }, [roleKey]);

  useEffect(() => {
    let active = true;
    // Poll once on mount, then every 60s. State updates happen only inside
    // async callbacks and are guarded against unmounted writes.
    const poll = async () => {
      try {
        const data = await fetchNotifications();
        if (active && data.success) setItems(data.data.notifications);
      } catch {
        /* non-blocking */
      } finally {
        if (active) setLoading(false);
      }
    };
    poll();
    const timer = setInterval(poll, 60000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [fetchNotifications]);

  const unread = items.filter((n) => !n.isRead).length;

  const markAll = async () => {
    await fetch("/api/staff/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ markAll: true, roleKey }),
    });
    setItems((prev) => prev.map((n) => ({ ...n, isRead: true })));
    showToast("success", "تمام اعلان‌ها خوانده شد");
  };

  const markOne = async (id: string) => {
    await fetch("/api/staff/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    });
    setItems((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
  };

  return (
    <div className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        aria-label="اعلان‌های کارکنان"
        className="relative p-2 rounded-xl text-text-secondary hover:text-text hover:bg-surface transition-colors"
      >
        <Bell size={18} />
        {unread > 0 && (
          <span className="absolute -top-0.5 -left-0.5 min-w-[16px] h-4 px-1 rounded-full bg-danger-strong text-[9px] font-bold text-white flex items-center justify-center">
            {unread > 9 ? "۹+" : unread.toLocaleString("fa-IR")}
          </span>
        )}
      </button>

      {open && (
        <>
          <button
            type="button"
            aria-label="بستن اعلان‌ها"
            tabIndex={-1}
            className="fixed inset-0 z-30 cursor-default"
            onClick={() => setOpen(false)}
          />
          <div className="absolute left-0 top-full mt-2 w-80 bg-surface border border-border rounded-2xl shadow-2xl z-40 overflow-hidden animate-fade-in">
            <div className="flex items-center justify-between px-4 py-3 border-b border-border">
              <span className="text-sm font-bold">اعلان‌های داخلی</span>
              {unread > 0 && (
                <button onClick={markAll} className="text-[10px] text-accent hover:underline flex items-center gap-1">
                  <CheckCheck size={12} />
                  خواندن همه
                </button>
              )}
            </div>

            <div className="max-h-80 overflow-y-auto">
              {loading ? (
                <div className="p-6 text-center text-xs text-text-muted">در حال بارگذاری...</div>
              ) : items.length === 0 ? (
                <div className="p-6 text-center text-xs text-text-muted">اعلانی برای نقش شما نیست</div>
              ) : (
                items.map((n) => {
                  const meta = severityMeta[n.severity] || severityMeta.info;
                  const inner = (
                    <div
                      className={`flex items-start gap-3 px-4 py-3 border-b border-border last:border-0 transition-colors ${
                        n.isRead ? "hover:bg-[#1c1c1f]" : "bg-accent/5 hover:bg-accent/10"
                      }`}
                    >
                      <span className={`shrink-0 mt-0.5 ${meta.color}`}>{meta.icon}</span>
                      <div className="flex-1 min-w-0">
                        <div className="text-xs font-bold flex items-center gap-1.5">
                          {n.title}
                          {!n.isRead && <span className="w-1.5 h-1.5 rounded-full bg-accent" />}
                        </div>
                        {n.body && <p className="text-[11px] text-text-secondary mt-0.5 leading-relaxed">{n.body}</p>}
                        <div className="text-[9px] text-text-faint mt-1">{formatRelativeTime(n.createdAt)}</div>
                      </div>
                    </div>
                  );
                  // Click target lives on the wrapper so it is a real
                  // control; a <button> may not be nested inside a <Link>.
                  return n.link ? (
                    <Link
                      key={n.id}
                      href={n.link as never}
                      className="block cursor-pointer"
                      onClick={() => {
                        if (!n.isRead) markOne(n.id);
                        setOpen(false);
                      }}
                    >
                      {inner}
                    </Link>
                  ) : n.isRead ? (
                    <div key={n.id}>{inner}</div>
                  ) : (
                    <button
                      key={n.id}
                      type="button"
                      className="block w-full text-right cursor-pointer"
                      aria-label={`علامت‌گذاری به عنوان خوانده‌شده: ${n.title}`}
                      onClick={() => markOne(n.id)}
                    >
                      {inner}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
