import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "جستجو | کاریکسو",
  description: "جستجو در خدمات، متخصصین و دسته‌بندی‌های کاریکسو",
  robots: {
    index: false,
    follow: true,
    noarchive: true,
  },
  alternates: {
    canonical: "/search",
  },
};

export default function SearchLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
