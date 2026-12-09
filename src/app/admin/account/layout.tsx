import type { Metadata } from "next";
import type { ReactNode } from "react";
import { requireServerPageRole } from "@/app/api/_lib/page-guard";
import type { Role } from "@/core/auth/rbac";

// ─── ACCOUNT SELF-SERVICE (all staff roles) ────────────────────────────────
// Lives OUTSIDE the `(panel)` group on purpose: the panel layout redirects a
// staff member here while `users.must_change_password` is set, so this page
// must not apply that redirect itself (it would loop forever).
//
// The guard is still the real one: an HttpOnly session, validated against the
// database, for one of the five organizational roles — and it deliberately
// ALLOWS a pending password change (`allowPendingPasswordChange`).

export const metadata: Metadata = {
  title: "تغییر رمز عبور | کاریکسو",
  robots: {
    index: false,
    follow: false,
    noarchive: true,
    nosnippet: true,
    noimageindex: true,
  },
};

const ALLOWED: Role[] = ["moderator", "support_agent", "financial_manager", "admin", "super_admin"];

export default async function AccountLayout({ children }: { children: ReactNode }) {
  await requireServerPageRole(ALLOWED, "admin", { allowPendingPasswordChange: true });
  return <>{children}</>;
}
