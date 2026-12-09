import Link from "next/link";
import { ArrowLeft, Calculator } from "lucide-react";
import { Button } from "@/components/ui/Button";

/**
 * The former homepage estimator displayed hand-authored price ranges, invented
 * response-time/offer averages, and an unsupported accuracy percentage. Until
 * prices are derived from a documented, current source, the honest product
 * behavior is to direct customers to real specialist offers instead.
 */
export function InstantPriceEstimator() {
  return (
    <section
      id="estimator"
      className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8"
      aria-labelledby="price-estimate-heading"
    >
      <div className="rounded-3xl border border-blue-500/25 bg-gradient-to-br from-zinc-900 to-zinc-950 p-6 shadow-xl sm:p-10">
        <div className="flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="max-w-2xl">
            <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-blue-500/20 bg-blue-500/10 px-3 py-1 text-xs font-bold text-blue-300">
              <Calculator size={14} aria-hidden="true" />
              <span>قیمت‌گذاری شفاف</span>
            </div>
            <h2 id="price-estimate-heading" className="text-2xl font-black text-white sm:text-3xl">
              پیشنهاد واقعی بگیرید، نه عدد حدسی
            </h2>
            <p className="mt-3 text-sm leading-7 text-zinc-300">
              قیمت به نوع کار و شرایط پروژه بستگی دارد. کاریکسو تا زمان فراهم‌شدن دادهٔ قیمتِ قابل‌راستی‌آزمایی، میانگین یا درصد دقت ساختگی نمایش نمی‌دهد؛ مبلغ را از پیشنهادهای متخصصان فعال بررسی کنید.
            </p>
          </div>
          <div className="flex shrink-0 flex-col gap-3 sm:items-end">
            <Link href="/explore">
              <Button className="w-full rounded-xl bg-blue-600 px-5 py-3 text-sm font-bold text-white hover:bg-blue-500 sm:w-auto">
                جستجوی متخصصان
                <ArrowLeft size={16} className="mr-2" aria-hidden="true" />
              </Button>
            </Link>
            <Link href="/client/create-request" className="text-center text-xs font-medium text-zinc-300 hover:text-white">
              ثبت درخواست خدمت
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
