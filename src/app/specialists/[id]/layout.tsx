import type { Metadata } from "next";
import type { ReactNode } from "react";

// Product profiles are publicly viewable, not part of SEO/GEO discovery.
// No profile data is serialized into metadata, sharing cards or JSON-LD.
export const metadata: Metadata = {
  title: { absolute: "پروفایل متخصص | کاریکسو" },
  description: "صفحهٔ پروفایل در فهرست متخصصان کاریکسو",
  alternates: { canonical: null },
  robots: { index: false, follow: false, nosnippet: true, noimageindex: true },
  openGraph: null,
  twitter: null,
};

export default function SpecialistProfileLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
