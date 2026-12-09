import type { ReactNode } from "react";
import { requireServerPagePermission } from "@/app/api/_lib/page-guard";

export default async function AdminFeaturesLayout({ children }: { children: ReactNode }) {
  await requireServerPagePermission(["system.features.manage"]);
  return <>{children}</>;
}
