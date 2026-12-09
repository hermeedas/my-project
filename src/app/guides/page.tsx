import Link from "next/link";
import { AppPage } from "@/components/layout/AppPage";
import { db } from "@/db";
import { fetchCatalogSnapshot } from "@/db/catalog";
import { guideSlugs, guideFor } from "@/services/seo/articles";
import { PageSeo } from "@/components/seo/PageSeo";
import { pageMetadata } from "@/services/seo/metadata";
import { publicPages } from "@/services/seo/publicPages";

// ISR — service display names come from the live DB catalog; degrade
// gracefully to an empty list when the DB is unreachable (build-time).
export const revalidate = 3600;

const page = publicPages.guides;
export const metadata = pageMetadata(page);

const steps = [
  { title: "دامنهٔ کار را یکسان تعریف کنید", body: "بگویید کار دقیقاً از کجا شروع و کجا تمام می‌شود، کدام موارد ضروری‌اند و چه چیزهایی را خودتان تأمین می‌کنید. دو قیمت تنها وقتی قابل مقایسه‌اند که برای کار یکسان باشند." },
  { title: "هزینه‌ها را جداگانه بخواهید", body: "اجرت، هزینهٔ بازدید، مصالح یا قطعه و رفت‌وآمد را جداگانه بررسی کنید. از متخصص بپرسید هزینهٔ کار اضافه چگونه پیش از اجرا تأیید می‌شود." },
  { title: "قیمت را کنار زمان و شرایط انجام کار بسنجید", body: "تاریخ مراجعه، زمان تحویل، موارد خارج از پیشنهاد و شرایط پیگیری پس از کار را مکتوب کنید. قیمت کمتر همیشه به‌معنای پیشنهاد مناسب‌تر نیست." },
];

export default async function GuidesPage() {
  let services: { slug: string; name: string }[] = [];
  try {
    const snapshot = await fetchCatalogSnapshot(db, { activeOnly: true });
    const bySlug = new Map(snapshot.map((sp) => [sp.slug, sp]));
    services = guideSlugs.flatMap((slug) => {
      const service = bySlug.get(slug);
      return service ? [{ slug, name: service.name }] : [];
    });
  } catch {
    // Build-time without a reachable DB — ISR will fill this in at runtime.
  }
  return (
    <AppPage footer maxWidth="5xl">
      <PageSeo page={page} crumbs={[page]} />
      <article className="space-y-10 py-6 sm:py-10">
        <header className="space-y-4">
          <h1 className="text-3xl font-black leading-relaxed sm:text-4xl">{page.title.replace(" | کاریکسو", "")}</h1>
          <p className="max-w-3xl leading-loose text-text-secondary">برای خدمات خانگی و ساختمانی معمولاً یک نرخ ثابت و قابل تعمیم وجود ندارد. این راهنما کمک می‌کند درخواست قابل‌برآورد بنویسید و کنار مبلغ، دامنهٔ کار و شرایط اجرا را هم بررسی کنید.</p>
        </header>
        <section className="space-y-4" aria-labelledby="compare-guide">
          <h2 id="compare-guide" className="text-xl font-bold">قبل از انتخاب متخصص این سه مورد را بررسی کنید</h2>
          <ol className="grid list-none gap-4 sm:grid-cols-3">
            {steps.map(({ title, body }) => <li key={title} className="rounded-2xl border border-border bg-surface p-5">
              <h3 className="mb-2 font-bold">{title}</h3><p className="text-sm leading-loose text-text-secondary">{body}</p>
            </li>)}
          </ol>
        </section>
        <section className="space-y-4" aria-labelledby="service-guides">
          <h2 id="service-guides" className="text-xl font-bold">راهنمای هر خدمت</h2>
          <ul className="grid gap-4 sm:grid-cols-2">
            {services.map(({ slug, name }) => {
              const guide = guideFor(slug)!;
              return <li key={slug} id={slug} className="scroll-mt-24 space-y-3 rounded-2xl border border-border bg-surface p-5">
                <h3 className="font-bold"><Link className="hover:underline" href={`/guides/${slug}`}>{guide.title}</Link></h3>
                <p className="text-sm leading-loose text-text-secondary">{guide.answer}</p>
                <Link className="inline-block text-sm text-accent hover:underline" href={`/service/${slug}`}>مشاهدهٔ صفحهٔ {name}</Link>
              </li>;
            })}
          </ul>
          <p className="text-sm leading-loose text-text-secondary">موجود بودن یک دسته به‌معنای حضور متخصص در همهٔ شهرها یا تضمین دریافت پیشنهاد نیست. وضعیت هر خدمت را در صفحهٔ خودش بررسی کنید.</p>
          <Link href="/services" className="inline-block text-accent hover:underline">مشاهدهٔ دسته‌بندی همهٔ خدمات</Link>
        </section>
      </article>
    </AppPage>
  );
}
