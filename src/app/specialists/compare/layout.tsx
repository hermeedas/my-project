import { siteOrigin as baseUrl } from "@/services/seo/site";
import type { Metadata } from "next";
import type { ReactNode } from "react";

// The compare tool is an interactive utility with no unique, stable indexable
// content (its content is user-selected specialists). Keep it out of the index.
export const metadata: Metadata = {
  title: { absolute: "مقایسه متخصصین | کاریکسو" },
  description: "ابزار مقایسه متخصصین کاریکسو",
  alternates: { canonical: `${baseUrl}/specialists` },
  robots: { index: false, follow: true },
};

export default function CompareLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
