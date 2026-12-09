"use client";

// ─── KARIXO DROPDOWN PANEL ─────────────────────────────────────────────────
// The single shared floating-panel "chrome" used by every searchable list in
// the project (SearchPicker, the homepage autocomplete, etc.). Guarantees:
//   - identical border/radius/shadow/background across the whole app
//   - portal-rendered into <body> so it is NEVER clipped by an ancestor's
//     `overflow-hidden`/`overflow-y-auto` (e.g. Modal, Drawer)
//   - width locked to the anchor's width, smart up/down flip, height clamp
//   - closes on outside click and on Escape
//
// This component only renders the box + behaviour; callers supply content
// (search header, list, skeleton, empty state, etc.).

import { useEffect, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useFloatingPosition } from "@/core/hooks/useFloatingPosition";

interface DropdownPanelProps {
  open: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  panelRef: RefObject<HTMLDivElement | null>;
  onClose: () => void;
  children: ReactNode;
  id?: string;
  role?: "listbox" | "menu" | "dialog";
  ariaLabel?: string;
}

export function DropdownPanel({
  open,
  anchorRef,
  panelRef,
  onClose,
  children,
  id,
  role = "listbox",
  ariaLabel,
}: DropdownPanelProps) {
  const position = useFloatingPosition(anchorRef, open);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (panelRef.current?.contains(target)) return;
      if (anchorRef.current?.contains(target)) return;
      onClose();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, onClose, anchorRef, panelRef]);

  if (!open || !position || typeof document === "undefined") return null;

  // Inside a modal dialog the panel MUST live in that dialog: Radix disables
  // pointer events outside it and traps focus inside it, so a panel portalled
  // to <body> would render but could never be clicked or typed into.
  const host = position.host ?? document.body;

  return createPortal(
    <div
      ref={panelRef}
      id={id}
      role={role}
      aria-label={ariaLabel}
      className="z-[1000] flex flex-col overflow-hidden rounded-2xl border
        border-border bg-surface shadow-2xl animate-fade-in"
      style={{
        position: position.strategy,
        left: position.left,
        width: position.width,
        top: position.top,
        bottom: position.bottom,
        maxHeight: position.maxHeight,
      }}
    >
      {children}
    </div>,
    host
  );
}
