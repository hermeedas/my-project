import type { ReactNode } from "react";
import { requireServerPagePermission } from "@/app/api/_lib/page-guard";

export default async function AdminSettingsLayout({ children }: { children: ReactNode }) {
  await requireServerPagePermission(["system.settings.manage"]);
  return <>{children}</>;
}
