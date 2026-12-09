import type { Metadata } from "next";
import type { ReactNode } from "react";
import { requireServerPageRole } from "@/app/api/_lib/page-guard";
import type { Role } from "@/core/auth/rbac";

export const metadata: Metadata = {
  robots: { index: false, follow: false, noarchive: true, nosnippet: true },
};

const ALLOWED: Role[] = ["support_agent", "admin", "super_admin"];

/** Scoped to /support/desk only — the public /support page stays untouched. */
export default async function SupportDeskLayout({ children }: { children: ReactNode }) {
  await requireServerPageRole(ALLOWED, "support");
  return <>{children}</>;
}
