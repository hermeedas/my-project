import type { ReactNode } from "react";
import { requireServerPagePermission } from "@/app/api/_lib/page-guard";

export default async function AdminPermissionsLayout({ children }: { children: ReactNode }) {
  await requireServerPagePermission(["staff.roles.manage"]);
  return <>{children}</>;
}
