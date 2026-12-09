"use client";

// ─── KARIXO FLOATING POSITION ──────────────────────────────────────────────
// Computes the box of an anchored floating panel:
//   - width always equals the trigger's width
//   - opens downward by default, flips upward when there isn't enough room
//   - height is clamped into the 300–350px "sweet spot" (never more than
//     PREFERRED_MAX_HEIGHT, shrinks further only if the viewport is tight)
//   - recalculates on scroll (capture phase, so nested scroll containers
//     such as a Modal/Drawer body are also tracked) and on resize
//
// ── Inside a dialog ────────────────────────────────────────────────────────
// A Radix dialog (Modal/Drawer) is *modal*: it disables pointer events outside
// its content and traps focus inside it. A panel portalled to <body> therefore
// renders but cannot be clicked or typed into — exactly the bug that made the
// ticket category picker unusable inside the "new ticket" modal.
//
// So when the trigger lives inside a `[role="dialog"]`, the panel is portalled
// INTO that dialog instead, and the coordinates are expressed relative to it
// (`position: "absolute"`). The dialog's own `overflow-hidden` is removed in
// Modal/Drawer so the panel is never clipped. Intermediate scroll offsets are
// added so a picker inside a scrolling drawer body still lands on its trigger.
//
// This is the single source of truth for "where does the dropdown go" so
// every picker in the project positions itself identically.

import { useCallback, useLayoutEffect, useState, type RefObject } from "react";

export interface FloatingPosition {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
  placement: "bottom" | "top";
  /**
   * `fixed` → portal to <body> and position against the viewport.
   * `absolute` → portal into `host` (the enclosing dialog) and position
   * against that element.
   */
  strategy: "fixed" | "absolute";
  /** The dialog the panel must live in (null → document.body). */
  host: HTMLElement | null;
}

const GAP = 6;
const VIEWPORT_MARGIN = 8;
/** Sits inside the requested 300–350px range. */
const PREFERRED_MAX_HEIGHT = 320;
const MIN_USABLE_HEIGHT = 160;

/** Nearest modal container (Radix Dialog/Drawer content) around `el`. */
function findDialogHost(el: HTMLElement): HTMLElement | null {
  return el.closest<HTMLElement>('[role="dialog"]');
}

/**
 * Scroll offset accumulated between the trigger and the portal host.
 *
 * The host is the coordinate origin; any scrolling container in between has
 * already moved the trigger visually, so its scrollTop must be added back.
 */
function scrollOffsetBetween(el: HTMLElement, host: HTMLElement): { top: number; left: number } {
  let top = 0;
  let left = 0;
  let node: HTMLElement | null = el.parentElement;
  while (node && node !== host) {
    top += node.scrollTop;
    left += node.scrollLeft;
    node = node.parentElement;
  }
  return { top, left };
}

export function useFloatingPosition(
  triggerRef: RefObject<HTMLElement | null>,
  open: boolean
): FloatingPosition | null {
  const [position, setPosition] = useState<FloatingPosition | null>(null);

  const recalculate = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;

    const rect = el.getBoundingClientRect();
    const viewportHeight = window.innerHeight;
    const viewportWidth = window.innerWidth;

    const spaceBelow = viewportHeight - rect.bottom - VIEWPORT_MARGIN;
    const spaceAbove = rect.top - VIEWPORT_MARGIN;

    const openBelow = spaceBelow >= MIN_USABLE_HEIGHT || spaceBelow >= spaceAbove;
    const available = openBelow ? spaceBelow : spaceAbove;
    const maxHeight = Math.max(120, Math.min(PREFERRED_MAX_HEIGHT, available));

    const host = findDialogHost(el);

    if (!host) {
      const left = Math.min(
        Math.max(VIEWPORT_MARGIN, rect.left),
        Math.max(VIEWPORT_MARGIN, viewportWidth - rect.width - VIEWPORT_MARGIN)
      );

      setPosition({
        left,
        width: rect.width,
        maxHeight,
        placement: openBelow ? "bottom" : "top",
        top: openBelow ? rect.bottom + GAP : undefined,
        bottom: openBelow ? undefined : viewportHeight - rect.top + GAP,
        strategy: "fixed",
        host: null,
      });
      return;
    }

    // ── Inside a dialog: coordinates relative to the dialog's own box ──────
    const hostRect = host.getBoundingClientRect();
    const scroll = scrollOffsetBetween(el, host);

    const left = Math.min(
      Math.max(0, rect.left - hostRect.left + scroll.left),
      Math.max(0, hostRect.width - rect.width)
    );

    setPosition({
      left,
      width: rect.width,
      maxHeight,
      placement: openBelow ? "bottom" : "top",
      top: openBelow ? rect.bottom - hostRect.top + GAP + scroll.top : undefined,
      bottom: openBelow ? undefined : hostRect.bottom - rect.top + GAP - scroll.top,
      strategy: "absolute",
      host,
    });
  }, [triggerRef]);

  useLayoutEffect(() => {
    if (!open) return;

    recalculate();
    window.addEventListener("resize", recalculate);
    // capture:true so scrolling inside a Modal/Drawer's own scroll container
    // (not just window scroll) also triggers a reposition.
    window.addEventListener("scroll", recalculate, true);

    return () => {
      window.removeEventListener("resize", recalculate);
      window.removeEventListener("scroll", recalculate, true);
    };
  }, [open, recalculate]);

  return position;
}
