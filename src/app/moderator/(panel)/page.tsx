import Link from "next/link";
import { FileCheck2, Flag, LayoutDashboard, MessageSquareWarning } from "lucide-react";
import { RolePanelShell, type PanelNavItem } from "@/components/staff/RolePanelShell";

const navItems: PanelNavItem[] = [
  { href: "/moderator", label: "میز کار ناظر", icon: <LayoutDashboard size={18} /> },
  { href: "/admin/specialists", label: "بررسی متخصصان", icon: <FileCheck2 size={18} /> },
  { href: "/admin/reports", label: "گزارش‌های محتوا", icon: <Flag size={18} /> },
];

const workQueues = [
  {
    href: "/admin/specialists",
    icon: FileCheck2,
    title: "بررسی هویت و مدارک متخصصان",
    description: "صف عملیاتی پرونده‌ها را در بخش مدیریت متخصصان ببینید؛ این صفحه تعداد یا پروندهٔ نمونه نمایش نمی‌دهد.",
  },
  {
    href: "/admin/reports",
    icon: MessageSquareWarning,
    title: "گزارش‌های محتوا و تخلف",
    description: "برای بررسی گزارش‌های ثبت‌شده و اقدام روی آن‌ها به صف واقعی گزارش‌ها بروید.",
  },
];

export default function ModeratorPanel() {
  return (
    <RolePanelShell
      roleKey="moderator"
      roleLabel="ناظر محتوا"
      title="پنل نظارت و پایش محتوا"
      subtitle="دسترسی به صف‌های عملیاتی بررسی و گزارش"
      navItems={navItems}
      accent="purple"
    >
      <div className="space-y-5 font-sans">
        <p className="rounded-2xl border border-amber-500/20 bg-amber-500/5 p-4 text-sm leading-7 text-zinc-300">
          داده‌های نمونه و اقدام‌های نمایشی از میز کار حذف شده‌اند. فقط صف‌هایی را بررسی کنید که از پایگاه دادهٔ عملیاتی بارگذاری می‌شوند.
        </p>
        <div className="grid gap-4 md:grid-cols-2">
          {workQueues.map(({ href, icon: Icon, title, description }) => (
            <Link
              key={href}
              href={href}
              className="group rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 transition-colors hover:border-purple-500/40"
            >
              <Icon size={20} className="text-purple-300" aria-hidden="true" />
              <h2 className="mt-4 text-sm font-bold text-white group-hover:text-purple-200">{title}</h2>
              <p className="mt-2 text-xs leading-6 text-zinc-400">{description}</p>
              <span className="mt-4 inline-block text-xs font-bold text-purple-300">رفتن به صف ←</span>
            </Link>
          ))}
        </div>
      </div>
    </RolePanelShell>
  );
}
