"use client";

import Link from "next/link";
import { ArrowRight, LayoutDashboard, MessageSquare, Ticket } from "lucide-react";
import { RolePanelShell, type PanelNavItem } from "@/components/staff/RolePanelShell";
import { TicketsWorkspace } from "@/components/staff/TicketsWorkspace";
import { ToastContainer } from "@/components/ui/Toast";

// ─── SUPPORT DESK · TICKETS ────────────────────────────────────────────────
// The support agent's working queue. Rendered inside the shared role shell so
// the navigation, notification bell and KPIs stay identical to the rest of the
// desk; the workspace itself is the same component the admin page mounts, so
// both teams see the exact same ticket state.

const navItems: PanelNavItem[] = [
  { href: "/support/desk", label: "میز کار پشتیبانی", icon: <LayoutDashboard size={18} /> },
  { href: "/support/desk/tickets", label: "صف تیکت‌ها", icon: <Ticket size={18} /> },
  { href: "/chat", label: "گفتگوها", icon: <MessageSquare size={18} /> },
];

export default function SupportTicketsPage() {
  return (
    <RolePanelShell
      roleKey="support_agent"
      roleLabel="پشتیبان"
      title="صف تیکت‌ها"
      subtitle="دریافت، پاسخ و پیگیری تیکت‌های کاربران با کنترل SLA و توزیع عادلانه"
      navItems={navItems}
      accent="blue"
    >
      <ToastContainer />
      <div className="mb-3 flex items-center justify-between">
        <Link
          href="/support/desk"
          className="inline-flex items-center gap-1 text-xs text-blue-400 transition-colors hover:text-blue-300"
        >
          <ArrowRight size={13} aria-hidden="true" />
          بازگشت به میز کار
        </Link>
        <span className="text-[11px] text-zinc-500">به‌روزرسانی خودکار هر ۴۵ ثانیه</span>
      </div>
      <TicketsWorkspace mode="support" />
    </RolePanelShell>
  );
}
