"use client";

import { StaffPage } from "@/components/layout/StaffPage";
import { TicketOversight } from "@/components/staff/TicketOversight";
import { ToastContainer } from "@/components/ui/Toast";

// ─── ADMIN · TICKET OVERSIGHT ──────────────────────────────────────────────
// The same supervision dashboard the super admin sees, reachable from the
// administration panel so an operationally-involved admin does not have to
// switch panels. One component, one API, one definition of "healthy".
//
// Read-only: the supervisor's actions stay in `/admin/tickets`.

export default function AdminTicketsOversightPage() {
  return (
    <StaffPage
      title="نظارت بر تیکت‌ها و عملکرد پشتیبانی"
      backHref="/admin/tickets"
      backLabel="مدیریت تیکت‌ها"
      maxWidth="full"
    >
      <ToastContainer />
      <div className="p-4 sm:p-6">
        <TicketOversight queueHref="/admin/tickets" />
      </div>
    </StaffPage>
  );
}
