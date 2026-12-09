import type { Metadata } from "next";
import type { ReactNode } from "react";

// Organizational entry — never indexed, never treated as a public page.
export const metadata: Metadata = {
  title: { absolute: "ورود تیم پشتیبانی | کاریکسو" },
  description: "ورودی اختصاصی میز پشتیبانی کاریکسو — ورود با نام کاربری و رمز عبور سازمانی",
  robots: {
    index: false,
    follow: false,
    noarchive: true,
    nosnippet: true,
    noimageindex: true,
  },
  alternates: {
    canonical: "/support/desk/login",
  },
};

export default function LoginEntryLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
