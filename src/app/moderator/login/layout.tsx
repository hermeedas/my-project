import type { Metadata } from "next";
import type { ReactNode } from "react";

// Organizational entry — never indexed, never treated as a public page.
export const metadata: Metadata = {
  title: { absolute: "ورود ناظران | کاریکسو" },
  description: "ورودی اختصاصی تیم نظارت کاریکسو — ورود با نام کاربری و رمز عبور سازمانی",
  robots: {
    index: false,
    follow: false,
    noarchive: true,
    nosnippet: true,
    noimageindex: true,
  },
  alternates: {
    canonical: "/moderator/login",
  },
};

export default function LoginEntryLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
