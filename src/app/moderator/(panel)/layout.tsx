import type { Metadata } from "next";
import type { ReactNode } from "react";
import { requireServerPageRole } from "@/app/api/_lib/page-guard";
import type { Role } from "@/core/auth/rbac";

export const metadata: Metadata = {
  robots: { index: false, follow: false, noarchive: true, nosnippet: true },
};

const ALLOWED: Role[] = ["moderator", "admin", "super_admin"];

export default async function ModeratorLayout({ children }: { children: ReactNode }) {
  await requireServerPageRole(ALLOWED, "moderator");
  return <>{children}</>;
}
