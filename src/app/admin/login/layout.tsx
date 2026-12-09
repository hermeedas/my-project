import type { Metadata } from "next";
import type { ReactNode } from "react";

// Organizational entry — never indexed, never treated as a public page.
export const metadata: Metadata = {
  title: { absolute: "ورود مدیران و کارکنان | کاریکسو" },
  description: "ورودی اختصاصی مدیران و کارکنان کاریکسو — ورود با نام کاربری و رمز عبور سازمانی و احراز دومرحله‌ای",
  robots: {
    index: false,
    follow: false,
    noarchive: true,
    nosnippet: true,
    noimageindex: true,
  },
  alternates: {
    canonical: "/admin/login",
  },
};

export default function LoginEntryLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
