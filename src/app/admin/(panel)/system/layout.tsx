import type { ReactNode } from "react";
import { requireServerPagePermission } from "@/app/api/_lib/page-guard";

export default async function AdminSystemLayout({ children }: { children: ReactNode }) {
  await requireServerPagePermission(["system.status.view"]);
  return <>{children}</>;
}
