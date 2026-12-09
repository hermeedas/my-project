"use client";

import { StaffPage } from "@/components/layout/StaffPage";
import { TicketsWorkspace } from "@/components/staff/TicketsWorkspace";
import { ToastContainer } from "@/components/ui/Toast";

// ─── ADMIN · TICKETS ───────────────────────────────────────────────────────
// The supervisory view. Same workspace as the support desk plus the parts an
// administrator actually needs: the workload of every agent, team ownership
// and the queue rebalancer.
//
// Authorization is enforced by the API (`support.tickets.manage`), not by this
// page: a moderator who opens the URL without the permission gets a 403 from
// every request instead of a broken screen.

export default function AdminTicketsPage() {
  return (
    <StaffPage title="مدیریت تیکت‌ها و صف پشتیبانی" maxWidth="full">
      <ToastContainer />
      <TicketsWorkspace mode="admin" />
    </StaffPage>
  );
}
