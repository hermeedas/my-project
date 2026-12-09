"use client";

// ─── CENTRAL DASHBOARD MODULE REGISTRY (Phase 3) ────────────────────────────
// ONE engine, not fourteen dashboards. Every module the specialist workspace can
// show is declared here exactly once, keyed by capability; the dashboard maps
// over this list and lets the server-resolved capability state decide whether
// each module renders, renders locked, or is not rendered at all.
//
// WHY THIS IS THE FIX FOR THE "DUPLICATED DASHBOARDS" PROBLEM
//   A per-service dashboard has to be written once per service family and then
//   kept in sync forever. Here the service dimension is DATA: the capability
//   resolver already folds "which services did this specialist claim, and what
//   workflow do they use" into each capability's state (§G.2 row 20), so the same
//   module list serves an appointment-only cleaner and a multi-day project
//   contractor — the difference is which modules come back hidden.
//
// PRESENTATION ONLY. This file decides nothing about permission. It is a render
// order and a set of labels; the state comes from the server and the action is
// re-checked server-side at click time.

import type { ReactNode } from "react";
import {
  BadgeCheck,
  Banknote,
  Briefcase,
  CalendarDays,
  FileText,
  Layers,
  MessageSquare,
  Search,
  ShieldCheck,
  UserCircle,
  Wallet,
} from "lucide-react";
import type { CapabilityStateDto } from "@/core/hooks/queries/capabilities";

export interface CapabilityModuleMeta {
  /** The capability key this module renders. */
  key: string;
  titleFa: string;
  /** One-line summary kept visible while the module is locked. */
  summaryFa: string;
  icon: ReactNode;
  /** Deep link on the locked header (usually the module's own page). */
  href?: string | null;
  /**
   * Render rank. Lower renders higher on the page. Deliberately ordered as a
   * LADDER: the things a brand-new specialist can do come first, so the page is
   * never empty and never opens with a wall of locks.
   */
  order: number;
  /**
   * Modules in the primary group render as full-width sections; the rest render
   * inside the compact grid. This keeps the page scannable at any lock state.
   */
  group: "primary" | "grid";
}

/**
 * Capabilities rendered by a DEDICATED component rather than a generic card, so
 * they must not also appear in the list below (that would render them twice).
 *
 * `service_workflow` → `<WorkflowPanel>`, which groups the specialist's services
 * by their persisted workflow category and shows per-service pricing. The
 * capability key is unchanged and still resolved and enforced server-side; only
 * the presentation is specialised.
 */
export const DEDICATED_MODULE_CAPABILITIES: readonly string[] = ["service_workflow"];

export const CAPABILITY_MODULES: readonly CapabilityModuleMeta[] = [
  // ── Primary ladder ──────────────────────────────────────────────────────
  {
    key: "documents",
    titleFa: "احراز هویت و مدارک",
    summaryFa: "بارگذاری کارت ملی، عکس سلفی و پروانه کسب برای بررسی",
    icon: <ShieldCheck size={18} aria-hidden="true" />,
    href: "/specialist/verification",
    order: 10,
    group: "primary",
  },
  {
    key: "qualifications",
    titleFa: "احراز صلاحیت خدمات",
    summaryFa: "وضعیت تاییدیه هر خدمت و مدارکی که هر کدام نیاز دارد",
    icon: <BadgeCheck size={18} aria-hidden="true" />,
    href: "/specialist/qualifications",
    order: 20,
    group: "primary",
  },
  {
    key: "services",
    titleFa: "خدمات و نحوه ارائه",
    summaryFa: "انتخاب خدمات و تنظیم قیمت، ودیعه و نحوه رزرو هر کدام",
    icon: <Layers size={18} aria-hidden="true" />,
    href: "/specialist/services",
    order: 30,
    group: "primary",
  },
  {
    key: "offers",
    titleFa: "پیشنهادها",
    summaryFa: "ارسال قیمت و پیشنهاد روی درخواست‌های مشتریان",
    icon: <FileText size={18} aria-hidden="true" />,
    href: "/specialist/offers",
    order: 40,
    group: "primary",
  },
  {
    key: "booking",
    titleFa: "رزروها",
    summaryFa: "دریافت، تایید و مدیریت رزروهای مشتریان",
    icon: <CalendarDays size={18} aria-hidden="true" />,
    href: "/specialist/bookings",
    order: 50,
    group: "primary",
  },
  {
    key: "jobs",
    titleFa: "پروژه‌های در حال اجرا",
    summaryFa: "شروع، پیشبرد و تکمیل کارهای در دست اجرا",
    icon: <Briefcase size={18} aria-hidden="true" />,
    href: "/specialist/projects",
    order: 60,
    group: "primary",
  },

  // ── Supporting grid ─────────────────────────────────────────────────────
  {
    key: "opportunities",
    titleFa: "فرصت‌های بازار",
    summaryFa: "درخواست‌های باز کارفرمایان در شهر و دسته شما",
    icon: <Search size={18} aria-hidden="true" />,
    href: "/specialist/opportunities",
    order: 70,
    group: "grid",
  },
  {
    key: "calendar",
    titleFa: "تقویم و ساعات کاری",
    summaryFa: "تنظیم بازه‌های قابل رزرو و ساعات کاری",
    icon: <CalendarDays size={18} aria-hidden="true" />,
    href: "/specialist/booking",
    order: 80,
    group: "grid",
  },
  {
    key: "pricing",
    titleFa: "قیمت‌گذاری",
    summaryFa: "تعیین تعرفه و قیمت هر خدمت",
    icon: <Banknote size={18} aria-hidden="true" />,
    href: "/specialist/services",
    order: 100,
    group: "grid",
  },
  {
    key: "portfolio",
    titleFa: "نمونه‌کارها",
    summaryFa: "افزودن نمونه کار و تصویر پروژه‌های انجام‌شده",
    icon: <UserCircle size={18} aria-hidden="true" />,
    href: "/specialist/profile",
    order: 110,
    group: "grid",
  },
  {
    key: "wallet",
    titleFa: "درآمد و کیف پول",
    summaryFa: "مشاهده درآمد، تراکنش‌ها و موجودی قابل برداشت",
    icon: <Wallet size={18} aria-hidden="true" />,
    href: "/specialist/earnings",
    order: 120,
    group: "grid",
  },
  {
    key: "payout",
    titleFa: "برداشت وجه",
    summaryFa: "انتقال درآمد به حساب بانکی تاییدشده",
    icon: <Banknote size={18} aria-hidden="true" />,
    href: "/specialist/bank-cards",
    order: 130,
    group: "grid",
  },
  {
    key: "analytics",
    titleFa: "اعتبار و آمار",
    summaryFa: "امتیاز اعتماد، عملکرد و گزارش پروفایل",
    icon: <ShieldCheck size={18} aria-hidden="true" />,
    href: "/specialist/trust",
    order: 140,
    group: "grid",
  },
  {
    key: "messages",
    titleFa: "پیام‌ها",
    summaryFa: "گفتگو با مشتریان و پشتیبانی",
    icon: <MessageSquare size={18} aria-hidden="true" />,
    href: "/chat",
    order: 150,
    group: "grid",
  },
];

/** Lookup by capability key. */
export const CAPABILITY_MODULE_BY_KEY: ReadonlyMap<string, CapabilityModuleMeta> = new Map(
  CAPABILITY_MODULES.map((module) => [module.key, module])
);

/** The registry in render order, split by layout group. */
export function orderedModules(group?: CapabilityModuleMeta["group"]): CapabilityModuleMeta[] {
  return CAPABILITY_MODULES.filter((module) => !group || module.group === group).sort(
    (a, b) => a.order - b.order
  );
}

/**
 * Capabilities the registry renders. Anything registered server-side but absent
 * here is intentionally not a dashboard module (`profile`, `notifications`,
 * `support` live in the navbar and the profile page rather than as cards), so
 * this is a projection, not a mismatch.
 */
export function moduleCapabilityKeys(): string[] {
  return CAPABILITY_MODULES.map((module) => module.key);
}

/** Pair a module with its server-resolved state (or null while loading). */
export function withState(
  modules: readonly CapabilityModuleMeta[],
  capabilities: CapabilityStateDto[] | undefined
): { module: CapabilityModuleMeta; capability: CapabilityStateDto | null }[] {
  const byKey = new Map((capabilities ?? []).map((c) => [c.key, c]));
  return modules.map((module) => ({ module, capability: byKey.get(module.key) ?? null }));
}
