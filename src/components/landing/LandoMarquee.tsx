const MARKETPLACE_POINTS = [
  "بازار خدمات کاریکسو",
  "پروفایل متخصصان احراز هویت‌شده",
  "صلاحیت هر خدمت جداگانه بررسی می‌شود",
  "وضعیت مالی قابل پیگیری",
  "ثبت درخواست و دریافت پیشنهاد",
] as const;

/** A lightweight, non-animated strip; avoids continuous motion and unsupported reach claims. */
export function LandoMarquee() {
  return (
    <section
      aria-label="ویژگی‌های بازار خدمات کاریکسو"
      className="w-full min-w-0 max-w-full overflow-hidden border-y border-zinc-800/80 bg-zinc-950 px-4 py-4 font-sans"
    >
      <ul className="mx-auto flex max-w-7xl flex-wrap items-center justify-center gap-x-6 gap-y-3">
        {MARKETPLACE_POINTS.map((item) => (
          <li key={item} className="flex items-center gap-3 text-center text-xs font-bold text-zinc-300 sm:text-sm">
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-blue-400" />
            {item}
          </li>
        ))}
      </ul>
    </section>
  );
}

export default LandoMarquee;
