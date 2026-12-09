import { getServiceGuide } from "@/services/seo/serviceGuides";
// ─── SERVICE / SERVICE×LOCATION SEO PAGE BODY (server component) ─────────────
// Fully server-rendered: every meaningful element (H1, intro, specialists,
// variants, locations, related services, FAQ, CTA, internal links) is in the
// initial HTML — no useEffect data fetching. Shared by /service/[slug] and
// /service/[slug]/[province].
import Link from "next/link";
import {
  ShieldCheck,
  Workflow,
  MapPin,
  ArrowLeft,
  CheckCircle2,
  HelpCircle,
  Layers,
  Users,
} from "lucide-react";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { siteOrigin as baseUrl } from "@/services/seo/site";
import type {
  ServiceSeoData,
  ServiceLocationSeoData,
  ServiceCitySeoData,
} from "@/services/seo/serviceSeo";
import {
  serviceH1,
  serviceLocationH1,
  serviceCityH1,
  serviceIntro,
  serviceLocationIntro,
  serviceCityIntro,
  serviceTrustSignals,
  HOW_IT_WORKS,
  serviceFaq,
  serviceLocationFaq,
  serviceCityFaq,
  serviceAliases,
  faNum,
  type FaqItem,
} from "@/services/seo/seoCopy";

function SectionTitle({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <h2 className="flex items-center gap-2 text-xl font-black text-white">
      <span className="text-blue-400">{icon}</span>
      <span>{children}</span>
    </h2>
  );
}

function FaqBlock({ items }: { items: FaqItem[] }) {
  if (items.length === 0) return null;
  return (
    <section className="space-y-4" aria-labelledby="faq-heading">
      <SectionTitle icon={<HelpCircle size={20} />}>پرسش‌های پرتکرار</SectionTitle>
      <div className="space-y-3">
        {items.map((f, i) => (
          <details
            key={i}
            className="group rounded-2xl border border-zinc-800/80 bg-zinc-900/50 p-5"
            {...(i === 0 ? { open: true } : {})}
          >
            <summary className="cursor-pointer list-none font-bold text-white marker:hidden">
              {f.q}
            </summary>
            <p className="mt-3 text-sm leading-relaxed text-zinc-300">{f.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

function HowItWorks() {
  return (
    <section className="space-y-4" aria-labelledby="how-heading">
      <SectionTitle icon={<Workflow size={20} />}>کاریکسو چگونه کار می‌کند؟</SectionTitle>
      <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {HOW_IT_WORKS.map((step) => (
          <li key={step.title} className="rounded-2xl border border-zinc-800/80 bg-zinc-900/50 p-5">
            <h3 className="mb-2 font-bold text-white">{step.title}</h3>
            <p className="text-xs leading-relaxed text-zinc-400">{step.body}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

function TrustSignals({ signals }: { signals: string[] }) {
  return (
    <section className="space-y-4" aria-labelledby="trust-heading">
      <SectionTitle icon={<ShieldCheck size={20} />}>چرا با اطمینان از کاریکسو سفارش دهید؟</SectionTitle>
      <ul className="grid gap-3 sm:grid-cols-2">
        {signals.map((sig) => (
          <li key={sig} className="flex items-start gap-2 text-sm text-zinc-300">
            <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-emerald-400" />
            <span>{sig}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

// Publish aggregates, never listing names, bios, profile IDs, or review content
// in indexable HTML, metadata, or JSON-LD. The interactive directory handles results.
function Availability({ title, count, href }: { title: string; count: number; href: string }) {
  return <section className="space-y-4">
    <SectionTitle icon={<Users size={20} />}>{title}</SectionTitle>
    <p className="text-sm leading-relaxed text-zinc-300">{count > 0
      ? `${faNum(count)} متخصص واجد شرایط در این محدوده برای این خدمت ثبت شده‌اند. امکان انجام کار را پیش از انتخاب بررسی کنید.`
      : "در این محدوده فعلاً متخصص واجد شرایط برای این خدمت در فهرست عمومی ثبت نشده است."}</p>
    <Link href={href} className="text-blue-300 hover:underline">جست‌وجو در فهرست متخصصان</Link>
  </section>;
}

function RelatedServices({ related }: { related: ServiceSeoData["relatedServices"] }) {
  if (related.length === 0) return null;
  return (
    <section className="space-y-4" aria-labelledby="related-heading">
      <SectionTitle icon={<Layers size={20} />}>خدمات مرتبط</SectionTitle>
      <div className="flex flex-wrap gap-2">
        {related.map((r) => (
          <Link
            key={r.slug}
            href={`/service/${r.slug}`}
            className="rounded-xl border border-zinc-800 bg-zinc-900/60 px-3.5 py-2 text-sm text-zinc-200 transition-colors hover:border-blue-500/40 hover:text-white"
          >
            {r.name}
          </Link>
        ))}
      </div>
    </section>
  );
}

function LocationsBlock({
  serviceSlug,
  serviceName,
  locations,
  currentProvinceSlug,
}: {
  serviceSlug: string;
  serviceName: string;
  locations: ServiceSeoData["locations"];
  currentProvinceSlug?: string;
}) {
  const shown = locations.filter((l) => l.provinceSlug !== currentProvinceSlug);
  if (shown.length === 0) return null;
  return (
    <section className="space-y-4" aria-labelledby="locations-heading">
      <SectionTitle icon={<MapPin size={20} />}>
        استان‌های دارای متخصص {serviceName}
      </SectionTitle>
      <div className="flex flex-wrap gap-2">
        {shown.map((l) => (
          <Link
            key={l.provinceSlug}
            href={`/service/${serviceSlug}/${l.provinceSlug}`}
            className="flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900/60 px-3.5 py-2 text-sm text-zinc-200 transition-colors hover:border-blue-500/40 hover:text-white"
          >
            <MapPin size={13} className="text-blue-400" />
            {serviceName} {l.provinceName}
            <span className="text-[11px] text-zinc-500">({faNum(l.count)})</span>
          </Link>
        ))}
      </div>
    </section>
  );
}

function CitiesBlock({
  serviceSlug,
  serviceName,
  cities,
  currentCitySlug,
  currentProvinceSlug,
  heading,
}: {
  serviceSlug: string;
  serviceName: string;
  cities: ServiceSeoData["cities"];
  currentCitySlug?: string;
  currentProvinceSlug?: string;
  heading?: string;
}) {
  const shown = cities.filter(
    (c) => !(c.citySlug === currentCitySlug && c.provinceSlug === currentProvinceSlug)
  );
  if (shown.length === 0) return null;
  return (
    <section className="space-y-4" aria-labelledby="cities-heading">
      <SectionTitle icon={<MapPin size={20} />}>
        {heading ?? `${serviceName} در شهرهای دارای متخصص`}
      </SectionTitle>
      <div className="flex flex-wrap gap-2">
        {shown.map((c) => (
          <Link
            key={`${c.provinceSlug}/${c.citySlug}`}
            href={`/service/${serviceSlug}/${c.provinceSlug}/${c.citySlug}`}
            className="flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900/60 px-3.5 py-2 text-sm text-zinc-200 transition-colors hover:border-blue-500/40 hover:text-white"
          >
            <MapPin size={13} className="text-emerald-400" />
            {serviceName} {c.cityName}
            <span className="text-[11px] text-zinc-500">({faNum(c.count)})</span>
          </Link>
        ))}
      </div>
    </section>
  );
}

function Cta({ label, href }: { label: string; href: string }) {
  return (
    <div className="flex flex-col items-center gap-4 rounded-3xl border border-blue-500/20 bg-gradient-to-b from-blue-950/30 to-transparent p-8 text-center">
      <h2 className="text-lg font-black text-white sm:text-2xl">{label}</h2>
      <p className="max-w-xl text-sm text-zinc-400">
        ثبت درخواست رایگان است و شما را به هیچ چیز متعهد نمی‌کند. متخصصان تأیید‌شده پیشنهاد می‌دهند و شما انتخاب می‌کنید.
      </p>
      <Link
        href={href}
        className="flex items-center gap-2 rounded-2xl bg-blue-600 px-6 py-3.5 text-sm font-bold text-white shadow-lg shadow-blue-600/25 transition-all hover:bg-blue-500"
      >
        ثبت درخواست رایگان
        <ArrowLeft size={16} />
      </Link>
    </div>
  );
}

// ── SERVICE PAGE ─────────────────────────────────────────────────────────────
function ServiceBuyingGuide({ slug, name }: { slug: string; name: string }) {
  const guide = getServiceGuide(slug);
  if (!guide) return null;
  return (
    <section className="space-y-4" aria-labelledby="service-buying-guide">
      <h2 id="service-buying-guide" className="text-xl font-bold">راهنمای قیمت و ثبت درخواست {name}</h2>
      <dl className="grid gap-4 sm:grid-cols-3">
        {[["چه چیزهایی روی قیمت اثر دارند؟", guide.cost], ["در درخواست چه بنویسیم؟", guide.prepare], ["چطور پیشنهادها را مقایسه کنیم؟", guide.compare]].map(([title, text]) => (
          <div key={title} className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-4">
            <dt className="mb-2 font-semibold">{title}</dt>
            <dd className="text-sm leading-relaxed text-zinc-300">{text}</dd>
          </div>
        ))}
      </dl>
      <Link href={`/guides/${slug}`} className="inline-block text-blue-300 hover:underline">راهنمای مقایسه قیمت خدمات</Link>
    </section>
  );
}

export function ServiceSeoPageBody({ data }: { data: ServiceSeoData }) {
  const { specialty } = data;
  const aliases = serviceAliases(specialty);
  const faq = serviceFaq(specialty, data.supplyCount, data.locations.length);
  const createHref = `/client/create-request?service=${specialty.slug}`;

  return (
    <div className="flex min-h-screen flex-col bg-[#050507] text-white">
      <Navbar />
      <header className="relative overflow-hidden border-b border-zinc-800/80 bg-gradient-to-b from-blue-950/20 via-[#050507] to-transparent py-12">
        <div className="pointer-events-none absolute right-1/4 top-0 h-96 w-96 rounded-full bg-blue-600/10 blur-3xl" />
        <div className="relative z-10 mx-auto max-w-6xl px-4 sm:px-6">
          <nav aria-label="breadcrumb" className="mb-6 flex flex-wrap items-center gap-2 text-xs font-medium text-zinc-400">
            <Link href="/" className="transition-colors hover:text-white">خانه</Link>
            <span>/</span>
            <Link href="/services" className="transition-colors hover:text-white">خدمات</Link>
            <span>/</span>
            <Link href={`/services/${specialty.categorySlug}`} className="transition-colors hover:text-white">
              {specialty.categoryName}
            </Link>
            <span>/</span>
            <span className="font-bold text-blue-400">{specialty.name}</span>
          </nav>

          <div className="flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-4">
              <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-3xl border border-zinc-800 bg-zinc-900 text-4xl shadow-xl">
                {specialty.categoryIcon}
              </div>
              <div>
                <h1 className="text-2xl font-black text-white sm:text-4xl">{serviceH1(specialty)}</h1>
                <p className="mt-1 text-xs text-zinc-400 sm:text-sm">
                  {specialty.categoryName} • {specialty.subcategoryName}
                  {data.supplyCount > 0 && <> • {faNum(data.supplyCount)} متخصص تأیید‌شده</>}
                </p>
              </div>
            </div>
            <Link
              href={createHref}
              className="shrink-0 rounded-2xl bg-blue-600 px-5 py-3 text-xs font-bold text-white shadow-lg shadow-blue-600/25 transition-all hover:bg-blue-500"
            >
              ثبت سفارش {specialty.name}
            </Link>
          </div>

          <p className="mt-6 max-w-3xl text-sm leading-relaxed text-zinc-300">{serviceIntro(specialty)}</p>
          {aliases.length > 0 && (
            <p className="mt-3 text-xs text-zinc-500">
              همچنین شناخته‌شده به: {aliases.join("، ")}
            </p>
          )}
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 space-y-12 px-4 py-12 sm:px-6">
        <Availability title={`عرضهٔ ${specialty.name} در کاریکسو`} count={data.supplyCount}
          href={`/specialists?specialty=${specialty.slug}`} />
        <ServiceBuyingGuide slug={specialty.slug} name={specialty.name} />
        <TrustSignals signals={serviceTrustSignals(specialty, data.risk)} />
        <HowItWorks />
        <CitiesBlock
          serviceSlug={specialty.slug}
          serviceName={specialty.name}
          cities={data.cities}
        />
        <LocationsBlock
          serviceSlug={specialty.slug}
          serviceName={specialty.name}
          locations={data.locations}
        />
        <RelatedServices related={data.relatedServices} />
        <FaqBlock items={faq} />
        <Cta label={`همین حالا ${specialty.name} را سفارش دهید`} href={createHref} />
      </main>
      <Footer />
    </div>
  );
}

// ── SERVICE × LOCATION PAGE ──────────────────────────────────────────────────
export function ServiceLocationSeoPageBody({ data }: { data: ServiceLocationSeoData }) {
  const { specialty, province } = data;
  const count = data.locationSupplyCount;
  const faq = serviceLocationFaq(specialty, province.name, count);
  const createHref = `/client/create-request?service=${specialty.slug}&province=${province.slug}`;

  return (
    <div className="flex min-h-screen flex-col bg-[#050507] text-white">
      <Navbar />
      <header className="relative overflow-hidden border-b border-zinc-800/80 bg-gradient-to-b from-blue-950/20 via-[#050507] to-transparent py-12">
        <div className="pointer-events-none absolute right-1/4 top-0 h-96 w-96 rounded-full bg-blue-600/10 blur-3xl" />
        <div className="relative z-10 mx-auto max-w-6xl px-4 sm:px-6">
          <nav aria-label="breadcrumb" className="mb-6 flex flex-wrap items-center gap-2 text-xs font-medium text-zinc-400">
            <Link href="/" className="transition-colors hover:text-white">خانه</Link>
            <span>/</span>
            <Link href="/services" className="transition-colors hover:text-white">خدمات</Link>
            <span>/</span>
            <Link href={`/service/${specialty.slug}`} className="transition-colors hover:text-white">
              {specialty.name}
            </Link>
            <span>/</span>
            <span className="font-bold text-blue-400">{province.name}</span>
          </nav>

          <div className="flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-4">
              <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-3xl border border-zinc-800 bg-zinc-900 text-4xl shadow-xl">
                {specialty.categoryIcon}
              </div>
              <div>
                <h1 className="text-2xl font-black text-white sm:text-4xl">
                  {serviceLocationH1(specialty, province.name)}
                </h1>
                <p className="mt-1 text-xs text-zinc-400 sm:text-sm">
                  {specialty.categoryName} • {faNum(count)} متخصص تأیید‌شده در {province.name}
                </p>
              </div>
            </div>
            <Link
              href={createHref}
              className="shrink-0 rounded-2xl bg-blue-600 px-5 py-3 text-xs font-bold text-white shadow-lg shadow-blue-600/25 transition-all hover:bg-blue-500"
            >
              ثبت سفارش در {province.name}
            </Link>
          </div>

          <p className="mt-6 max-w-3xl text-sm leading-relaxed text-zinc-300">
            {serviceLocationIntro(specialty, province.name, count)}
          </p>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 space-y-12 px-4 py-12 sm:px-6">
        <Availability title={`عرضهٔ ${specialty.name} در ${province.name}`} count={count}
          href={`/specialists?specialty=${specialty.slug}&province=${province.slug}`} />
        <TrustSignals signals={serviceTrustSignals(specialty, data.risk)} />
        <HowItWorks />
        <CitiesBlock
          serviceSlug={specialty.slug}
          serviceName={specialty.name}
          cities={data.citiesInProvince}
          heading={`${specialty.name} در شهرهای ${province.name}`}
        />
        <LocationsBlock
          serviceSlug={specialty.slug}
          serviceName={specialty.name}
          locations={data.locations}
          currentProvinceSlug={province.slug}
        />
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-zinc-800/80 bg-zinc-900/40 p-5 text-sm">
          <span className="text-zinc-400">مشاهده این خدمت در همه استان‌ها:</span>
          <Link href={`/service/${specialty.slug}`} className="font-bold text-blue-400 hover:text-blue-300">
            {specialty.name} (سراسر ایران) ←
          </Link>
        </div>
        <RelatedServices related={data.relatedServices} />
        <FaqBlock items={faq} />
        <Cta
          label={`${specialty.name} در ${province.name} را همین حالا سفارش دهید`}
          href={createHref}
        />
      </main>
      <Footer />
    </div>
  );
}

// ── SERVICE × CITY (LOCAL SEO) PAGE ──────────────────────────────────────────
export function ServiceCitySeoPageBody({ data }: { data: ServiceCitySeoData }) {
  const { specialty, province, city } = data;
  const count = data.citySupplyCount;
  const faq = serviceCityFaq(specialty, city.name, count);
  const createHref = `/client/create-request?service=${specialty.slug}&province=${province.slug}&city=${city.slug}`;

  return (
    <div className="flex min-h-screen flex-col bg-[#050507] text-white">
      <Navbar />
      <header className="relative overflow-hidden border-b border-zinc-800/80 bg-gradient-to-b from-blue-950/20 via-[#050507] to-transparent py-12">
        <div className="pointer-events-none absolute right-1/4 top-0 h-96 w-96 rounded-full bg-blue-600/10 blur-3xl" />
        <div className="relative z-10 mx-auto max-w-6xl px-4 sm:px-6">
          <nav aria-label="breadcrumb" className="mb-6 flex flex-wrap items-center gap-2 text-xs font-medium text-zinc-400">
            <Link href="/" className="transition-colors hover:text-white">خانه</Link>
            <span>/</span>
            <Link href="/services" className="transition-colors hover:text-white">خدمات</Link>
            <span>/</span>
            <Link href={`/service/${specialty.slug}`} className="transition-colors hover:text-white">
              {specialty.name}
            </Link>
            <span>/</span>
            <Link href={`/service/${specialty.slug}/${province.slug}`} className="transition-colors hover:text-white">
              {province.name}
            </Link>
            <span>/</span>
            <span className="font-bold text-blue-400">{city.name}</span>
          </nav>

          <div className="flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-4">
              <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-3xl border border-zinc-800 bg-zinc-900 text-4xl shadow-xl">
                {specialty.categoryIcon}
              </div>
              <div>
                <h1 className="text-2xl font-black text-white sm:text-4xl">
                  {serviceCityH1(specialty, city.name)}
                </h1>
                <p className="mt-1 text-xs text-zinc-400 sm:text-sm">
                  {specialty.categoryName} • {faNum(count)} متخصص تأیید‌شده در {city.name}
                </p>
              </div>
            </div>
            <Link
              href={createHref}
              className="shrink-0 rounded-2xl bg-blue-600 px-5 py-3 text-xs font-bold text-white shadow-lg shadow-blue-600/25 transition-all hover:bg-blue-500"
            >
              ثبت سفارش در {city.name}
            </Link>
          </div>

          <p className="mt-6 max-w-3xl text-sm leading-relaxed text-zinc-300">
            {serviceCityIntro(specialty, city.name, count)}
          </p>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 space-y-12 px-4 py-12 sm:px-6">
        <Availability title={`عرضهٔ ${specialty.name} در ${city.name}`} count={count}
          href={`/specialists?specialty=${specialty.slug}&province=${province.slug}`} />
        <TrustSignals signals={serviceTrustSignals(specialty, data.risk)} />
        <HowItWorks />
        <CitiesBlock
          serviceSlug={specialty.slug}
          serviceName={specialty.name}
          cities={data.otherCities}
          currentCitySlug={city.slug}
          currentProvinceSlug={province.slug}
          heading={`${specialty.name} در سایر شهرها`}
        />
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-zinc-800/80 bg-zinc-900/40 p-5 text-sm">
          <span className="text-zinc-400">مشاهدهٔ این خدمت در سطح گسترده‌تر:</span>
          <Link href={`/service/${specialty.slug}/${province.slug}`} className="font-bold text-blue-400 hover:text-blue-300">
            {specialty.name} در {province.name} ({faNum(data.provinceSupplyCount)}) ←
          </Link>
          <Link href={`/service/${specialty.slug}`} className="font-bold text-blue-400 hover:text-blue-300">
            {specialty.name} (سراسر ایران) ←
          </Link>
        </div>
        <RelatedServices related={data.relatedServices} />
        <FaqBlock items={faq} />
        <Cta
          label={`${specialty.name} در ${city.name} را همین حالا سفارش دهید`}
          href={createHref}
        />
      </main>
      <Footer />
    </div>
  );
}

export { baseUrl as seoBaseUrl };
