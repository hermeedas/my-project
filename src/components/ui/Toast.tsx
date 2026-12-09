"use client";

import { useEffect, useState, useCallback } from "react";
import * as ToastPrimitive from "@radix-ui/react-toast";
import { CheckCircle, XCircle, AlertTriangle, Info, X } from "lucide-react";

type ToastType = "success" | "error" | "warning" | "info";

interface ToastData {
  id: string;
  type: ToastType;
  message: string;
  duration?: number;
}

// Registry of mounted ToastContainers. Historically this was a single
// nullable function — but several pages render their own <ToastContainer />
// in addition to the root layout's. When such a page unmounted it nulled the
// shared handler, and every later showToast() call was silently swallowed
// (the login page showed "no reaction" on errors because of this).
// A registration stack keeps the newest mounted container active and falls
// back to the previous one when it unmounts.
type AddToast = (toast: Omit<ToastData, "id">) => void;
const toastHandlers: AddToast[] = [];

export function createToastId() {
  return `toast_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

export function showToast(type: ToastType, message: string, duration = 4000) {
  const handler = toastHandlers[toastHandlers.length - 1];
  handler?.({ type, message, duration });
}

const icons: Record<ToastType, typeof CheckCircle> = {
  success: CheckCircle,
  error: XCircle,
  warning: AlertTriangle,
  info: Info,
};

const colors: Record<ToastType, string> = {
  success: "border-success/40 bg-success/10",
  error: "border-danger/40 bg-danger/10",
  warning: "border-warning/40 bg-warning/10",
  info: "border-accent/40 bg-accent/10",
};

const iconColors: Record<ToastType, string> = {
  success: "text-success",
  error: "text-danger",
  warning: "text-warning",
  info: "text-accent",
};

export function ToastContainer() {
  const [toasts, setToasts] = useState<ToastData[]>([]);

  const addToast = useCallback((toast: Omit<ToastData, "id">) => {
    const id = createToastId();
    setToasts((prev) => [...prev, { ...toast, id }]);
  }, []);

  useEffect(() => {
    toastHandlers.push(addToast);
    return () => {
      const idx = toastHandlers.indexOf(addToast);
      if (idx !== -1) toastHandlers.splice(idx, 1);
    };
  }, [addToast]);

  const removeToast = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  if (toasts.length === 0) return null;

  return (
    <ToastPrimitive.Provider swipeDirection="right" duration={4000}>
      <ToastPrimitive.Viewport className="fixed top-4 left-4 z-[100] flex flex-col gap-2 max-w-sm w-full pointer-events-none" />
      {toasts.map((toast) => {
        const Icon = icons[toast.type];
        return (
          <ToastPrimitive.Root
            key={toast.id}
            type="foreground"
            duration={toast.duration ?? 4000}
            onOpenChange={(open) => {
              if (!open) removeToast(toast.id);
            }}
            className={`toast-enter pointer-events-auto flex items-start gap-3 p-4 rounded-2xl border
              backdrop-blur-md shadow-lg ${colors[toast.type]}`}
          >
            <Icon size={20} className={`shrink-0 mt-0.5 ${iconColors[toast.type]}`} aria-hidden="true" />
            <ToastPrimitive.Description className="text-sm text-text flex-1">
              {toast.message}
            </ToastPrimitive.Description>
            <ToastPrimitive.Close
              className="shrink-0 p-0.5 rounded-lg hover:bg-white/10 text-text-secondary transition-colors"
              aria-label="بستن اعلان"
            >
              <X size={14} aria-hidden="true" />
            </ToastPrimitive.Close>
          </ToastPrimitive.Root>
        );
      })}
    </ToastPrimitive.Provider>
  );
}
