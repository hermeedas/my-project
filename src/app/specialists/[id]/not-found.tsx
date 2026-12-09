import type { Metadata } from "next";
import Link from "next/link";
import { Search } from "lucide-react";
import { Button } from "@/components/ui/Button";

export const metadata: Metadata = {
  title: { absolute: "متخصص یافت نشد | کاریکسو" },
  robots: { index: false, follow: true, noarchive: true, nosnippet: true },
};

export default function SpecialistNotFound() {
  return (
    <div className="min-h-[60vh] flex flex-col items-center justify-center text-center px-4 py-16 gap-4">
      <Search size={48} className="text-text-faint" aria-hidden="true" />
      <h1 className="text-xl sm:text-2xl font-bold text-text">متخصص مورد نظر یافت نشد</h1>
      <p className="text-xs sm:text-sm text-text-secondary max-w-md">
        ممکن است این پروفایل حذف شده باشد، در دسترس عموم نباشد یا هنوز بررسی نشده باشد.
      </p>
      <Link href="/specialists">
        <Button variant="outline">بازگشت به فهرست متخصصین</Button>
      </Link>
    </div>
  );
}
