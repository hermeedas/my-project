import Link from "next/link";
import { requireServerPagePermission } from "@/app/api/_lib/page-guard";
import { guideFor, guideSlugs } from "@/services/seo/articles";
import { pageMetadata } from "@/services/seo/metadata";
import { publicPages } from "@/services/seo/publicPages";

export default async function SeoInventoryPage() {
  await requireServerPagePermission(["admin.services.manage"], "admin");
  const entries: { path: `/${string}`; title: string; description: string; schema?: string; revision: string | null }[] = [...Object.values(publicPages).map((page) => ({ ...page, revision: null as string | null })), ...guideSlugs.map((slug) => {
    const guide = guideFor(slug)!;
    return { path: `/guides/${slug}` as const, title: `${guide.title} | کاریکسو`, description: guide.answer, schema: "Article" as const, revision: guide.dates.updatedAt };
  })];
  return <main id="main-content" className="mx-auto max-w-6xl space-y-6 px-4 py-8">
    <Link href="/admin/catalog" className="text-accent hover:underline">مدیریت کاتالوگ</Link>
    <h1 className="text-2xl font-bold">فهرست سئو و محتوای کاریکسو</h1>
    <p className="text-text-secondary">نمای کنترلِ فقط‌خواندنی صفحات مرجع و مقاله‌ها. تغییر محتوای عمومی یا قواعد ایندکس باید از طریق بازبینی کد و انتشار نسخهٔ تأییدشده انجام شود. وضعیت صفحات خدمت تابع عرضه است.</p>
    <ul className="grid gap-4 md:grid-cols-2">
      {entries.map(({ path, title, description, schema, revision }) => {
        const canonical = pageMetadata({ path, title, description }).alternates?.canonical;
        return <li key={path} className="min-w-0 space-y-2 rounded-xl border border-border bg-surface p-4">
          <h2 className="font-bold"><Link href={path} className="hover:underline">{title}</Link></h2>
          <p className="text-sm leading-relaxed text-text-secondary">{description}</p>
          <p className="break-all text-xs text-text-muted" dir="ltr">{String(canonical)}</p>
          <p className="text-xs text-text-muted">{schema ?? "WebPage"} · قابل فهرست‌گذاری روی دامنهٔ اصلی{revision && <> · بازبینی: <time dateTime={revision}>{revision}</time></>}</p>
        </li>;
      })}
    </ul>
  </main>;
}
