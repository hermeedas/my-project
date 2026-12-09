"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";

interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
  side?: "left" | "right";
  size?: "sm" | "md" | "lg";
}

const sizes = {
  sm: "max-w-sm",
  md: "max-w-md",
  lg: "max-w-lg",
};

export function Drawer({ open, onClose, title, children, side = "right", size = "md" }: DrawerProps) {
  // Explicit focus restore on close (see Modal.tsx — Radix's own capture can
  // miss the trigger under React 19).
  const lastFocusedRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (open) lastFocusedRef.current = document.activeElement as HTMLElement | null;
  }, [open]);

  return (
    <Dialog.Root open={open} onOpenChange={(next) => {
      if (!next) onClose();
    }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm animate-fade-in" />
        <Dialog.Content
          aria-label={!title ? "پنل کشویی" : undefined}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            lastFocusedRef.current?.focus?.();
          }}
          // See Modal.tsx — the content must not clip the floating panels its
          // own pickers render (they are portalled into this element).
          className={`fixed top-0 z-50 h-full w-full ${sizes[size]} bg-surface shadow-2xl flex flex-col
            focus:outline-none ${
              side === "right"
                ? "right-0 border-l border-border animate-slide-in-right"
                : "left-0 border-r border-border animate-slide-in-left"
            }`}
        >
          {title ? (
            <div className="flex items-center justify-between px-5 py-4 border-b border-border shrink-0">
              <Dialog.Title className="font-bold">{title}</Dialog.Title>
              <Dialog.Close
                className="p-1.5 rounded-xl hover:bg-surface-hover text-text-secondary"
                aria-label="بستن"
              >
                <X size={18} aria-hidden="true" />
              </Dialog.Close>
            </div>
          ) : (
            <Dialog.Title className="sr-only">پنل کشویی</Dialog.Title>
          )}
          <div className="flex-1 overflow-y-auto p-5">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
