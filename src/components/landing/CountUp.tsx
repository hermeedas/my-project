"use client";

// ─── KARIXO COUNT-UP ANIMATION ────────────────────────────────────────────
// Animates a number from 0 to `end` when it scrolls into view. Uses
// IntersectionObserver so it doesn't run until visible, and runs only once.

import { useEffect, useRef, useState } from "react";
import { toPersianNumber } from "@/core/utils/validation";
import { useReducedMotion } from "framer-motion";

interface CountUpProps {
  end: number;
  /** Duration in milliseconds. */
  duration?: number;
  /** Optional suffix rendered after the number (e.g. "٪", "+"). */
  suffix?: string;
  /** Optional prefix. */
  prefix?: string;
  /** Format 1000 → "1,000". Persian digits are always applied on top. */
  useCommas?: boolean;
  className?: string;
}

export function CountUp({
  end,
  duration = 1400,
  suffix = "",
  prefix = "",
  useCommas = true,
  className = "",
}: CountUpProps) {
  // The real statistic is present in server HTML and remains correct if JS is
  // disabled. When motion is allowed, it animates only when it enters view.
  const [value, setValue] = useState(end);
  const [started, setStarted] = useState(false);
  const reduceMotion = useReducedMotion();
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || reduceMotion) return;

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting && !started) {
            setValue(0);
            setStarted(true);
            observer.disconnect();
          }
        });
      },
      { threshold: 0.4 }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [started, reduceMotion]);

  useEffect(() => {
    if (!started || reduceMotion) return;

    const start = performance.now();
    let raf = 0;

    const tick = (now: number) => {
      const elapsed = now - start;
      const progress = Math.min(elapsed / duration, 1);
      // easeOutCubic for a smooth, non-linear feel.
      const eased = 1 - Math.pow(1 - progress, 3);
      setValue(Math.round(end * eased));
      if (progress < 1) raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [started, end, duration, reduceMotion]);

  const formatted = useCommas
    ? value.toLocaleString("en-US")
    : String(value);

  return (
    <span ref={ref} className={className}>
      {prefix}
      {toPersianNumber(formatted)}
      {suffix}
    </span>
  );
}
