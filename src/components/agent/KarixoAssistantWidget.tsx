"use client";

import React, { useState, useRef, useEffect, useLayoutEffect, useCallback } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import {
  Bot,
  X,
  Send,
  ArrowLeft,
  Headphones,
  ShieldCheck,
  Minimize2,
  Maximize2,
} from "lucide-react";
import { Button } from "@/components/ui/Button";

interface ChatMessage {
  id: string;
  sender: "user" | "agent";
  text: string;
  suggestedActions?: Array<{ label: string; href: string; variant?: string }>;
  followUpChips?: string[];
}

let msgSeq = 0;
function getNextMsgId(prefix: string): string {
  msgSeq++;
  return `${prefix}_${msgSeq}`;
}

const DEFAULT_CHIPS = [
  "پرداخت در کاریکسو چطور کار می‌کنه؟",
  "هزینه حدودی تعمیر پکیج چقدر میشه؟",
  "چطور در کاریکسو سفارش ثبت کنم؟",
  "راهنمای ثبت‌نام و درآمد متخصصین",
];

export function KarixoAssistantWidget() {
  const path = usePathname();
  // Full-screen private chat owns its composer and support entry point.
  if (path === "/chat" || path.startsWith("/chat/")) return null;
  return <AssistantLauncher />;
}

function AssistantLauncher() {
  const [isOpen, setIsOpen] = useState(false);
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "welcome",
      sender: "agent",
      text: "سلام! من پشتیبان هوشمند اختصاصی پلتفرم کاریکسو هستم 🤖\n\nبه صورت ۲۴ ساعته در عیب‌یابی فنی خدمات، برآورد هزینه‌ها، راهنمایی پرداخت و تسویه و ثبت سفارش در کنارتان هستم.\n\nچه کمکی از دست من برایتان برمی‌آید؟",
      suggestedActions: [
        { label: "ثبت رایگان سفارش", href: "/client/create-request", variant: "primary" },
        { label: "کاوش بازار خدمات", href: "/explore", variant: "default" },
      ],
      followUpChips: DEFAULT_CHIPS,
    },
  ]);
  const [loading, setLoading] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // ─── Mobile floating / draggable orb ─────────────────────────────────────
  // On mobile the launcher is a free-floating button the user can touch-drag
  // anywhere on screen. It is clamped to safe bounds so it can never drift off
  // the viewport or onto the fixed bottom navigation. Desktop keeps the
  // classic anchored bottom-left position with the expanded label.
  const orbRef = useRef<HTMLButtonElement>(null);
  const [isMobile, setIsMobile] = useState(false);
  const [orbPos, setOrbPos] = useState<{ x: number; y: number } | null>(null);
  const boundsRef = useRef({ minX: 12, maxX: 12, minY: 12, maxY: 12 });
  const dragRef = useRef({
    active: false,
    moved: false,
    startX: 0,
    startY: 0,
    originX: 0,
    originY: 0,
  });
  const suppressClickRef = useRef(false);

  // BottomNav occupies the bottom ~68px on mobile (it is `lg:hidden`); leave
  // breathing room so the orb defaults to and stays above it.
  const BOTTOM_NAV_OFFSET = 76;
  const EDGE_MARGIN = 12;

  // Detect coarse-pointer / narrow viewports (matches the BottomNav breakpoint).
  useEffect(() => {
    const mq = window.matchMedia("(pointer: coarse)");
    const update = () => setIsMobile(mq.matches || window.innerWidth < 1024);
    update();
    mq.addEventListener?.("change", update);
    window.addEventListener("resize", update);
    return () => {
      mq.removeEventListener?.("change", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  // Measure the rendered orb and (re)clamp its position within safe bounds.
  const measureAndClamp = useCallback(() => {
    const orb = orbRef.current;
    if (!orb) return;
    const w = orb.offsetWidth;
    const h = orb.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const navOffset = isMobile ? BOTTOM_NAV_OFFSET : 0;
    const maxX = Math.max(EDGE_MARGIN, vw - w - EDGE_MARGIN);
    const maxY = Math.max(EDGE_MARGIN, vh - h - navOffset - EDGE_MARGIN);
    boundsRef.current = { minX: EDGE_MARGIN, maxX, minY: EDGE_MARGIN, maxY };

    setOrbPos((prev) => {
      if (!prev) return { x: EDGE_MARGIN, y: maxY };
      return {
        x: Math.min(Math.max(prev.x, EDGE_MARGIN), maxX),
        y: Math.min(Math.max(prev.y, EDGE_MARGIN), maxY),
      };
    });
  }, [isMobile]);

  // Measure the orb after layout (before paint, so there is no flicker) and
  // subscribe to resizes/orientation changes to keep it clamped on screen.
  useLayoutEffect(() => {
    if (!isMobile) return;
    measureAndClamp();
    window.addEventListener("resize", measureAndClamp);
    return () => window.removeEventListener("resize", measureAndClamp);
  }, [isMobile, measureAndClamp]);

  const clampPosition = (x: number, y: number) => {
    const b = boundsRef.current;
    return {
      x: Math.min(Math.max(x, b.minX), b.maxX),
      y: Math.min(Math.max(y, b.minY), b.maxY),
    };
  };

  const onOrbPointerDown = (e: React.PointerEvent) => {
    if (!isMobile) return;
    dragRef.current = {
      active: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      originX: orbPos?.x ?? boundsRef.current.minX,
      originY: orbPos?.y ?? boundsRef.current.maxY,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onOrbPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!isMobile || !d.active) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) d.moved = true;
    if (d.moved) setOrbPos(clampPosition(d.originX + dx, d.originY + dy));
  };

  const endOrbDrag = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!isMobile || !d.active) return;
    if (d.moved) suppressClickRef.current = true;
    d.active = false;
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const onOrbClick = () => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    setIsOpen((v) => !v);
  };

  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, isOpen]);

  const handleSend = async (textToSend?: string) => {
    const text = (textToSend || input).trim();
    if (!text || loading) return;

    const userMsg: ChatMessage = {
      id: getNextMsgId("u"),
      sender: "user",
      text,
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setLoading(true);

    try {
      const res = await fetch("/api/agent/support", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        const agentMsg: ChatMessage = {
          id: getNextMsgId("a"),
          sender: "agent",
          text: data.data.reply,
          suggestedActions: data.data.suggestedActions,
          followUpChips: data.data.followUpChips,
        };
        setMessages((prev) => [...prev, agentMsg]);
      } else {
        setMessages((prev) => [
          ...prev,
          {
            id: getNextMsgId("err"),
            sender: "agent",
            text: "متاسفانه مشکلی در ارتباط رخ داد. می‌توانید دوباره سوال خود را مطرح کنید یا با پشتیبانی تماس بگیرید.",
          },
        ]);
      }
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: getNextMsgId("err"),
          sender: "agent",
          text: "خطا در برقراری ارتباط با هسته هوش مصنوعی.",
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const lastAgentMsg = messages.filter((m) => m.sender === "agent").pop();
  const currentChips = lastAgentMsg?.followUpChips || DEFAULT_CHIPS;

  return (
    <div className="fixed inset-0 z-50 pointer-events-none font-sans">
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, y: 25, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.94 }}
            transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
            className={`pointer-events-auto absolute h-[520px] max-h-[76vh] w-[94vw] max-w-[410px] sm:h-[570px] sm:max-h-[82vh] bg-zinc-950/95 border border-blue-500/40 rounded-3xl shadow-[0_20px_60px_-15px_rgba(0,0,0,0.9),0_0_30px_rgba(59,130,246,0.15)] flex flex-col overflow-hidden backdrop-blur-2xl ${
              isMobile
                ? "left-0 right-0 mx-auto bottom-[88px]"
                : "left-6 bottom-24"
            }`}
          >
            {/* Header Ambient Glow */}
            <div className="absolute top-0 left-0 right-0 h-28 bg-gradient-to-b from-blue-600/15 via-cyan-500/5 to-transparent pointer-events-none" />

            {/* Widget Header */}
            <div className="px-5 py-4 border-b border-zinc-800/80 bg-zinc-950/80 flex items-center justify-between relative z-10">
              <div className="flex items-center gap-3">
                <div className="relative">
                  <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-blue-600 to-cyan-400 p-0.5 shadow-lg shadow-blue-500/30">
                    <div className="w-full h-full bg-zinc-950 rounded-[14px] flex items-center justify-center text-cyan-400">
                      <Bot size={20} />
                    </div>
                  </div>
                  <span className="absolute -top-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-400 border-2 border-zinc-950 animate-pulse" />
                </div>

                <div>
                  <h4 className="font-black text-sm text-white flex items-center gap-1.5">
                    <span>پشتیبان هوشمند کاریکسو</span>
                  </h4>
                  <p className="text-[11px] text-zinc-400 font-medium flex items-center gap-1">
                    <Headphones size={11} className="text-cyan-400" />
                    <span>پاسخگویی زنده ۲۴ ساعته</span>
                  </p>
                </div>
              </div>

              <button
                onClick={() => setIsOpen(false)}
                className="w-8 h-8 rounded-xl hover:bg-zinc-800/80 text-zinc-400 hover:text-white flex items-center justify-center transition-colors cursor-pointer border border-transparent hover:border-zinc-700"
                aria-label="بستن پنجره گفتگو"
              >
                <X size={17} />
              </button>
            </div>

            {/* Message Stream Area */}
            <div className="flex-1 overflow-y-auto p-4 space-y-3.5 relative z-10">
              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex ${msg.sender === "user" ? "justify-end" : "justify-start"}`}
                >
                  <div
                    className={`max-w-[88%] rounded-2xl p-3.5 text-xs sm:text-[13px] leading-relaxed ${
                      msg.sender === "user"
                        ? "bg-blue-600 text-white rounded-tl-sm shadow-lg shadow-blue-600/25 font-medium"
                        : "bg-zinc-900/90 border border-zinc-800/90 text-zinc-200 rounded-tr-sm shadow-sm"
                    }`}
                  >
                    <p className="whitespace-pre-line leading-6">{msg.text}</p>

                    {/* AI Suggested Action Buttons */}
                    {msg.suggestedActions && msg.suggestedActions.length > 0 && (
                      <div className="mt-3 pt-2.5 border-t border-zinc-800/80 flex flex-wrap gap-1.5">
                        {msg.suggestedActions.map((act) => (
                          <Link
                            key={act.href}
                            href={act.href}
                            onClick={() => setIsOpen(false)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-blue-500/15 border border-blue-500/30 text-blue-300 hover:bg-blue-500/25 text-xs font-bold transition-all"
                          >
                            <span>{act.label}</span>
                            <ArrowLeft size={12} />
                          </Link>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ))}

              {loading && (
                <div className="flex justify-start">
                  <div className="bg-zinc-900/90 border border-zinc-800 rounded-2xl px-4 py-3 rounded-tr-sm flex items-center gap-2">
                    <span className="text-[11px] text-zinc-400 font-medium">در حال تحلیل و نگارش پاسخ...</span>
                    <div className="flex gap-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-blue-400 animate-bounce" style={{ animationDelay: "0ms" }} />
                      <span className="w-1.5 h-1.5 rounded-full bg-blue-400 animate-bounce" style={{ animationDelay: "150ms" }} />
                      <span className="w-1.5 h-1.5 rounded-full bg-blue-400 animate-bounce" style={{ animationDelay: "300ms" }} />
                    </div>
                  </div>
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Interactive Prompt Chips */}
            {currentChips && currentChips.length > 0 && (
              <div className="px-3 py-2 border-t border-zinc-800/60 bg-zinc-950/70 flex gap-1.5 overflow-x-auto no-scrollbar relative z-10">
                {currentChips.map((chip, idx) => (
                  <button
                    key={idx}
                    onClick={() => handleSend(chip)}
                    className="shrink-0 text-[11px] font-medium text-zinc-300 hover:text-white bg-zinc-900/90 hover:bg-zinc-800 border border-zinc-800 px-3 py-1.5 rounded-xl transition-all cursor-pointer truncate max-w-[240px]"
                  >
                    {chip}
                  </button>
                ))}
              </div>
            )}

            {/* Input Bar */}
            <div className="p-3 border-t border-zinc-800/80 bg-zinc-950 relative z-10">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleSend();
                }}
                className="flex items-center gap-2"
              >
                <input
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="پرسش، عیب‌یابی یا درخواست خود را بنویسید..."
                  className="flex-1 bg-zinc-900 border border-zinc-800 rounded-2xl px-4 py-2.5 text-xs sm:text-sm text-white placeholder:text-zinc-500 outline-none focus:border-blue-500 transition-colors"
                aria-label="پرسش، عیب‌یابی یا درخواست خود را بنویسید" />
                <Button
                  type="submit"
                  size="sm"
                  disabled={!input.trim() || loading}
                  className="cta-shine bg-blue-600 hover:bg-blue-500 text-white rounded-2xl px-4 py-2.5 font-bold"
                >
                  <Send size={15} />
                </Button>
              </form>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Floating AI Orb Button (draggable on mobile) */}
      <button
        ref={orbRef}
        onClick={onOrbClick}
        onPointerDown={onOrbPointerDown}
        onPointerMove={onOrbPointerMove}
        onPointerUp={endOrbDrag}
        onPointerCancel={endOrbDrag}
        style={
          isMobile
            ? {
                left: orbPos?.x ?? 0,
                top: orbPos?.y ?? 0,
                opacity: orbPos ? 1 : 0,
              }
            : undefined
        }
        className={`absolute pointer-events-auto group flex items-center gap-3 bg-gradient-to-r from-blue-600 via-blue-500 to-cyan-500 hover:from-blue-500 hover:to-cyan-400 text-white px-4 py-3 rounded-full shadow-[0_10px_35px_rgba(37,99,235,0.4),0_0_20px_rgba(6,182,212,0.25)] transition-colors duration-300 cursor-pointer card-lift border border-white/20 ${
          isMobile ? "touch-none select-none" : "bottom-6 left-6"
        }`}
        aria-label="گفتگو با دستیار هوشمند کاریکسو"
      >
        <div className="relative flex items-center justify-center">
          <Bot size={22} className="group-hover:rotate-6 transition-transform" />
          <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-emerald-400 border-2 border-blue-600 animate-ping" />
        </div>
        <div className="text-right hidden sm:block">
          <div className="text-xs font-black tracking-tight leading-none">
            پشتیبان هوشمند کاریکسو
          </div>
          <div className="text-[10px] text-cyan-200 font-medium mt-0.5 flex items-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-300" />
            <span>پاسخگویی آنلاین</span>
          </div>
        </div>
      </button>
    </div>
  );
}
export default KarixoAssistantWidget;
