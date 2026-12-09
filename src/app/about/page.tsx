import Link from "next/link";
import { AppPage } from "@/components/layout/AppPage";
import { PageSeo } from "@/components/seo/PageSeo";
import { pageMetadata } from "@/services/seo/metadata";
import { publicPages } from "@/services/seo/publicPages";

const page = publicPages.about;
export const metadata = pageMetadata(page);
const answers = [
  { title: "کاریکسو چیست؟", answer: "کاریکسو یک بازار آنلاین فارسی برای ارتباط متقاضیان خدمات و متخصصان در ایران است. کاریکسو خودش مجری خدمت نیست. وظیفهٔ پلتفرم فراهم کردن مسیر ثبت درخواست، دریافت و مقایسهٔ پیشنهاد و پیگیری مراحل توافق است." },
  { title: "برای چه کارهایی می‌توانم درخواست ثبت کنم؟", answer: "دسته‌های کاریکسو شامل خدمات خانه و ساختمان، تعمیرات، حمل‌ونقل، خودرو و خدمات دیجیتال است. وجود یک عنوان در فهرست به‌معنای عرضه در همهٔ شهرها نیست. صفحهٔ خدمت را برای وضعیت موجود و شرایط سفارش ببینید." },
  { title: "کاریکسو چگونه کار می‌کند؟", answer: "کارفرما محدودهٔ کار، محل کلی و زمان مدنظر را در درخواست توضیح می‌دهد. متخصص واجد شرایط می‌تواند پیشنهاد بدهد. کارفرما پیش از توافق باید دامنهٔ کار، اجرت، موارد خارج از پیشنهاد و شرایط پیگیری را بررسی کند." },
  { title: "تأیید هویت یا ثبت پرداخت چه معنایی دارد؟", answer: "تأیید هویت، تضمین نتیجهٔ کار یا تأیید مهارت در هر خدمت نیست. روش پرداخت و تسویه به خدمت و توافق بستگی دارد. کاریکسو بانک یا کیف پول بانکی نیست؛ در صورت اختلاف، مسیر رسیدگی در شرایط استفاده توضیح داده شده است." },
];

export default function AboutPage() {
  return <AppPage maxWidth="4xl" footer>
    <PageSeo page={page} crumbs={[page]} />
    <article className="space-y-8 py-6 leading-loose">
      <header><h1 className="text-3xl font-black sm:text-4xl">دربارهٔ کاریکسو</h1></header>
      {answers.map(({ title, answer }, i) => <section key={title} aria-labelledby={`about-${i}`} className="space-y-2">
        <h2 id={`about-${i}`} className="text-xl font-bold">{title}</h2><p className="text-text-secondary">{answer}</p>
      </section>)}
      <nav aria-label="اطلاعات و مسیر ادامه" className="flex flex-wrap gap-4 text-accent">
        {[publicPages.services, publicPages.guides, publicPages.faq, publicPages.terms, publicPages.contact].map(({ path, label }) => <Link key={path} className="hover:underline" href={path}>{label}</Link>)}
      </nav>
    </article>
  </AppPage>;
}
