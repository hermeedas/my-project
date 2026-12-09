"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Search,
  CornerDownLeft,
  LayoutDashboard,
  FileText,
  MessageSquare,
  Users,
  Settings,
  BarChart3,
  Bot,
  Command,
  ShieldCheck,
  CreditCard,
  Plus,
  Briefcase,
} from "lucide-react";

interface Command {
  id: string;
  label: string;
  hint?: string;
  href: string;
  icon: React.ReactNode;
  keywords: string[];
}

const COMMANDS: Command[] = [
  { id: "home", label: "صفحه اصلی کاریکسو", href: "/", icon: <LayoutDashboard size={16} className="text-blue-400" />, keywords: ["خانه", "home", "landing", "لندینگ"] },
  { id: "ai-search", label: "جستجوی هوشمند AI (با زبان محاوره‌ای)", href: "/search", icon: <Bot size={16} className="text-cyan-400" />, keywords: ["ایجنت", "هوش مصنوعی", "سرچ هوشمند", "ai"] },
  { id: "create-req", label: "ثبت رایگان پروژه و سفارش جدید", href: "/client/create-request", icon: <Plus size={16} className="text-emerald-400" />, keywords: ["ثبت کار", "درخواست", "سفارش", "پروژه"] },
  { id: "explore", label: "بازار خدمات و پروژه‌ها", href: "/explore", icon: <FileText size={16} className="text-amber-400" />, keywords: ["بازار", "پروژه‌ها", "کاوش"] },
  { id: "specialists", label: "فهرست متخصصین احراز هویت شده", href: "/specialists", icon: <Users size={16} className="text-purple-400" />, keywords: ["متخصص", "کارشناس", "تعمیرکار"] },
  { id: "services", label: "دسته‌بندی جامع خدمات (۳۱ استان)", href: "/services", icon: <FileText size={16} className="text-blue-400" />, keywords: ["خدمات", "دسته", "تاسیسات", "نظافت"] },
  { id: "chat", label: "پیام‌رسان و چت امن درون‌برنامه", href: "/chat", icon: <MessageSquare size={16} className="text-cyan-400" />, keywords: ["چت", "پیام", "گفتگو"] },
  { id: "client-dash", label: "میز کار کارفرما", href: "/client/dashboard", icon: <LayoutDashboard size={16} className="text-blue-400" />, keywords: ["مشتری", "کارفرما", "داشبورد"] },
  { id: "specialist-opps", label: "فرصت‌های شغلی متخصصان", href: "/specialist/opportunities", icon: <Briefcase size={16} className="text-amber-400" />, keywords: ["شغل", "فرصت", "آفر"] },
  { id: "specialist-dash", label: "میز کار متخصصان", href: "/specialist/dashboard", icon: <LayoutDashboard size={16} className="text-emerald-400" />, keywords: ["متخصص", "داشبورد متخصص"] },
  { id: "specialist-earnings", label: "تراکنش‌ها و تسویه درآمد", href: "/specialist/earnings", icon: <CreditCard size={16} className="text-emerald-400" />, keywords: ["تسویه", "برداشت", "درآمد", "تراکنش"] },
  { id: "escrow-terms", label: "قوانین پرداخت محافظت‌شده", href: "/terms#payments", icon: <ShieldCheck size={16} className="text-emerald-400" />, keywords: ["پرداخت", "امنیت", "تضمین"] },
  { id: "admin-agent", label: "مرکز پایش ایجنت هوشمند (مدیریت)", href: "/admin/agent", icon: <Bot size={16} className="text-cyan-400" />, keywords: ["ایجنت ادمین", "لاگ ai", "پایش"] },
  { id: "admin-dash", label: "پنل مدیریت سیستم", href: "/admin/dashboard", icon: <Settings size={16} className="text-zinc-400" />, keywords: ["مدیریت", "ادمین", "پنل"] },
];

export function CommandPalette() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return COMMANDS;
    return COMMANDS.filter(
      (c) => c.label.toLowerCase().includes(q) || c.keywords.some((k) => k.includes(q))
    );
  }, [query]);

  const openRef = useRef(false);
  useEffect(() => {
    openRef.current = open;
  }, [open]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (!openRef.current) {
          setQuery("");
          setActiveIndex(0);
          setTimeout(() => inputRef.current?.focus(), 50);
        }
        setOpen((v) => !v);
      }
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const navigate = (href: string) => {
    setOpen(false);
    router.push(href as never);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, filtered.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (filtered[activeIndex]) {
        navigate(filtered[activeIndex].href);
      } else if (query.trim()) {
        navigate(`/search?q=${encodeURIComponent(query.trim())}`);
      }
    }
  };

  if (!open) return null;

  return (
    // Presentational overlay: backdrop click closes, and Escape (handled in
    // the global key listener) is the keyboard equivalent.
    <div className="fixed inset-0 z-[200] flex items-start justify-center pt-[15vh] px-4">
      {/* Backdrop is its own button so "click outside to dismiss" is a real
          control; Escape is handled by the global key listener above. */}
      <button
        type="button"
        aria-label="بستن"
        tabIndex={-1}
        onClick={() => setOpen(false)}
        className="absolute inset-0 bg-black/80 backdrop-blur-md cursor-default"
      />
      <div
        className="relative w-full max-w-lg bg-zinc-950/95 border border-blue-500/30 rounded-3xl shadow-2xl overflow-hidden backdrop-blur-2xl"
        role="dialog"
        aria-modal="true"
        aria-label="جستجوی سریع و اجرای فرامین"
      >
        <div className="flex items-center gap-3 px-4 border-b border-zinc-800 bg-zinc-900/40">
          <Search size={18} className="text-zinc-400 shrink-0" aria-hidden="true" />
          <input
            ref={inputRef}
            aria-label="جستجوی سریع یا اجرای دستور"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder="جستجوی سریع یا تایپ دستور (مثال: لوله‌کش در شیراز)..."
            className="flex-1 bg-transparent py-4 text-xs sm:text-sm text-white outline-none placeholder:text-zinc-500"
          />
          <kbd className="text-[10px] font-mono text-zinc-400 border border-zinc-700 bg-zinc-900 rounded-lg px-2 py-0.5">ESC</kbd>
        </div>

        <div className="max-h-80 overflow-y-auto p-2 space-y-1">
          {filtered.length === 0 ? (
            <div className="p-6 text-center">
              <p className="text-xs text-zinc-400 mb-2">دستوری مستقیماً یافت نشد.</p>
              <button
                onClick={() => navigate(`/search?q=${encodeURIComponent(query.trim())}`)}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-bold transition-all cursor-pointer"
              >
                <Bot size={14} />
                جستجوی معنایی هوشمند برای «{query}»
              </button>
            </div>
          ) : (
            filtered.map((cmd, index) => (
              <button
                key={cmd.id}
                onClick={() => navigate(cmd.href)}
                onMouseEnter={() => setActiveIndex(index)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-2xl text-xs font-medium transition-all text-right cursor-pointer ${
                  index === activeIndex
                    ? "bg-blue-600/20 border border-blue-500/40 text-white"
                    : "text-zinc-300 hover:bg-zinc-900 border border-transparent"
                }`}
              >
                <span className="shrink-0">{cmd.icon}</span>
                <span className="flex-1 truncate">{cmd.label}</span>
                {index === activeIndex && <CornerDownLeft size={13} className="shrink-0 text-blue-400" />}
              </button>
            ))
          )}
        </div>

        <div className="flex items-center justify-between px-4 py-2.5 border-t border-zinc-800/80 bg-zinc-950 text-[10px] text-zinc-400">
          <span>کلیدهای ↑ و ↓ برای پیمایش • کلید Enter برای باز کردن</span>
          <span className="flex items-center gap-1 font-bold text-blue-400">
            <Command size={11} />
            <span>فرمان‌های کاریکسو (Ctrl+K)</span>
          </span>
        </div>
      </div>
    </div>
  );
}
export default CommandPalette;
