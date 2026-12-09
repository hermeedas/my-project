import type { ReactNode } from "react";
import { requireServerPagePermission } from "@/app/api/_lib/page-guard";

export default async function AdminAnalyticsLayout({ children }: { children: ReactNode }) {
  await requireServerPagePermission(["audit.view", "admin.dashboard", "finance.transactions.view"]);
  return <>{children}</>;
}
