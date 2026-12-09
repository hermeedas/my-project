"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  /** Accessible name when there is no visible title (e.g. ConfirmDialog). */
  ariaLabel?: string;
  children: ReactNode;
  size?: "sm" | "md" | "lg" | "xl";
  showClose?: boolean;
}

const sizeClasses = {
  sm: "max-w-sm",
  md: "max-w-md",
  lg: "max-w-lg",
  xl: "max-w-xl",
};

export function Modal({ open, onClose, title, ariaLabel, children, size = "md", showClose = true }: ModalProps) {
  // Radix's own focus restore relies on a passive-effect capture of the
  // previously-focused element; under React 19 that capture can miss the
  // trigger, dropping focus to <body> on close. Capture it ourselves in a
  // layout effect (runs before Radix moves focus into the dialog) and restore
  // it explicitly on close.
  const lastFocusedRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (open) lastFocusedRef.current = document.activeElement as HTMLElement | null;
  }, [open]);

  return (
    <Dialog.Root open={open} onOpenChange={(next) => {
      if (!next) onClose();
    }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm" />
        <Dialog.Content
          aria-label={!title ? ariaLabel : undefined}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            lastFocusedRef.current?.focus?.();
          }}
          // No `overflow-hidden`: a searchable picker inside the modal can only
          // render its floating panel inside this element (Radix disables
          // pointer events outside it), so clipping here would cut it off.
          className={`fixed left-1/2 top-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)]
            ${sizeClasses[size]} -translate-x-1/2 -translate-y-1/2 flex-col bg-surface border border-border
            rounded-3xl shadow-2xl animate-fade-in focus:outline-none`}
        >
          {title ? (
            <div className="flex shrink-0 items-center justify-between border-b border-border px-6 py-4">
              <Dialog.Title className="text-lg font-bold">{title}</Dialog.Title>
              {showClose && (
                <Dialog.Close
                  className="p-1.5 rounded-xl hover:bg-surface-hover text-text-secondary hover:text-text transition-colors"
                  aria-label="بستن"
                >
                  <X size={18} aria-hidden="true" />
                </Dialog.Close>
              )}
            </div>
          ) : (
            // Radix Dialog requires a Title for the accessible name; keep it
            // visually hidden when the caller only supplied an aria-label.
            <Dialog.Title className="sr-only">{ariaLabel ?? "گفتگو"}</Dialog.Title>
          )}
          {/* The body scrolls once the content is taller than the viewport, so a
              long form (e.g. the ticket composer) can never push its actions
              off-screen. The picker panels are portalled into THIS element (not
              into this scroll box), so they are still never clipped. */}
          <div className="min-h-0 flex-1 overflow-y-auto p-6">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
