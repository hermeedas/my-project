// ─── KARIXO SEO COPY GENERATOR (Persian) ────────────────────────────────────
// Produces UNIQUE, truthful Persian metadata + on-page copy for service and
// service×location pages, derived entirely from the live DB catalog + real supply
// data. No fabricated stats, no keyword-stuffing, no filler. Every sentence is
// grounded in an actual entity (service name, category, province) or an actual
// KARIXO mechanism (escrow, verification, qualification) that exists in the DB.

import { getServiceGuide } from "./serviceGuides";
import type { CatalogFlatSpecialty } from "@/db/catalog";
import { riskLabelFa, type ServiceRiskProfile } from "@/db/service-risk";

/** Persian digits for user-facing counts (Latin stays in URLs/slugs). */
export function faNum(n: number): string {
  return n.toLocaleString("fa-IR");
}

/** A short, natural list of the service's colloquial search terms. */
export function serviceAliases(s: CatalogFlatSpecialty): string[] {
  const set = new Set<string>();
  for (const k of s.keywords ?? []) set.add(k);
  for (const k of s.synonyms ?? []) set.add(k);
  return [...set].slice(0, 6);
}

// ── TITLES ───────────────────────────────────────────────────────────────────
export function serviceTitle(s: CatalogFlatSpecialty): string {
  return `${s.name} | ثبت درخواست و دریافت پیشنهاد | کاریکسو`;
}
export function serviceLocationTitle(s: CatalogFlatSpecialty, provinceName: string): string {
  return `${s.name} در ${provinceName} | پوشش استان و متخصصان | کاریکسو`;
}
export function serviceCityTitle(s: CatalogFlatSpecialty, cityName: string): string {
  // Natural Persian location phrasing: «سرویس X در شهر Y», not «سرویس X شهر Y».
  return `${s.name} در ${cityName} | عرضهٔ شهری و ثبت درخواست | کاریکسو`;
}

// ── META DESCRIPTIONS (≤ ~160 chars, unique, truthful) ───────────────────────
export function serviceDescription(s: CatalogFlatSpecialty, supplyCount: number): string {
  if (supplyCount < 1) return `با ${s.name} در کاریکسو آشنا شوید. وضعیت عرضه و جزئیات ثبت درخواست و مقایسهٔ پیشنهادها را بررسی کنید.`;
  const editorial = getServiceGuide(s.slug);
  return editorial
    ? `راهنمای قیمت ${s.name}، جزئیات لازم برای ثبت درخواست و معیارهای مقایسهٔ پیشنهادها؛ همراه با وضعیت عرضهٔ این خدمت در کاریکسو.`
    : `برای ${s.name} در کاریکسو درخواست ثبت کنید و سوابق متخصصان، زمان اجرا و پیشنهادهای قیمت را کنار هم بررسی کنید.`;
}
export function serviceLocationDescription(s: CatalogFlatSpecialty, provinceName: string, count: number): string {
  return count > 0
    ? `${s.name} در ${provinceName}؛ فهرست ${faNum(count)} متخصص دارای پروفایل عمومی، شهرهای دارای عرضه و مسیر دریافت پیشنهاد را در کاریکسو بررسی کنید.`
    : `وضعیت عرضهٔ ${s.name} در ${provinceName} را ببینید و گزینه‌های سایر مناطق را در کاریکسو بررسی کنید.`;
}
export function serviceCityDescription(s: CatalogFlatSpecialty, cityName: string, count: number): string {
  return count > 0
    ? `برای ${s.name} در ${cityName}، پروفایل ${faNum(count)} متخصص محلی را مرور کنید و جزئیات کار را برای دریافت پیشنهاد در کاریکسو بنویسید.`
    : `عرضهٔ ${s.name} در ${cityName} و گزینه‌های مناطق دیگر را در کاریکسو بررسی کنید.`;
}

// ── ON-PAGE H1 / intro ───────────────────────────────────────────────────────
export function serviceH1(s: CatalogFlatSpecialty): string {
  return s.name;
}
export function serviceLocationH1(s: CatalogFlatSpecialty, provinceName: string): string {
  return `${s.name} در ${provinceName}`;
}
export function serviceCityH1(s: CatalogFlatSpecialty, cityName: string): string {
  return `${s.name} در ${cityName}`;
}

/** Lead paragraph — grounded in category + aliases, no filler. */
export function serviceIntro(s: CatalogFlatSpecialty): string {
  return `${s.name} در دستهٔ «${s.categoryName}» قرار دارد. جزئیات کار را مشخص کنید، پروفایل‌ها را بررسی کنید و پیشنهادها را از نظر قیمت، زمان و دامنهٔ کار مقایسه کنید.`;
}
export function serviceLocationIntro(s: CatalogFlatSpecialty, provinceName: string, count: number): string {
  return `${serviceLocationDescription(s, provinceName, count)} تعداد پروفایل‌ها به‌معنای تضمین پذیرش سفارش نیست.`;
}
export function serviceCityIntro(s: CatalogFlatSpecialty, cityName: string, count: number): string {
  return `${serviceCityDescription(s, cityName, count)} هزینهٔ نهایی به جزئیات درخواست و پیشنهاد متخصص بستگی دارد.`;
}

// ── "How KARIXO works" — same real 4 steps everywhere (truthful mechanism) ───
export const HOW_IT_WORKS: { title: string; body: string }[] = [
  {
    title: "۱. ثبت رایگان درخواست",
    body: "خدمت مورد نیاز و جزئیات آن را توضیح می‌دهید. ثبت درخواست کاملاً رایگان است.",
  },
  {
    title: "۲. دریافت پیشنهاد از متخصصان",
    body: "متخصصان تأیید‌شده پیشنهاد قیمت و زمان ارسال می‌کنند؛ بر اساس تجربه، امتیاز و نمونه‌کار انتخاب می‌کنید.",
  },
  {
    title: "۳. بررسی شرایط پرداخت",
    body: "پیش از تأیید پیشنهاد، مبلغ، کارمزد و شرایط پرداخت و تسویهٔ همان سفارش را بررسی کنید.",
  },
  {
    title: "۴. تحویل و تأیید کار",
    body: "نتیجهٔ کار و وضعیت سفارش را بررسی کنید. در صورت اختلاف، از مسیر پشتیبانی همان سفارش پیگیری کنید.",
  },
];

// ── Trust signals — real KARIXO mechanisms (with per-service risk context) ────
// `risk` is resolved by the caller from the DB (service_risk_overrides →
// seeded classifier → fail closed). Pass null for "unknown" — the sensitivity
// line is simply omitted rather than guessed from the static taxonomy.
export function serviceTrustSignals(s: CatalogFlatSpecialty, risk: ServiceRiskProfile | null): string[] {
  const signals = [
    "احراز هویت متخصصان پیش از فعالیت",
    "شفافیت مبلغ، کارمزد و وضعیت پرداخت در مسیر سفارش",
    "قرارداد شفاف و پیگیری کامل سفارش",
    "امکان ثبت نظر و امتیاز پس از انجام واقعی کار",
    "فرایند داوری و رسیدگی به اختلاف",
  ];
  if (risk) {
    signals.splice(
      1,
      0,
      `سطح حساسیت این خدمت: ${riskLabelFa(risk.risk)} — احراز صلاحیت تخصصی متناسب با ریسک خدمت`
    );
  }
  return signals;
}

// ── FAQ — generated from REAL entity facts (only where it adds value) ────────
export interface FaqItem {
  q: string;
  a: string;
}

export function serviceFaq(
  s: CatalogFlatSpecialty,
  supplyCount: number,
  locationCount: number
): FaqItem[] {
  const faq: FaqItem[] = [];
  faq.push({
    q: `چطور در کاریکسو ${s.name} سفارش دهم؟`,
    a: `درخواست خود را به‌صورت رایگان ثبت کنید؛ متخصصان تأیید‌شدهٔ «${s.name}» پیشنهاد قیمت می‌دهند؛ قیمت، زمان و موارد مشمول پیشنهاد را با هم مقایسه کنید.`,
  });
  if (supplyCount > 0) {
    faq.push({
      q: `چند متخصص ${s.name} در کاریکسو فعال هستند؟`,
      a: `هم‌اکنون ${faNum(
        supplyCount
      )} متخصص تأیید‌شده برای «${s.name}» در کاریکسو فعال‌اند؛ پذیرش هر درخواست به شرایط و زمان متخصص بستگی دارد.`,
    });
  }
  faq.push({
    q: `پیش از پرداخت ${s.name} چه چیزهایی را بررسی کنم؟`,
    a: `مبلغ نهایی، کارمزد، موارد شامل پیشنهاد و وضعیت درگاه را در صفحهٔ همان سفارش بررسی کنید. اگر پرداخت در دسترس نیست، به لینک خارج از سفارش اعتماد نکنید.`,
  });
  if (locationCount > 1) {
    faq.push({
      q: `${s.name} در چه شهرها و استان‌هایی ارائه می‌شود؟`,
      a: `این خدمت در ${faNum(
        locationCount
      )} استان با متخصص فعال ارائه می‌شود؛ در بخش «استان‌های دارای متخصص» همین صفحه می‌توانید استان خود را انتخاب کنید.`,
    });
  }
  return faq;
}

export function serviceCityFaq(
  s: CatalogFlatSpecialty,
  cityName: string,
  count: number
): FaqItem[] {
  return [
    {
      q: `چطور ${s.name} در ${cityName} پیدا کنم؟`,
      a: `در کاریکسو درخواست رایگان ثبت کنید؛ از میان ${faNum(
        count
      )} متخصص تأیید‌شدهٔ فعال در ${cityName}، پیشنهادها را دریافت و بر اساس تجربه، امتیاز و قیمت بهترین گزینه را انتخاب می‌کنید.`,
    },
    {
      q: `هزینهٔ ${s.name} در ${cityName} چقدر است؟`,
      a: `قیمت نهایی «${s.name}» در ${cityName} به جزئیات کار بستگی دارد و از طریق پیشنهاد متخصصان به شما اعلام می‌شود. کاریکسو قیمت ثابت اعلام نمی‌کند؛ شما بین پیشنهادها انتخاب می‌کنید.`,
    },
    {
      q: `آیا متخصصان ${s.name} در ${cityName} تأیید‌شده‌اند؟`,
      a: `بله. همهٔ متخصصان فعال «${s.name}» در ${cityName} پیش از فعالیت در کاریکسو احراز هویت می‌شوند و متناسب با حساسیت خدمت، احراز صلاحیت تخصصی انجام می‌گیرد.`,
    },
  ];
}

export function serviceLocationFaq(
  s: CatalogFlatSpecialty,
  provinceName: string,
  count: number
): FaqItem[] {
  return [
    {
      q: `چطور ${s.name} در ${provinceName} سفارش دهم؟`,
      a: `درخواست رایگان ثبت کنید؛ از میان ${faNum(
        count
      )} متخصص تأیید‌شدهٔ فعال در ${provinceName}، پیشنهادها را دریافت و بهترین گزینه را انتخاب می‌کنید.`,
    },
    {
      q: `چند متخصص ${s.name} در ${provinceName} فعال هستند؟`,
      a: `در حال حاضر ${faNum(
        count
      )} متخصص تأیید‌شدهٔ کاریکسو برای «${s.name}» در استان ${provinceName} فعال هستند.`,
    },
    {
      q: `آیا هزینهٔ ${s.name} در ${provinceName} از قبل مشخص است؟`,
      a: `قیمت نهایی پس از بررسی درخواست شما توسط متخصصان، از طریق پیشنهادهای آن‌ها مشخص می‌شود. دامنهٔ کار و موارد خارج از قیمت را پیش از انتخاب روشن کنید.`,
    },
  ];
}
