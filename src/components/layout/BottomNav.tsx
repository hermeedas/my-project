"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  FileText,
  MessageSquare,
  User,
  Bell,
  Search,
  Users,
  DollarSign,
  Briefcase,
  LifeBuoy,
} from "lucide-react";
import { useCurrentUser } from "@/core/hooks/useCurrentUser";
import { useChatUnread } from "@/core/hooks/queries/chat";
import { useUnreadNotifications } from "@/core/hooks/queries/notifications";
import type { Role } from "@/core/auth/rbac";

interface NavItem {
  href: string;
  icon: React.ReactNode;
  label: string;
  /** Show a live unread badge on this item. */
  badgeKey?: "notifications" | "chat";
}

/** Routes where a fixed bottom bar would hurt the experience. */
const HIDDEN_PREFIXES = ["/login", "/register", "/payment-gateway", "/chat"];

function getNavItems(role: Role): NavItem[] {
  switch (role) {
    case "client":
      return [
        { href: "/client/dashboard", icon: <LayoutDashboard size={20} />, label: "داشبورد" },
        { href: "/client/requests", icon: <FileText size={20} />, label: "درخواست‌ها" },
        { href: "/chat", icon: <MessageSquare size={20} />, label: "پیام‌ها", badgeKey: "chat" },
        { href: "/notifications", icon: <Bell size={20} />, label: "اعلان‌ها", badgeKey: "notifications" },
        { href: "/profile", icon: <User size={20} />, label: "پروفایل" },
      ];

    case "specialist":
      return [
        { href: "/specialist/dashboard", icon: <LayoutDashboard size={20} />, label: "داشبورد" },
        { href: "/specialist/opportunities", icon: <Search size={20} />, label: "فرصت‌ها" },
        { href: "/specialist/offers", icon: <Briefcase size={20} />, label: "پیشنهادها" },
        { href: "/chat", icon: <MessageSquare size={20} />, label: "پیام‌ها", badgeKey: "chat" },
        { href: "/specialist/profile", icon: <User size={20} />, label: "پروفایل" },
      ];

    case "moderator":
    case "support_agent":
      return [
        { href: "/admin/dashboard", icon: <LayoutDashboard size={20} />, label: "داشبورد" },
        { href: "/admin/tickets", icon: <LifeBuoy size={20} />, label: "تیکت‌ها" },
        { href: "/admin/disputes", icon: <FileText size={20} />, label: "اختلافات" },
        { href: "/profile", icon: <User size={20} />, label: "پروفایل" },
      ];

    case "financial_manager":
      return [
        { href: "/admin/dashboard", icon: <LayoutDashboard size={20} />, label: "داشبورد" },
        { href: "/admin/finance", icon: <DollarSign size={20} />, label: "مالی" },
        { href: "/admin/reports/finance", icon: <FileText size={20} />, label: "گزارش‌ها" },
        { href: "/profile", icon: <User size={20} />, label: "پروفایل" },
      ];

    case "admin":
    case "super_admin":
      return [
        { href: "/admin/dashboard", icon: <LayoutDashboard size={20} />, label: "داشبورد" },
        { href: "/admin/users", icon: <Users size={20} />, label: "کاربران" },
        { href: "/admin/finance", icon: <DollarSign size={20} />, label: "مالی" },
        { href: "/admin/tickets", icon: <LifeBuoy size={20} />, label: "تیکت‌ها" },
        { href: "/profile", icon: <User size={20} />, label: "پروفایل" },
      ];

    default:
      return [];
  }
}

function isItemActive(pathname: string, href: string): boolean {
  if (pathname === href) return true;
  // Treat nested routes as active, but keep dashboards from swallowing siblings.
  return pathname.startsWith(`${href}/`);
}

export function BottomNav() {
  const pathname = usePathname();
  const { user, isAuthenticated, isLoading } = useCurrentUser();

  const hiddenByRoute = HIDDEN_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );

  const unreadChat = useChatUnread(!hiddenByRoute ? user?.id ?? null : null);

  const unreadNotifications = useUnreadNotifications(!hiddenByRoute ? user?.id ?? null : null);

  // Guests, loading state, and excluded routes render nothing.
  if (isLoading || !isAuthenticated || !user || hiddenByRoute) return null;

  const items = getNavItems(user.role);
  if (items.length === 0) return null;

  return (
    <>
      {/* Keeps page content from hiding behind the floating bar on mobile. */}
      <div aria-hidden="true" className="lg:hidden h-[76px]" />

      {/* Viewport-centered pill. `inset-x-0` + equal `px-2` gutters pins both
          physical edges to the viewport (RTL-safe, no scrollbar-width units).
          The inner `max-w-[26rem]` is flex-centered so left gutter === right
          gutter at every mobile width. Safe-area only shifts the bottom. */}
      <nav
        aria-label="ناوبری اصلی موبایل"
        className="lg:hidden pointer-events-none fixed inset-x-0 z-40 flex justify-center px-2"
        style={{ bottom: "calc(env(safe-area-inset-bottom, 0px) + 0.5rem)" }}
      >
        <div className="pointer-events-auto w-full max-w-[26rem] rounded-2xl border border-border bg-bg/95 backdrop-blur-xl shadow-[0_12px_40px_rgba(0,0,0,0.55)]">
          <div className="flex items-stretch justify-around px-1 py-1.5">
            {items.map((item) => {
              const active = isItemActive(pathname, item.href);
              const badge = item.badgeKey === "notifications" ? unreadNotifications : item.badgeKey === "chat" ? unreadChat : 0;

              return (
                <Link
                  key={item.href}
                  href={item.href as never}
                  aria-label={badge > 0 ? `${item.label} (${badge.toLocaleString("fa-IR")} خوانده نشده)` : item.label}
                  aria-current={active ? "page" : undefined}
                  className={`relative flex flex-1 flex-col items-center justify-center gap-1 rounded-xl py-2
                    transition-colors ${
                      active
                        ? "text-accent"
                        : "text-text-muted hover:text-text-secondary active:bg-surface"
                    }`}
                >
                  <span className="relative">
                    {item.icon}
                    {badge > 0 && (
                      <span
                        className="absolute -top-1.5 -left-2 min-w-[16px] h-4 px-1 rounded-full bg-danger-strong
                          text-[9px] font-bold text-white flex items-center justify-center"
                      >
                        {badge > 9 ? "۹+" : badge.toLocaleString("fa-IR")}
                      </span>
                    )}
                  </span>

                  <span className="text-[10px] leading-none">{item.label}</span>

                  {active && (
                    <span className="absolute top-0 h-0.5 w-8 rounded-full bg-accent" />
                  )}
                </Link>
              );
            })}
          </div>
        </div>
      </nav>
    </>
  );
}
