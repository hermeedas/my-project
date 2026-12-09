// ─── MOBILE VIEWPORT GEOMETRY ──────────────────────────────────────────────
// Shared layout contract for the mobile BottomNav pill.
//
// The nav is `position: fixed; inset-inline: 0` with equal `px-2` gutters
// and an inner `max-w-[26rem]` flex-centered child. Percentages are relative
// to the viewport (fixed containing block), NEVER `100vw` (which includes
// the scrollbar and overflows RTL documents to one side).
//
// Keep these constants in lock-step with `BottomNav.tsx` class names:
//   px-2          → 8px
//   max-w-[26rem] → 416px at the default 16px root font size

export const MOBILE_BOTTOM_NAV_GUTTER_PX = 8;
export const MOBILE_BOTTOM_NAV_MAX_WIDTH_PX = 26 * 16;

export const MOBILE_VIEWPORTS = [320, 360, 375, 390, 414, 430, 480, 540, 768] as const;

export interface BottomNavBox {
  viewportWidth: number;
  width: number;
  left: number;
  right: number;
}

/** Pixel box of the BottomNav pill for a CSS-pixel viewport width. */
export function mobileBottomNavBox(viewportWidth: number): BottomNavBox {
  const available = Math.max(0, viewportWidth - MOBILE_BOTTOM_NAV_GUTTER_PX * 2);
  const width = Math.min(MOBILE_BOTTOM_NAV_MAX_WIDTH_PX, available);
  const side = (viewportWidth - width) / 2;
  return { viewportWidth, width, left: side, right: side };
}

export function isHorizontallyCentered(box: BottomNavBox, epsilon = 0.001): boolean {
  return Math.abs(box.left - box.right) <= epsilon;
}
