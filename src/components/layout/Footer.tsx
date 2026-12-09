import Link from "next/link";
import { Mail, Clock } from "lucide-react";
import { KarixoLogo } from "@/components/ui/KarixoLogo";
import { EnamadSeal } from "@/components/layout/EnamadSeal";

function getCurrentJalaliYear(): string {
  try {
    const f = new Intl.DateTimeFormat("fa-IR-u-ca-persian", { year: "numeric" });
    return f.format(new Date());
  } catch {
    return String(new Date().getFullYear() - 621);
  }
}

const currentJalaliYear = getCurrentJalaliYear();

export function Footer() {
  return (
    <footer className="relative mt-auto overflow-hidden border-t border-border bg-bg">
      <div className="pointer-events-none absolute bottom-0 left-1/2 h-32 w-3/4 -translate-x-1/2 bg-accent/5 blur-3xl" />

      <div className="relative z-10 mx-auto max-w-7xl px-4 py-14 sm:px-6">
        <div className="grid grid-cols-1 gap-10 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-4">
            <Link href="/" aria-label="کاریکسو" className="inline-flex items-center">
              <KarixoLogo size={32} />
            </Link>
            <p className="text-xs leading-relaxed text-text-secondary sm:text-sm">
              بازار خدمات آنلاین برای ارتباط مشتریان با متخصصان. جزئیات قرارداد و وضعیت مالی معامله از مسیرهای ثبت‌شده قابل پیگیری است.
            </p>
            {/* eNamad trust mark — the seal is issued for the domain and is the
                credential Iranian visitors check before paying, so it sits with
                the brand column rather than buried in the legal links row. */}
            <EnamadSeal className="pt-1" />
          </div>

          <div>
            <h4 className="mb-4 flex items-center gap-2 text-sm font-bold text-text">
              <span className="h-1.5 w-1.5 rounded-full bg-accent" />
              خدمات پرطرفدار
            </h4>
            <ul className="space-y-2.5 text-xs sm:text-sm">
              <li>
                <Link href="/services/facilities" className="text-text-secondary transition-colors hover:text-accent">
                  تاسیسات و سرمایش/گرمایش
                </Link>
              </li>
              <li>
                <Link href="/services/building-repair" className="text-text-secondary transition-colors hover:text-accent">
                  تعمیرات و بازسازی ساختمان
                </Link>
              </li>
              <li>
                <Link href="/services/cleaning" className="text-text-secondary transition-colors hover:text-accent">
                  خدمات بهداشت و نظافت
                </Link>
              </li>
              <li>
                <Link href="/services/digital" className="text-text-secondary transition-colors hover:text-accent">
                  خدمات دیجیتال، وب و سئو
                </Link>
              </li>
              <li>
                <Link href="/services" className="font-medium text-accent-bright hover:text-white">
                  مشاهده همه دسته‌بندی‌ها
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <h4 className="mb-4 flex items-center gap-2 text-sm font-bold text-text">
              <span className="h-1.5 w-1.5 rounded-full bg-accent" />
              دسترسی سریع
            </h4>
            <ul className="space-y-2.5 text-xs sm:text-sm">
              <li>
                <Link href="/explore" className="text-text-secondary transition-colors hover:text-accent">
                  کاوش در بازار پروژه‌ها
                </Link>
              </li>
              <li>
                <Link href="/specialists" className="text-text-secondary transition-colors hover:text-accent">
                  فهرست متخصصان احراز شده
                </Link>
              </li>
              <li>
                <Link href="/about" className="text-text-secondary transition-colors hover:text-accent">
                  درباره کاریکسو
                </Link>
              </li>
              <li>
                <Link href="/guides" className="text-text-secondary transition-colors hover:text-accent">
                  راهنمای قیمت خدمات
                </Link>
              </li>
              <li>
                <Link href="/faq" className="text-text-secondary transition-colors hover:text-accent">
                  سوالات متداول
                </Link>
              </li>
              <li>
                <Link href="/terms" className="text-text-secondary transition-colors hover:text-accent">
                  قوانین، پرداخت و تسویه
                </Link>
              </li>
              <li>
                <Link href="/privacy" className="text-text-secondary transition-colors hover:text-accent">
                  حریم خصوصی
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <h4 className="mb-4 flex items-center gap-2 text-sm font-bold text-text">
              <span className="h-1.5 w-1.5 rounded-full bg-accent" />
              مرکز پشتیبانی
            </h4>
            <ul className="space-y-3 text-xs sm:text-sm">
              <li className="flex items-center gap-2.5 text-text-secondary">
                <Mail size={15} aria-hidden="true" className="shrink-0 text-accent" />
                <span>support@karixo.ir</span>
              </li>
              <li className="flex items-center gap-2.5 text-text-secondary">
                <Clock size={15} aria-hidden="true" className="shrink-0 text-accent" />
                <span>شنبه تا پنجشنبه ۹ الی ۱۸</span>
              </li>
              <li>
                <Link href="/contact" className="font-medium text-accent transition-colors hover:text-accent-hover">
                  صفحه تماس و ارتباط با ما
                </Link>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-12 flex flex-col items-center justify-between gap-4 border-t border-border pt-6 sm:flex-row">
          <p className="text-xs text-text-muted">© {currentJalaliYear} کاریکسو. تمامی حقوق محفوظ است.</p>

          <div className="flex items-center gap-3">
            <Link href="/privacy" className="text-[11px] text-text-faint transition-colors hover:text-text-secondary">
              حریم خصوصی
            </Link>
            <span className="text-border-light">|</span>
            <Link href="/terms" className="text-[11px] text-text-faint transition-colors hover:text-text-secondary">
              قوانین
            </Link>
            <span className="text-border-light">|</span>
            <Link href="/contact" className="text-[11px] text-text-faint transition-colors hover:text-text-secondary">
              تماس
            </Link>
            <span className="text-border-light">|</span>
            {/* Staff sign-in is deliberately a low-profile link: each
                organizational audience has its own entry under /admin,
                /super-admin, /moderator, /finance and /support/desk. */}
            <Link
              href="/admin/login"
              className="text-[11px] text-text-faint transition-colors hover:text-text-secondary"
            >
              ورود کارکنان
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
export default Footer;
