"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { KarixoLogo } from "@/components/ui/KarixoLogo";
import {
  Bell,
  LifeBuoy,
  LogOut,
  Menu,
  MessageSquare,
  Search,
  Settings,
  ShieldCheck,
  User,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useCurrentUser } from "@/core/hooks/useCurrentUser";
import { CapabilityNavLinks } from "@/components/specialist/capability/CapabilityNavLinks";
import { useChatUnread } from "@/core/hooks/queries/chat";
import { useUnreadNotifications } from "@/core/hooks/queries/notifications";
import { soundEngine } from "@/core/sound/soundEngine";

interface NavbarUser {
  firstName?: string;
  role?: string;
  avatarUrl?: string | null;
  isAuthenticated?: boolean;
}

interface NavbarProps {
  /** Optional override. When omitted, the live session is used. */
  user?: NavbarUser | null;
  onLogout?: () => void;
}

function roleLabel(role?: string): string {
  if (role === "client") return "کارفرما";
  if (role === "specialist") return "متخصص";
  if (role === "admin" || role === "super_admin") return "مدیریت سیستم";
  return "کاربر";
}

export function Navbar({ user: userOverride, onLogout }: NavbarProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [muted, setMuted] = useState(false);

  const router = useRouter();
  const pathname = usePathname();
  const session = useCurrentUser();
  const unreadChat = useChatUnread(session.user?.id ?? null);

  const unreadNotifications = useUnreadNotifications(session.user?.id ?? null);

  const user: NavbarUser | null =
    userOverride ??
    (session.isAuthenticated && session.user
      ? {
          firstName: session.user.firstName,
          role: session.user.role,
          avatarUrl: session.user.avatarUrl,
          isAuthenticated: true,
        }
      : null);

  const handleLogout = async () => {
    if (onLogout) {
      onLogout();
      return;
    }

    if (await session.logout()) router.replace("/");
  };

  const navLinks = [
    { href: "/explore", label: "بازار خدمات" },
    { href: "/services", label: "دسته‌بندی‌ها" },
    { href: "/specialists", label: "متخصصین" },
    { href: "/client/create-request", label: "ثبت پروژه" },
    { href: "/about", label: "درباره کاریکسو" },
  ];

  return (
    <nav className="sticky top-0 z-40 border-b border-border/80 bg-bg/80 backdrop-blur-xl transition-all">
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        <div className="flex h-16 items-center justify-between">
          <div className="flex items-center gap-8">
            <Link
              href="/"
              onClick={() => setMobileOpen(false)}
              aria-label="کاریکسو"
              className="group flex shrink-0 items-center"
            >
              <span className="relative inline-flex items-center">
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -inset-1 rounded-full bg-accent/25 opacity-0 blur-md transition-opacity group-hover:opacity-100"
                />
                <KarixoLogo size={36} priority />
              </span>
            </Link>

            <div className="hidden items-center gap-1 md:flex">
              {navLinks.map((link) => {
                const isActive = pathname === link.href;
                return (
                  <Link
                    key={link.href}
                    href={link.href}
                    className={`rounded-xl px-3.5 py-1.5 text-xs font-medium transition-all sm:text-sm ${
                      isActive
                        ? "border border-border bg-surface text-text"
                        : "text-text-muted hover:bg-surface-hover hover:text-text"
                    }`}
                  >
                    {link.label}
                  </Link>
                );
              })}
            </div>
          </div>

          <Link
            href="/search"
            aria-label="جستجوی سراسری"
            className="mx-4 hidden max-w-xs flex-1 items-center gap-2.5 rounded-xl border border-border bg-surface-muted px-4 py-2 text-xs text-text-muted transition-all hover:border-accent/40 hover:text-text-secondary lg:flex"
          >
            <Search size={15} aria-hidden="true" className="text-text-muted" />
            <span>جستجو در خدمات، متخصصین و...</span>
          </Link>

          <div className="flex items-center gap-1.5">
            <button
              onClick={() => {
                const next = soundEngine.toggleMute();
                setMuted(next);
                if (!next) soundEngine.playClick();
              }}
              aria-label={muted ? "روشن کردن صدای تعاملات" : "خاموش کردن صدای تعاملات"}
              title="فیدبک صوتی"
              className="hidden h-10 w-10 items-center justify-center rounded-xl text-text-muted transition-colors hover:bg-surface-hover hover:text-text sm:flex"
            >
              {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
            </button>

            {user?.isAuthenticated ? (
              <>
                <Link
                  href="/notifications"
                  aria-label={
                    unreadNotifications > 0
                      ? `اعلان‌ها (${unreadNotifications.toLocaleString("fa-IR")} خوانده نشده)`
                      : "اعلان‌ها"
                  }
                  className="relative rounded-xl p-2 text-text-muted transition-colors hover:bg-surface-hover hover:text-text"
                >
                  <Bell size={18} aria-hidden="true" />
                  {unreadNotifications > 0 && (
                    <span className="absolute top-1.5 right-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-danger-strong px-1 text-[9px] font-bold text-white">
                      {unreadNotifications > 9 ? "۹+" : unreadNotifications.toLocaleString("fa-IR")}
                    </span>
                  )}
                </Link>

                <Link
                  href="/chat"
                  aria-label={unreadChat ? `پیام‌ها (${unreadChat.toLocaleString("fa-IR")} خوانده نشده)` : "پیام‌ها"}
                  className="relative rounded-xl p-2 text-text-muted transition-colors hover:bg-surface-hover hover:text-text"
                >
                  <MessageSquare size={18} aria-hidden="true" />
                  {unreadChat > 0 && <span aria-hidden="true" className="absolute top-1 right-1 rounded-full bg-danger-strong px-1 text-[9px] font-bold text-white">{unreadChat > 9 ? "۹+" : unreadChat.toLocaleString("fa-IR")}</span>}
                </Link>

                <div className="relative">
                  <button
                    onClick={() => setUserMenuOpen(!userMenuOpen)}
                    aria-label="منوی حساب کاربری"
                    aria-expanded={userMenuOpen}
                    className="flex items-center gap-2 rounded-xl border border-border p-1.5 transition-colors hover:bg-surface-hover"
                  >
                    <div className="flex h-7 w-7 items-center justify-center rounded-lg border border-accent/30 bg-accent/15 text-xs font-black text-accent-bright">
                      {user.firstName?.[0] || "ک"}
                    </div>

                    <span className="hidden text-xs font-bold text-text sm:block">
                      {user.firstName || "کاربر"}
                    </span>
                  </button>

                  {userMenuOpen && (
                    <>
                      <button
                        type="button"
                        aria-label="بستن منوی کاربر"
                        tabIndex={-1}
                        className="fixed inset-0 z-10 cursor-default"
                        onClick={() => setUserMenuOpen(false)}
                      />

                      <div className="absolute top-full left-0 z-20 mt-2 w-56 overflow-hidden rounded-2xl border border-border bg-surface shadow-elevated">
                        <div className="border-b border-border bg-surface-muted p-3">
                          <p className="text-sm font-bold text-text">{user.firstName || "کاربر"}</p>
                          <p className="mt-0.5 text-xs text-accent">{roleLabel(user.role)}</p>
                        </div>

                        <div className="space-y-0.5 p-2">
                          {user.role === "client" && (
                            <Link
                              href="/client/dashboard"
                              onClick={() => setUserMenuOpen(false)}
                              className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-text-secondary transition-colors hover:bg-surface-hover hover:text-text"
                            >
                              <User size={15} aria-hidden="true" />
                              میز کار کارفرما
                            </Link>
                          )}

                          {user.role === "specialist" && (
                            <>
                              <Link
                                href="/specialist/dashboard"
                                onClick={() => setUserMenuOpen(false)}
                                className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-text-secondary transition-colors hover:bg-surface-hover hover:text-text"
                              >
                                <User size={15} aria-hidden="true" />
                                میز کار متخصص
                              </Link>
                              {/* Workspace destinations rendered from the resolved
                                  capability list: locked items stay visible with a
                                  lock affordance instead of disappearing, so the
                                  menu is a ladder and never a dead-end. The query
                                  is enabled only for a specialist session, so no
                                  other role fires a request the server would
                                  answer with 403. Presentation only — every
                                  destination re-checks server-side. */}
                              <CapabilityNavLinks
                                enabled={user.role === "specialist"}
                                onNavigate={() => setUserMenuOpen(false)}
                              />
                              <Link
                                href="/specialist/qualifications"
                                onClick={() => setUserMenuOpen(false)}
                                className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-text-secondary transition-colors hover:bg-surface-hover hover:text-text"
                              >
                                <ShieldCheck size={15} aria-hidden="true" />
                                احراز صلاحیت خدمات
                              </Link>
                            </>
                          )}

                          {user.role === "admin" && (
                            <Link
                              href="/admin/dashboard"
                              onClick={() => setUserMenuOpen(false)}
                              className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-text-secondary transition-colors hover:bg-surface-hover hover:text-text"
                            >
                              <Settings size={15} aria-hidden="true" />
                              پنل مدیریت
                            </Link>
                          )}

                          {/* Every role can reach its own ticket record: the
                              list, the conversation and the per-ticket history
                              (`/support/[id]`). Staff also get the desk entry
                              inside their own panel navigation. */}
                          <Link
                            href="/support"
                            onClick={() => setUserMenuOpen(false)}
                            className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-text-secondary transition-colors hover:bg-surface-hover hover:text-text"
                          >
                            <LifeBuoy size={15} aria-hidden="true" />
                            تیکت‌ها و سوابق پشتیبانی
                          </Link>

                          <Link
                            href="/profile"
                            onClick={() => setUserMenuOpen(false)}
                            className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-text-secondary transition-colors hover:bg-surface-hover hover:text-text"
                          >
                            <User size={15} aria-hidden="true" />
                            پروفایل و تنظیمات
                          </Link>

                          <button
                            onClick={() => {
                              setUserMenuOpen(false);
                              handleLogout();
                            }}
                            className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-danger transition-colors hover:bg-danger/10"
                          >
                            <LogOut size={15} aria-hidden="true" />
                            خروج از حساب
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </>
            ) : (
              <div className="flex items-center gap-2">
                <Link href="/login">
                  <Button variant="ghost" size="sm" className="text-xs">
                    ورود
                  </Button>
                </Link>

                <Link href="/register">
                  <Button size="sm" className="cta-shine text-xs font-bold">
                    ثبت‌نام
                  </Button>
                </Link>
              </div>
            )}

            <button
              onClick={() => setMobileOpen(!mobileOpen)}
              aria-label={mobileOpen ? "بستن منو" : "باز کردن منو"}
              aria-expanded={mobileOpen}
              className="rounded-xl border border-border p-2 text-text-muted hover:bg-surface-hover hover:text-text md:hidden"
            >
              {mobileOpen ? <X size={18} aria-hidden="true" /> : <Menu size={18} aria-hidden="true" />}
            </button>
          </div>
        </div>
      </div>

      {mobileOpen && (
        <div className="animate-fade-in space-y-1 border-t border-border bg-surface-muted/95 p-3 backdrop-blur-2xl md:hidden">
          <Link
            href="/search"
            onClick={() => setMobileOpen(false)}
            className="flex items-center gap-2 rounded-xl px-4 py-3 text-sm font-medium text-text-secondary hover:bg-surface-hover"
          >
            <Search size={16} aria-hidden="true" />
            جستجو
          </Link>
          {navLinks.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              onClick={() => setMobileOpen(false)}
              className="block rounded-xl px-4 py-3 text-sm font-medium text-text-secondary hover:bg-surface-hover hover:text-text"
            >
              {link.label}
            </Link>
          ))}
        </div>
      )}
    </nav>
  );
}
export default Navbar;
