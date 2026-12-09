import type { ReactNode } from "react";
import { requireServerPagePermission } from "@/app/api/_lib/page-guard";

export default async function AdminSystemUsersLayout({ children }: { children: ReactNode }) {
  await requireServerPagePermission(["staff.manage", "staff.roles.manage"]);
  return <>{children}</>;
}
