import type { Metadata } from "next";
import type { ReactNode } from "react";
import { ANY_AUTHENTICATED_ROLES, requireServerPageRole } from "@/app/api/_lib/page-guard";

export const metadata: Metadata = {
  robots: { index: false, follow: false, noarchive: true, nosnippet: true },
};

export default async function PrivateLayout({ children }: { children: ReactNode }) {
  await requireServerPageRole(ANY_AUTHENTICATED_ROLES);
  return <>{children}</>;
}
