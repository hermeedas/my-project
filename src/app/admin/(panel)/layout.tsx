import type { Metadata } from "next";
import type { ReactNode } from "react";
import { requireServerPageRole } from "@/app/api/_lib/page-guard";
import type { Role } from "@/core/auth/rbac";

export const metadata: Metadata = {
  title: "پنل مدیریت | کاریکسو",
  robots: {
    index: false,
    follow: false,
    noarchive: true,
    nosnippet: true,
    noimageindex: true,
  },
};

const ALLOWED: Role[] = ["moderator", "support_agent", "financial_manager", "admin", "super_admin"];

export default async function AdminLayout({ children }: { children: ReactNode }) {
  await requireServerPageRole(ALLOWED, "admin");
  return <>{children}</>;
}
