"use client";

import Link from "next/link";
import {
  BarChart3,
  History,
  LayoutDashboard,
  LifeBuoy,
  Settings,
  ShieldCheck,
  Ticket,
  UserCog,
  Users,
} from "lucide-react";
import { RolePanelShell, type PanelNavItem } from "@/components/staff/RolePanelShell";
import { TicketOversight } from "@/components/staff/TicketOversight";
import { ToastContainer } from "@/components/ui/Toast";

// ─── SUPER ADMIN · TICKET CONTROL CENTRE ───────────────────────────────────
// The supervision surface the support organisation is measured by.
//
// The queue itself belongs to the agents (`/support/desk/tickets`) and the
// operational view to administrators (`/admin/tickets`); this page is the
// supervisory layer above both: SLA health, distribution fairness, ageing,
// escalations and the per-agent ticket record.
//
// Authorization is server-side (`/api/staff/tickets/oversight` answers 403 to
// anyone who is not admin/super_admin), so the page cannot be used to read the
// performance of colleagues by a support agent who guesses the URL.

const navItems: PanelNavItem[] = [
  { href: "/super-admin", label: "داشبورد ارشد", icon: <LayoutDashboard size={18} /> },
  { href: "/super-admin/tickets", label: "نظارت بر تیکت‌ها", icon: <BarChart3 size={18} /> },
  { href: "/admin/tickets", label: "صف عملیاتی تیکت‌ها", icon: <Ticket size={18} /> },
  { href: "/admin/system-users", label: "مدیریت کارکنان", icon: <UserCog size={18} /> },
  { href: "/admin/roles", label: "نقش‌ها و دسترسی", icon: <ShieldCheck size={18} /> },
  { href: "/admin/activity-log", label: "فعالیت کارکنان", icon: <History size={18} /> },
  { href: "/admin/settings", label: "تنظیمات سیستم", icon: <Settings size={18} /> },
];

export default function SuperAdminTicketsPage() {
  return (
    <RolePanelShell
      roleKey="super_admin"
      roleLabel="مدیر ارشد"
      title="نظارت مرکزی بر تیکت‌ها و پشتیبانی"
      subtitle="سلامت SLA، عدالت در توزیع، عمر صف و سوابق کامل هر تیکت و هر کارشناس"
      navItems={navItems}
      accent="red"
    >
      <ToastContainer />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-text-muted">
          <LifeBuoy size={14} aria-hidden="true" />
          مرکز نظارت — فقط خواندنی؛ اقدامات عملیاتی در صف پشتیبانی انجام می‌شود.
        </div>
        <div className="flex items-center gap-3 text-[11px] text-text-muted">
          <Link href="/admin/tickets" className="transition-colors hover:text-text">
            صف عملیاتی
          </Link>
          <span aria-hidden="true">·</span>
          <Link href="/admin/system-users" className="transition-colors hover:text-text">
            کارکنان
            <Users size={11} className="mr-1 inline" aria-hidden="true" />
          </Link>
        </div>
      </div>

      <TicketOversight queueHref="/admin/tickets" />
    </RolePanelShell>
  );
}
