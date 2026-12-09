"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";

// ─── CURSOR CAPABILITY EXTERNAL STORE ─────────────────────────────────────
// The cursor's enabled state depends on browser media state ((pointer: coarse)
// and prefers-reduced-motion) — an external system. Subscribing through
// useSyncExternalStore keeps the state in sync with OS/browser changes
// without effect-based synchronization.
//
// Server snapshot is always `false` so server-rendered HTML stays identical
// to the previous behavior (cursor never rendered server-side).

const COARSE_QUERY = "(pointer: coarse)";
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function getEnabledSnapshot(): boolean {
  return (
    !window.matchMedia(COARSE_QUERY).matches &&
    !window.matchMedia(REDUCED_MOTION_QUERY).matches
  );
}

function subscribeEnabled(listener: () => void): () => void {
  const mqlCoarse = window.matchMedia(COARSE_QUERY);
  const mqlReduced = window.matchMedia(REDUCED_MOTION_QUERY);
  mqlCoarse.addEventListener("change", listener);
  mqlReduced.addEventListener("change", listener);
  return () => {
    mqlCoarse.removeEventListener("change", listener);
    mqlReduced.removeEventListener("change", listener);
  };
}

function getEnabledServerSnapshot(): boolean {
  return false;
}

export function PremiumCursor() {
  const cursorRef = useRef<HTMLDivElement>(null);
  const dotRef = useRef<HTMLDivElement>(null);
  const enabled = useSyncExternalStore(
    subscribeEnabled,
    getEnabledSnapshot,
    getEnabledServerSnapshot
  );

  useEffect(() => {
    if (!enabled) return;

    let mouseX = window.innerWidth / 2;
    let mouseY = window.innerHeight / 2;
    let cursorX = mouseX;
    let cursorY = mouseY;
    let raf = 0;

    const writeCursor = () => {
      if (cursorRef.current) {
        cursorRef.current.style.transform = `translate3d(${cursorX}px, ${cursorY}px, 0) translate(-50%, -50%)`;
      }
    };
    const animate = () => {
      raf = 0;
      cursorX += (mouseX - cursorX) * 0.18;
      cursorY += (mouseY - cursorY) * 0.18;
      writeCursor();
      if (Math.abs(mouseX - cursorX) > 0.35 || Math.abs(mouseY - cursorY) > 0.35) {
        raf = requestAnimationFrame(animate);
      }
    };

    const onMouseMove = (e: MouseEvent) => {
      mouseX = e.clientX;
      mouseY = e.clientY;
      if (dotRef.current) {
        dotRef.current.style.transform = `translate3d(${mouseX}px, ${mouseY}px, 0) translate(-50%, -50%)`;
      }
      // Do not run an always-on animation loop: animate only while catching up
      // to actual pointer movement, then let the browser sleep again.
      if (!raf) raf = requestAnimationFrame(animate);
    };

    const onMouseOver = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      const interactive = target.closest("a, button, input, textarea, select, [role='button']");
      if (cursorRef.current) {
        cursorRef.current.dataset.interactive = interactive ? "true" : "false";
      }
    };

    writeCursor();
    if (dotRef.current) {
      dotRef.current.style.transform = `translate3d(${mouseX}px, ${mouseY}px, 0) translate(-50%, -50%)`;
    }
    window.addEventListener("mousemove", onMouseMove, { passive: true });
    window.addEventListener("mouseover", onMouseOver, { passive: true });

    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseover", onMouseOver);
      cancelAnimationFrame(raf);
    };
  }, [enabled]);

  if (!enabled) return null;

  return (
    <>
      <div
        ref={cursorRef}
        aria-hidden="true"
        className="pointer-events-none fixed left-0 top-0 z-[9999] h-9 w-9 rounded-full border border-accent/60 opacity-70 mix-blend-screen transition-[width,height,border,background] duration-200 data-[interactive=true]:h-14 data-[interactive=true]:w-14 data-[interactive=true]:border-accent data-[interactive=true]:bg-accent/10"
      />
      <div
        ref={dotRef}
        aria-hidden="true"
        className="pointer-events-none fixed left-0 top-0 z-[10000] h-1.5 w-1.5 rounded-full bg-accent shadow-[0_0_18px_rgba(59,130,246,0.8)]"
      />
    </>
  );
}
