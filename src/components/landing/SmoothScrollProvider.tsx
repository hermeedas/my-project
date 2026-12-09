"use client";

import React, { useEffect } from "react";
import Lenis from "lenis";

declare global {
  interface Window {
    __lenis?: Lenis;
  }
}

export function SmoothScrollProvider({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    const isTouch =
      typeof window !== "undefined" &&
      ("ontouchstart" in window || navigator.maxTouchPoints > 0);
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (isTouch || reduceMotion) return;

    const lenis = new Lenis({
      duration: 1.1,
      easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      orientation: "vertical",
      gestureOrientation: "vertical",
      smoothWheel: true,
      wheelMultiplier: 0.9,
    });

    window.__lenis = lenis;

    // Lenis only needs frames while an eased scroll is in flight. The former
    // permanent RAF loop woke the browser 60 times/second on every desktop
    // route, including while the user was idle. Scroll input wakes it; the
    // loop then runs until Lenis reports that the animation has settled.
    let frameId = 0;
    const scheduleFrame = () => {
      if (!frameId && document.visibilityState === "visible") {
        frameId = requestAnimationFrame(tick);
      }
    };
    const tick = (time: number) => {
      frameId = 0;
      if (document.visibilityState !== "visible") return;
      lenis.raf(time);
      if (lenis.isScrolling === "smooth") scheduleFrame();
    };

    const stopWhileHidden = () => {
      if (document.visibilityState === "hidden") {
        if (frameId) cancelAnimationFrame(frameId);
        frameId = 0;
      } else if (lenis.isScrolling === "smooth") {
        scheduleFrame();
      }
    };
    const wakeOnScrollKey = (event: KeyboardEvent) => {
      if (["ArrowDown", "ArrowUp", "PageDown", "PageUp", "Home", "End", " "].includes(event.key)) {
        scheduleFrame();
      }
    };
    const wakeOnAnchor = (event: MouseEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest('a[href^="#"]')) scheduleFrame();
    };

    const unsubscribeInput = lenis.on("virtual-scroll", scheduleFrame);
    const unsubscribeScroll = lenis.on("scroll", scheduleFrame);
    window.addEventListener("scroll", scheduleFrame, { passive: true });
    window.addEventListener("keydown", wakeOnScrollKey, { passive: true });
    document.addEventListener("click", wakeOnAnchor, true);
    document.addEventListener("visibilitychange", stopWhileHidden);

    return () => {
      if (frameId) cancelAnimationFrame(frameId);
      unsubscribeInput();
      unsubscribeScroll();
      window.removeEventListener("scroll", scheduleFrame);
      window.removeEventListener("keydown", wakeOnScrollKey);
      document.removeEventListener("click", wakeOnAnchor, true);
      document.removeEventListener("visibilitychange", stopWhileHidden);
      lenis.destroy();
      delete window.__lenis;
    };
  }, []);

  return <>{children}</>;
}
export default SmoothScrollProvider;
