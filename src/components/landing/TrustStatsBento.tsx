import { FileCheck2, ListChecks, WalletCards } from "lucide-react";

const trustPrinciples = [
  {
    icon: FileCheck2,
    title: "هویت و صلاحیت جداگانه",
    description: "تأیید هویت به‌تنهایی مجوز انجام هر خدمت نیست؛ صلاحیت هر خدمت جداگانه بررسی می‌شود.",
  },
  {
    icon: ListChecks,
    title: "فهرست متخصصان با شرط دسترسی",
    description: "فهرست عمومی بر اساس حساب فعال، هویت تأییدشده و وضعیت در دسترس ساخته می‌شود.",
  },
  {
    icon: WalletCards,
    title: "جزئیات مالی قابل پیگیری",
    description: "وضعیت معامله و پرداخت را از مسیرهای ثبت‌شده دنبال کنید؛ کاریکسو مالک وجوه مشتری نیست.",
  },
] as const;

/** Static product behavior; intentionally contains no invented counters or reviews. */
export function TrustStatsBento() {
  return (
    <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8" aria-labelledby="trust-principles-heading">
      <div className="mb-8 max-w-2xl">
        <p className="text-xs font-bold uppercase tracking-wider text-blue-300">شفافیت و اعتماد</p>
        <h2 id="trust-principles-heading" className="mt-2 text-2xl font-black text-white sm:text-3xl">
          تصمیم‌گیری بر اساس اطلاعات قابل بررسی
        </h2>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        {trustPrinciples.map(({ icon: Icon, title, description }) => (
          <article key={title} className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5">
            <Icon size={20} className="text-blue-300" aria-hidden="true" />
            <h3 className="mt-4 text-sm font-bold text-white">{title}</h3>
            <p className="mt-2 text-xs leading-6 text-zinc-400">{description}</p>
          </article>
        ))}
      </div>
    </section>
  );
}
