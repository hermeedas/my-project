import type { ReactNode } from "react";
import { requireServerPagePermission } from "@/app/api/_lib/page-guard";

export default async function FinanceReportLayout({ children }: { children: ReactNode }) {
  await requireServerPagePermission(["finance.transactions.view", "finance.settlement.manage", "finance.refund.manage"]);
  return <>{children}</>;
}
