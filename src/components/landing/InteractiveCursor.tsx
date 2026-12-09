"use client";

import { useEffect, useState } from "react";
import { motion, useSpring } from "framer-motion";

type CursorVariant = "default" | "hover" | "canvas";
const INTERACTIVE_SELECTOR = "a, button, [role='button'], input, canvas";

export function InteractiveCursor() {
  const [isVisible, setIsVisible] = useState(false);
  const [cursorText, setCursorText] = useState("");
  const [cursorVariant, setCursorVariant] = useState<CursorVariant>("default");
  const springConfig = { damping: 28, stiffness: 350, mass: 0.5 };
  const cursorX = useSpring(-100, springConfig);
  const cursorY = useSpring(-100, springConfig);

  useEffect(() => {
    const finePointer = window.matchMedia("(pointer: fine)");
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (!finePointer.matches || reducedMotion.matches) return;

    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      cursorX.set(event.clientX);
      cursorY.set(event.clientY);
      setIsVisible(true);
    };

    const onPointerOver = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const interactive = target.closest(INTERACTIVE_SELECTOR);
      if (!interactive) return;
      const isCanvas = interactive.tagName.toLowerCase() === "canvas";
      setCursorVariant(isCanvas ? "canvas" : "hover");
      setCursorText(isCanvas ? "SCROLL" : "");
    };

    const onPointerOut = (event: PointerEvent) => {
      const target = event.target;
      const related = event.relatedTarget;
      if (!(target instanceof Element)) return;
      const interactive = target.closest(INTERACTIVE_SELECTOR);
      if (interactive && related instanceof Node && interactive.contains(related)) return;
      setCursorVariant("default");
      setCursorText("");
    };

    const onPointerLeave = () => setIsVisible(false);
    const onPointerEnter = () => setIsVisible(true);

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    document.addEventListener("pointerover", onPointerOver, { passive: true });
    document.addEventListener("pointerout", onPointerOut, { passive: true });
    window.addEventListener("blur", onPointerLeave);
    window.addEventListener("focus", onPointerEnter);

    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("pointerover", onPointerOver);
      document.removeEventListener("pointerout", onPointerOut);
      window.removeEventListener("blur", onPointerLeave);
      window.removeEventListener("focus", onPointerEnter);
    };
  }, [cursorX, cursorY]);

  if (!isVisible) return null;

  return (
    <motion.div
      aria-hidden="true"
      className="fixed left-0 top-0 z-50 flex -translate-x-1/2 -translate-y-1/2 items-center justify-center pointer-events-none"
      style={{ x: cursorX, y: cursorY }}
    >
      <motion.div
        animate={{
          scale: cursorVariant === "canvas" ? 2.5 : cursorVariant === "hover" ? 1.6 : 1,
          backgroundColor:
            cursorVariant === "canvas"
              ? "rgba(59, 130, 246, 0.25)"
              : cursorVariant === "hover"
              ? "rgba(59, 130, 246, 0.4)"
              : "rgba(96, 165, 250, 0.75)",
          borderColor:
            cursorVariant === "canvas"
              ? "rgba(147, 197, 253, 0.8)"
              : "rgba(255, 255, 255, 0.4)",
        }}
        transition={{ duration: 0.18, ease: "easeOut" }}
        className="flex h-4 w-4 items-center justify-center rounded-full border border-white/50 shadow-lg shadow-blue-500/20 backdrop-blur-xs"
      >
        {cursorText && (
          <span className="font-mono text-[7px] font-black uppercase tracking-widest text-white">
            {cursorText}
          </span>
        )}
      </motion.div>
    </motion.div>
  );
}

export default InteractiveCursor;
