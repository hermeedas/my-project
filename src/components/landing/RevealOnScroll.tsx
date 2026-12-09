"use client";

// ─── KARIXO SCROLL REVEAL ─────────────────────────────────────────────────
// Wraps children in an IntersectionObserver-driven "reveal" transition.
// Uses plain CSS transitions (no library) for maximum performance.

import { useEffect, useRef, useState, type ReactNode } from "react";

interface RevealOnScrollProps {
  children: ReactNode;
  /** Milliseconds to wait before starting the transition once visible. */
  delay?: number;
  /** Animation variant. */
  variant?: "fade" | "slideUp" | "scale";
  className?: string;
  /** How much of the element must be visible before firing (0–1). */
  threshold?: number;
}

const variantStyles: Record<
  NonNullable<RevealOnScrollProps["variant"]>,
  { hidden: string; visible: string }
> = {
  fade: {
    hidden: "opacity-0",
    visible: "opacity-100",
  },
  slideUp: {
    hidden: "opacity-0 translate-y-6",
    visible: "opacity-100 translate-y-0",
  },
  scale: {
    hidden: "opacity-0 scale-[0.97]",
    visible: "opacity-100 scale-100",
  },
};

export function RevealOnScroll({
  children,
  delay = 0,
  variant = "slideUp",
  className = "",
  threshold = 0.15,
}: RevealOnScrollProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    // Reduced-motion users see content immediately via the CSS
    // `reveal-hidden` override (globals.css) — no JS state sync needed.
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            setTimeout(() => setVisible(true), delay);
            observer.disconnect();
          }
        });
      },
      { threshold }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [delay, threshold]);

  const styles = variantStyles[variant];

  return (
    <div
      ref={ref}
      className={`transition-all duration-700 ease-out ${
        visible ? styles.visible : `${styles.hidden} reveal-hidden`
      } ${className}`}
    >
      {children}
    </div>
  );
}
