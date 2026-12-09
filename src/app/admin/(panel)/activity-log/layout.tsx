import type { ReactNode } from "react";
import { requireServerPagePermission } from "@/app/api/_lib/page-guard";

export default async function AdminActivityLogLayout({ children }: { children: ReactNode }) {
  await requireServerPagePermission(["audit.view", "staff.roles.manage"]);
  return <>{children}</>;
}
