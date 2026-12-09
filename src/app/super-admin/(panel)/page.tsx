import Link from "next/link";
import {
  Activity,
  BarChart3,
  History,
  LayoutDashboard,
  LifeBuoy,
  Lock,
  Settings,
  ShieldCheck,
  ToggleLeft,
  UserCog,
} from "lucide-react";
import { RolePanelShell, type PanelNavItem } from "@/components/staff/RolePanelShell";

const navItems: PanelNavItem[] = [
  { href: "/super-admin", label: "داشبورد ارشد", icon: <LayoutDashboard size={18} /> },
  { href: "/super-admin/tickets", label: "نظارت بر تیکت‌ها", icon: <LifeBuoy size={18} /> },
  { href: "/admin/system-users", label: "مدیریت کارکنان", icon: <UserCog size={18} /> },
  { href: "/admin/roles", label: "مدیریت نقش‌ها", icon: <ShieldCheck size={18} /> },
  { href: "/admin/permissions", label: "مدیریت مجوزها", icon: <Lock size={18} /> },
  { href: "/admin/settings", label: "تنظیمات سیستم", icon: <Settings size={18} /> },
  { href: "/admin/features", label: "Feature Flags", icon: <ToggleLeft size={18} /> },
  { href: "/admin/system", label: "سلامت سیستم", icon: <Activity size={18} /> },
  { href: "/admin/activity-log", label: "فعالیت کارکنان", icon: <History size={18} /> },
  { href: "/admin/analytics", label: "گزارش کسب‌وکار", icon: <BarChart3 size={18} /> },
];

const operationalLinks = [
  { href: "/admin/system", icon: Activity, title: "سلامت سرویس‌ها", description: "وضعیت جاری سرویس‌های متصل را از پایش عملیاتی بررسی کنید." },
  { href: "/admin/activity-log", icon: History, title: "لاگ ممیزی", description: "رویدادهای ثبت‌شدهٔ واقعی را بررسی کنید؛ این صفحه رویداد نمونه تولید نمی‌کند." },
];

export default function SuperAdminPanel() {
  return (
    <RolePanelShell
      roleKey="super_admin"
      roleLabel="مدیر ارشد"
      title="مرکز فرماندهی مدیر ارشد"
      subtitle="دسترسی به پایش، لاگ ممیزی و تنظیمات عملیاتی"
      navItems={navItems}
      accent="red"
    >
      <div className="space-y-5 font-sans">
        <p className="rounded-2xl border border-amber-500/20 bg-amber-500/5 p-4 text-sm leading-7 text-zinc-300">
          رویدادهای امنیتی نمونه و دکمه‌های نمایشی پشتیبان‌گیری/بازیابی حذف شده‌اند. وضعیت یا عملیات فقط زمانی اعلام می‌شود که از سرویس عملیاتی مربوطه دریافت شود.
        </p>
        <div className="grid gap-4 md:grid-cols-2">
          {operationalLinks.map(({ href, icon: Icon, title, description }) => (
            <Link
              key={href}
              href={href}
              className="group rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 transition-colors hover:border-red-500/40"
            >
              <Icon size={20} className="text-red-300" aria-hidden="true" />
              <h2 className="mt-4 text-sm font-bold text-white group-hover:text-red-200">{title}</h2>
              <p className="mt-2 text-xs leading-6 text-zinc-400">{description}</p>
              <span className="mt-4 inline-block text-xs font-bold text-red-300">مشاهده ←</span>
            </Link>
          ))}
        </div>
        <section className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5">
          <h2 className="text-sm font-bold text-white">پشتیبان‌گیری و بازیابی</h2>
          <p className="mt-2 text-xs leading-6 text-zinc-400">
            اجرای بک‌آپ یا بازیابی از این پنل فعال نیست؛ تا زمانی که سرویس واقعی و ممیزی‌شده متصل نشود، هیچ دکمه یا پیام موفقیت نمایشی ارائه نمی‌شود.
          </p>
        </section>
      </div>
    </RolePanelShell>
  );
}
