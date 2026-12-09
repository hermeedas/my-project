// ─── KARIXO SERVICE TAXONOMY ───────────────────────────────────────────────
// SINGLE SOURCE OF TRUTH for service categories, subcategories, specialties
// and their search metadata. Every page, form, API route and filter in the
// project derives from this file — no page may define its own list.
//
// Extensibility contract: adding a category / subcategory / specialty here
// automatically propagates to search, filters, pickers, sitemap and SEO
// pages without touching any component code.

import { getSpecialtySearchTerms, type SearchTermInput } from "@/core/utils/searchTerms";
import {
  serviceIdFromSlug as _serviceIdFromSlug,
  serviceSlugFromId as _serviceSlugFromId,
} from "./service-ids";

export interface Specialty {
  /** Stable identifier, referenced by specialist profiles. */
  slug: string;
  /** Persian display name. */
  name: string;
  /** Optional English name (SEO / future i18n). */
  nameEn?: string;
  /** Extra search terms: colloquial names, common misspellings, synonyms. */
  keywords?: string[];
  /** Optional Persian description for SEO/programmatic pages */
  description?: string;
  /** Persian synonyms / aliases */
  synonyms?: string[];
  /** SEO keywords */
  seoKeywords?: string[];
  /** Related specialty slugs for internal linking */
  relatedSlugs?: string[];
}

/**
 * 4th hierarchy level — «زیرزیردسته → خدمت».
 * A named group of services inside a subcategory (دسته اصلی → زیردسته →
 * زیرزیردسته → خدمت). Only used where a subcategory would otherwise be too
 * large to browse as a flat list (e.g. `appliance-repair` with 40 services).
 * Optional everywhere: subcategories without `services` keep their flat
 * `specialties` list and nothing changes for existing consumers.
 */
export interface ServiceGroup {
  slug: string;
  name: string;
  nameEn?: string;
  /** Extra search terms for the whole group. */
  keywords?: string[];
  description?: string;
  specialties: Specialty[];
}

export interface Subcategory {
  slug: string;
  name: string;
  nameEn?: string;
  keywords?: string[];
  description?: string;
  /**
   * 4th-level groups (زیرزیردسته). When present, ALL specialties of this
   * subcategory live inside the groups and `specialties` stays empty.
   */
  services?: ServiceGroup[];
  specialties: Specialty[];
}

export interface Category {
  slug: string;
  name: string;
  nameEn?: string;
  icon: string;
  /** Synonyms for the whole category (e.g. "تاسیسات" ← "تأسیسات"). */
  keywords?: string[];
  description?: string;
  subcategories: Subcategory[];
}

/** Compact helper so the dataset below stays readable. */
const sp = (slug: string, name: string, keywords?: string[], nameEn?: string, description?: string): Specialty => ({
  slug,
  name,
  keywords,
  nameEn,
  description,
});

export const CATEGORIES: Category[] = [
  // ─────────────────────────────────────────────────────────────────────
  {
    slug: "facilities",
    name: "تاسیسات",
    nameEn: "Facilities & HVAC",
    icon: "🔧",
    keywords: ["تأسیسات", "تاسیسات ساختمان", "سرمایش", "گرمایش", "HVAC"],
    subcategories: [
      {
        slug: "cooling-heating",
        name: "سرمایش و گرمایش",
        keywords: ["کولر", "بخاری", "پکیج", "شوفاژ"],
        // 4th level (زیرزیردسته): 22 services grouped by cooling / heating / other.
        services: [
          {
            slug: "cooling-systems",
            name: "سرمایش و تهویه مطبوع",
            keywords: ["کولر گازی", "کولر آبی", "اسپلیت", "چیلر", "فن کویل", "داکت اسپلیت", "VRF"],
            specialties: [
              sp("ac-repair", "تعمیر کولر گازی", ["اسپلیت", "کولر گازی", "سرویس کولر"]),
              sp("ac-install", "نصب کولر گازی", ["نصب اسپلیت"]),
              sp("ac-gas-charge", "شارژ گاز کولر", ["گاز کولر", "شارژ گاز"]),
              sp("evap-cooler", "تعمیر کولر آبی", ["کولر آبی", "سرویس کولر آبی", "پوشال"]),
              sp("cooler-water-pump", "تعمیر پمپ کولر آبی", ["پمپ کولر"], "Cooler Water Pump Repair"),
              sp("portable-ac-repair", "تعمیر کولر گازی پرتابل", ["کولر پرتابل"], "Portable AC Repair"),
              sp("chiller", "تعمیر چیلر", ["چیلر", "فن کویل"]),
              sp("fan-coil-service", "سرویس فن کویل", ["فن کویل", "سرویس فن کویل"], "Fan Coil Service"),
              sp("duct-split-service", "سرویس داکت اسپلیت", ["داکت اسپلیت"], "Duct Split Service"),
              sp("vrf-service", "سرویس VRF", ["VRF", "وی آر اف"], "VRF Service"),
            ],
          },
          {
            slug: "heating-systems",
            name: "گرمایش و موتورخانه",
            keywords: ["پکیج", "شوفاژ", "رادیاتور", "موتورخانه", "آبگرمکن", "گرمایش از کف", "پنل خورشیدی"],
            specialties: [
              sp("package-repair", "تعمیر پکیج", ["پکیج شوفاژ", "پکیج دیواری"]),
              sp("radiator", "نصب و تعمیر شوفاژ", ["رادیاتور", "شوفاژ"]),
              sp("boiler-room", "سرویس موتورخانه", ["موتورخانه", "دیگ بخار"]),
              sp("water-heater", "تعمیر آبگرمکن", ["آبگرمکن", "آبگرمکن دیواری"]),
              sp("floor-heating", "گرمایش از کف", ["کف گرم"]),
              sp("central-heating-service", "سرویس شوفاژ مرکزی", ["شوفاژ مرکزی"], "Central Heating"),
              sp("sauna-maintenance", "تعمیر و نگهداری سونا و جکوزی", ["سونا", "جکوزی"]),
              sp("solar-panel", "طراحی و نصب پنل خورشیدی", ["پنل خورشیدی", "انرژی خورشیدی"]),
            ],
          },
          {
            slug: "water-air-other",
            name: "آب، هوا و سایر تأسیسات",
            keywords: ["تصفیه آب", "مه پاش", "شوتینگ", "استخر"],
            specialties: [
              sp("water-purifier", "تعمیر و نصب تصفیه آب", ["تصفیه آب", "فیلتر آب"]),
              sp("mist-system", "نصب مه پاش", ["مه پاش", "رطوبت ساز فضای باز"]),
              sp("shooting-waste", "نصب و راه اندازی شوتینگ زباله", ["شوتینگ", "زباله"]),
              sp("pool-maintenance", "سرویس و نگهداری استخر", ["استخر", "سونا"]),
            ],
          },
        ],
        specialties: [],
      },
      {
        slug: "plumbing",
        name: "لوله‌کشی و فاضلاب",
        keywords: ["لوله کشی", "لوله‌کش", "فاضلاب"],
        specialties: [
          sp("water-plumbing", "لوله‌کشی آب", ["لوله کشی آب سرد و گرم"]),
          sp("sewage-plumbing", "لوله‌کشی فاضلاب", ["فاضلاب"]),
          sp("gas-plumbing", "لوله‌کشی گاز", ["گازکشی", "لوله گاز"]),
          sp("drain-unblock", "رفع گرفتگی لوله", ["لوله بازکنی", "گرفتگی چاه", "تخلیه چاه"]),
          sp("leak-detection", "نشت‌یابی لوله", ["نشت یابی", "ترکیدگی لوله"]),
          sp("pump-repair", "نصب و تعمیر پمپ آب", ["پمپ آب", "کف کش"]),
          sp("faucet-repair", "تعمیر شیرآلات", ["شیر آب", "شیرآلات بهداشتی"]),
          sp("water-tank", "نصب منبع و تانکر آب", ["منبع آب", "تانکر"]),
          sp("toilet-install", "نصب توالت فرنگی و ایرانی", ["توالت فرنگی", "نصب توالت"]),
          sp("sink-repair", "تعمیر و نصب سینک ظرفشویی", ["سینک", "ظرفشویی"]),
          sp("sewage-unblock-pro", "تخلیه چاه و لوله بازکنی حرفه‌ای", ["تخلیه چاه", "لوله بازکنی"]),
          sp("fire-plumbing", "لوله‌کشی آتش‌نشانی", ["آتش نشانی", "فایر باکس"], "Fire Plumbing"),
          sp("leak-detection-device", "نشت‌یابی با دستگاه", ["نشت یاب", "دستگاه نشت یابی"], "Leak Detection Device"),
          sp("pressure-pump-install", "نصب پمپ فشار آب", ["پمپ فشار"], "Pressure Pump"),
          sp("smart-faucet-install", "نصب شیرآلات هوشمند", ["شیر هوشمند"], "Smart Faucet Install"),
          sp("water-leak-alarm", "نصب سنسور نشت آب", ["سنسور نشت"], "Water Leak Alarm Install"),
        ],
      },
      {
        slug: "ventilation",
        name: "تهویه",
        keywords: ["تهویه مطبوع", "هواکش"],
        specialties: [
          sp("hvac-duct", "کانال‌کشی تهویه", ["کانال کولر", "داکت"]),
          sp("exhaust-fan", "نصب هواکش", ["هواکش", "فن"]),
          sp("hood-repair", "تعمیر هود آشپزخانه", ["هود"]),
          sp("cooler-duct-install", "کانال کشی کولر و داکت اسپلیت", ["داکت اسپلیت", "کانال کشی"]),
          sp("air-curtain-install", "نصب پرده هوا", ["پرده هوا"], "Air Curtain"),
          sp("industrial-hood", "نصب هود صنعتی", ["هود صنعتی"], "Industrial Hood"),
          sp("central-ventilation", "تهویه مطبوع مرکزی", ["تهویه مرکزی"], "Central Ventilation"),
        ],
      },
      {
        slug: "water-treatment",
        name: "تصفیه و منابع آب",
        keywords: ["تصفیه آب", "منبع آب"],
        specialties: [
          sp("water-purifier-install", "نصب دستگاه تصفیه آب", ["تصفیه آب خانگی", "فیلتر آب"]),
          sp("water-softener", "نصب سختی گیر آب", ["سختی گیر", "رسوب"]),
          sp("well-pump", "نصب و تعمیر پمپ چاه", ["پمپ چاه", "شناور"]),
          sp("septic-tank", "نصب سپتیک تانک", ["سپتیک", "فاضلاب"]),
          sp("pool-cleaning-pro2", "نظافت و نگهداری استخر", ["نظافت استخر", "استخر"], "Pool Cleaning"),
          sp("sauna-construction", "ساخت سونا و جکوزی", ["ساخت سونا", "جکوزی"], "Sauna Construction"),
        ],
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────
  {
    slug: "building-repair",
    name: "تعمیرات و بازسازی ساختمان",
    nameEn: "Building & Renovation",
    icon: "🏗️",
    keywords: ["ساختمان", "بازسازی", "نوسازی", "بنا"],
    subcategories: [
      {
        slug: "masonry",
        name: "بنایی و سفت‌کاری",
        keywords: ["بنا", "بنایی"],
        specialties: [
          sp("bricklaying", "بنایی و دیوارچینی", ["دیوار چینی", "آجرچینی"]),
          sp("concrete", "بتن‌ریزی", ["بتن", "فونداسیون"]),
          sp("demolition", "تخریب ساختمان", ["تخریب", "خرابکاری"]),
          sp("rebar", "آرماتوربندی", ["میلگرد", "آرماتور"]),
          sp("damp-removal", "رفع نم و رطوبت", ["نم", "رطوبت"]),
          sp("shed-construction", "ساخت سوله و کانکس", ["سوله", "کانکس"]),
          sp("bathroom-install", "تعمیر و نصب سرویس بهداشتی", ["سرویس بهداشتی", "حمام"]),
          sp("toilet-farangi-install", "نصب توالت فرنگی", ["توالت فرنگی"]),
          sp("pool-construction", "ساخت استخر و سونا", ["استخر", "سونا"]),
          sp("fire-extinguisher", "نصب و شارژ کپسول آتش نشانی", ["کپسول آتش نشانی"]),
          sp("scaffolding", "نصب داربست", ["داربست"]),
          sp("rebar-bending", "خم و برش میلگرد", ["خم میلگرد", "برش میلگرد"]),
          sp("foundation", "اجرای فونداسیون", ["فونداسیون", "پی ساختمان"]),
          sp("cement-work", "سیمان‌کاری", ["سیمان کاری"], "Cement Work"),
          sp("wallpost-execution", "اجرای وال پست", ["وال پست"], "Wall Post Execution"),
          sp("retaining-wall", "اجرای دیوار حائل", ["دیوار حائل"], "Retaining Wall"),
          sp("concrete-cutting", "برش بتن", ["برش بتن"], "Concrete Cutting"),
          sp("rebar-scanning", "اسکن میلگرد", ["اسکن میلگرد"], "Rebar Scanning"),
        ],
      },
      {
        slug: "finishing",
        name: "نازک‌کاری",
        keywords: ["نازک کاری", "تکمیل"],
        // 4th level (زیرزیردسته): نازک‌کاری groups 23 services by surface.
        services: [
          {
            slug: "wall-coating",
            name: "پوشش و تکمیل دیوار",
            keywords: ["گچ", "نقاشی ساختمان", "پتینه", "دیوارپوش", "میکروسمنت"],
            specialties: [
              sp("plastering", "گچ‌کاری و گچ‌بری", ["گچ کار", "سفیدکاری", "گچبری"]),
              sp("painting", "نقاشی ساختمان", ["نقاش ساختمان", "رنگ آمیزی", "رنگ کاری"]),
              sp("patina", "پتینه و دیوار نگاری", ["پتینه"]),
              sp("micro-cement", "اجرای میکروسمنت", ["میکروسمنت"]),
              sp("stucco-work", "اجرای گچبری مدرن", ["گچبری مدرن"], "Modern Stucco"),
              sp("wall-panel", "نصب دیوارپوش و پنل", ["دیوارپوش", "پنل"]),
              sp("pvc-panel-install", "نصب دیوارپوش PVC", ["PVC"], "PVC Panel"),
              sp("pvc-wall", "سقف و دیوار پی‌وی‌سی و سقف مجازی", ["پی وی سی", "سقف مجازی", "PVC"]),
              sp("ceiling-design", "طراحی سقف کاذب", ["سقف کاذب", "کناف"]),
            ],
          },
          {
            slug: "floor-coating",
            name: "پوشش کف",
            keywords: ["کاشی", "سرامیک", "پارکت", "لمینت", "اپوکسی", "سنگ"],
            specialties: [
              sp("tiling", "کاشی‌کاری و سرامیک", ["کاشی کار", "سرامیک کاری"]),
              sp("stonework", "سنگ‌کاری", ["سنگ کار", "سنگ نما"]),
              sp("flooring", "کف‌سازی و پارکت", ["پارکت", "لمینت", "کفپوش"]),
              sp("wall-floor-cover", "نصب کفپوش و دیوارپوش", ["کفپوش", "دیوارپوش"]),
              sp("laminate-install", "نصب لمینت", ["لمینت"], "Laminate Install"),
              sp("parquet-repair", "تعمیر پارکت", ["تعمیر پارکت"], "Parquet Repair"),
              sp("epoxy-floor", "کفپوش اپوکسی", ["اپوکسی", "کفپوش اپوکسی"]),
            ],
          },
          {
            slug: "ceiling-structures",
            name: "سقف و سازه‌های تکمیلی",
            keywords: ["کناف", "سقف کشسان", "شیروانی", "ایرانیت", "پرده برقی", "توری"],
            specialties: [
              sp("drywall", "کناف و سقف کاذب", ["کناف کار", "سقف کاذب"]),
              sp("stretch-ceiling", "سقف کشسان", ["سقف کشسان", "باریسول"], "Stretch Ceiling"),
              sp("roof-sheet", "شیروانی و ایرانیت", ["شیروانی", "ایرانیت"]),
              sp("curtain-motor-install", "نصب موتور پرده برقی", ["پرده برقی"], "Curtain Motor Install"),
              sp("curtain-net", "ساخت و نصب توری", ["توری", "پشه بند"]),
              sp("drilling", "دریل کاری و نصب", ["دریل"]),
              sp("trimo-wood-install", "نصب ترمووود", ["ترمووود", "ترمو"], "Thermo Wood"),
            ],
          },
        ],
        specialties: [],
      },
      {
        slug: "waterproofing",
        name: "عایق‌کاری و ایزولاسیون",
        keywords: ["عایق", "ایزوگام", "نم"],
        specialties: [
          sp("isogam", "ایزوگام پشت‌بام", ["ایزوگام", "قیرگونی"]),
          sp("nano-coating", "نانو عایق و آب‌بندی", ["آب بندی", "نانو"]),
          sp("thermal-insulation", "عایق حرارتی و صوتی", ["عایق صدا", "عایق حرارت"]),
          sp("roof-insulation", "عایق رطوبتی پشت بام", ["عایق پشت بام"]),
          sp("basement-waterproof", "آب بندی زیرزمین", ["آب بندی", "زیرزمین"]),
        ],
      },
      {
        slug: "facade",
        name: "نما و محوطه",
        keywords: ["نما", "نماکار"],
        specialties: [
          sp("facade-work", "نماسازی ساختمان", ["نماکاری", "نما رومی"]),
          sp("facade-wash", "نماشویی", ["شستشوی نما"]),
          sp("roof-repair", "تعمیر سقف و آبچکان", ["ناودان", "آبچکان"]),
          sp("stone-facade", "نما سنگ", ["نمای سنگ"]),
          sp("brick-facade", "نما آجری", ["نمای آجری"]),
          sp("composite-facade", "نما کامپوزیت", ["کامپوزیت"]),
          sp("glass-facade", "نما شیشه ای و کرتین وال", ["کرتین وال", "نما شیشه"]),
          sp("facade-rope-access", "نماشویی با طناب", ["نماشویی راپل", "راپل"], "Rope Access Facade Cleaning"),
          sp("pergola-construction", "ساخت پرگولا و آلاچیق", ["پرگولا", "آلاچیق"], "Pergola Construction"),
          sp("shade-construction", "ساخت سایبان", ["سایبان"], "Shade Construction"),
          sp("wrought-railing", "نرده فرفورژه", ["فرفورژه"], "Wrought Iron Railing"),
          sp("facade-lighting", "نورپردازی نما", ["نورپردازی نما"], "Facade Lighting"),
          sp("facade-stone-repair", "ترمیم سنگ نما", ["ترمیم نما"], "Facade Stone Repair"),
        ],
      },
      {
        slug: "renovation",
        name: "بازسازی",
        keywords: ["بازسازی", "نوسازی"],
        specialties: [
          sp("full-renovation", "بازسازی کامل ساختمان", ["بازسازی منزل", "نوسازی"]),
          sp("kitchen-renovation", "بازسازی آشپزخانه", ["اپن", "بازسازی آشپزخانه"]),
          sp("bathroom-renovation", "بازسازی سرویس بهداشتی", ["حمام", "دستشویی"]),
          sp("office-renovation", "بازسازی اداری", ["بازسازی دفتر", "اداری"], "Office Renovation"),
          sp("villa-renovation", "بازسازی ویلا", ["بازسازی ویلا"], "Villa Renovation"),
          sp("shop-renovation", "بازسازی مغازه", ["بازسازی مغازه", "تجاری"], "Shop Renovation"),
        ],
      },
      {
        slug: "construction-management",
        name: "مدیریت و نظارت ساختمان",
        keywords: ["نظارت", "مدیریت پیمان"],
        specialties: [
          sp("contractor", "پیمانکاری ساختمان", ["پیمانکار", "ساختمان سازی"]),
          sp("construction-supervision", "نظارت ساختمان", ["ناظر", "نظارت"]),
          sp("architectural-engineering", "مهندسی معماری", ["مهندس معمار", "طراحی معماری"]),
          sp("structural-engineering", "مهندسی سازه", ["مهندس سازه", "محاسبات"]),
          sp("surveying", "نقشه برداری", ["نقشه بردار", "نقشه کشی"]),
          sp("building-permit", "اخذ جواز ساختمان", ["جواز", "پروانه ساختمانی"]),
          sp("project-control", "کنترل پروژه ساختمانی", ["کنترل پروژه"], "Project Control"),
          sp("completion-certificate", "اخذ پایان کار", ["پایان کار"], "Completion Certificate"),
          sp("utm-map", "تهیه نقشه UTM", ["UTM", "نقشه یو تی ام"], "UTM Map"),
        ],
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────
  {
    slug: "home-electronics",
    name: "برق و لوازم خانگی",
    nameEn: "Electrical & Home Appliances",
    icon: "🔌",
    keywords: ["برق", "برقکار", "لوازم خانگی"],
    subcategories: [
      {
        slug: "electrical",
        name: "برق‌کاری ساختمان",
        keywords: ["برقکار", "سیم کشی"],
        specialties: [
          sp("house-wiring", "سیم‌کشی ساختمان", ["سیم کشی برق", "برق کشی"]),
          sp("switch-socket", "نصب کلید و پریز", ["پریز", "کلید برق"]),
          sp("lighting-install", "نصب لوستر و روشنایی", ["لوستر", "چراغ", "هالوژن"]),
          sp("electrical-fault", "رفع اتصالی برق", ["اتصالی", "قطعی برق"]),
          sp("elevator-repair", "تعمیر آسانسور", ["آسانسور"]),
          sp("intercom", "نصب آیفون تصویری", ["آیفون", "دربازکن"]),
          sp("ups-install", "نصب یو پی اس", ["UPS", "یو پی اس"]),
          sp("generator-install", "نصب ژنراتور", ["ژنراتور", "برق اضطراری"]),
          sp("smart-switch", "نصب کلید هوشمند", ["کلید هوشمند"]),
          sp("doorbell-install", "نصب زنگ و آیفون", ["زنگ", "آیفون"]),
          sp("smart-lighting", "نصب روشنایی هوشمند", ["روشنایی هوشمند"], "Smart Lighting"),
          sp("video-door-phone", "نصب آیفون تصویری هوشمند", ["آیفون تصویری"], "Video Door Phone"),
          sp("emergency-light", "نصب چراغ اضطراری", ["چراغ اضطراری"], "Emergency Light"),
          sp("electric-vehicle-charger", "نصب شارژر خودرو برقی", ["شارژر ماشین برقی"], "EV Charger Install"),
          sp("solar-inverter-install", "نصب اینورتر خورشیدی", ["اینورتر خورشیدی"], "Solar Inverter Install"),
        ],
      },
      {
        slug: "appliance-repair",
        name: "تعمیر لوازم خانگی",
        keywords: ["تعمیرکار لوازم خانگی", "تعمیر لوازم خانگی"],
        // 4th level (زیرزیردسته): 40 services grouped by appliance family so
        // customers can drill down — دسته اصلی → زیردسته → زیرزیردسته → خدمت.
        services: [
          {
            slug: "large-cooling-appliances",
            name: "لوازم بزرگ و برودتی",
            keywords: ["یخچال", "لباسشویی", "ظرفشویی", "آبسردکن", "ساید"],
            specialties: [
              sp("fridge-repair", "تعمیر یخچال و فریزر", ["یخچال", "فریزر", "ساید بای ساید"]),
              sp("side-by-side-repair", "تعمیر یخچال ساید بای ساید", ["ساید"], "Side by Side Repair"),
              sp("refrigerator-gas", "شارژ گاز یخچال", ["گاز یخچال"], "Refrigerator Gas Charge"),
              sp("washer-repair", "تعمیر ماشین لباسشویی", ["لباسشویی"]),
              sp("dishwasher-repair", "تعمیر ماشین ظرفشویی", ["ظرفشویی"]),
              sp("dishwasher-industrial-repair", "تعمیر ظرفشویی صنعتی", ["ظرفشویی صنعتی"], "Industrial Dishwasher Repair"),
              sp("water-cooler-repair", "تعمیر آبسردکن", ["آبسردکن"]),
              sp("water-dispenser-repair", "تعمیر آبسردکن و آبجوش", ["آبسردکن", "آبجوش"], "Water Dispenser Repair"),
              sp("ice-maker-repair", "تعمیر یخساز", ["یخساز"], "Ice Maker Repair"),
              sp("water-purifier-repair", "تعمیر تصفیه آب خانگی", ["تصفیه آب"]),
            ],
          },
          {
            slug: "cooking-appliances",
            name: "لوازم پخت و پز",
            keywords: ["اجاق گاز", "فر", "مایکروویو", "پلوپز", "سماور", "نان پز"],
            specialties: [
              sp("microwave-repair", "تعمیر مایکروویو و اجاق گاز", ["مایکروفر", "اجاق گاز", "فر"]),
              sp("oven-repair", "تعمیر فر و اجاق", ["فر", "اجاق گاز"]),
              sp("built-in-oven-repair", "تعمیر فر توکار", ["فر توکار"], "Built-in Oven Repair"),
              sp("gas-stove-repair", "تعمیر اجاق گاز صفحه ای", ["اجاق صفحه ای"], "Gas Stove Repair"),
              sp("rice-cooker-repair", "تعمیر پلوپز و بخارپز", ["پلوپز", "بخارپز"]),
              sp("bread-maker-repair", "تعمیر نان پز", ["نان پز"], "Bread Maker Repair"),
              sp("toaster-repair", "تعمیر توستر و ساندویچ ساز", ["توستر", "ساندویچ ساز"], "Toaster Repair"),
              sp("tea-maker-repair", "تعمیر چای ساز و کتری برقی", ["چای ساز", "کتری برقی"]),
              sp("coffee-maker-repair", "تعمیر قهوه ساز و اسپرسوساز", ["قهوه ساز", "اسپرسوساز"]),
              sp("espresso-machine-pro-repair", "تعمیر اسپرسو ساز صنعتی", ["اسپرسو صنعتی"], "Pro Espresso Machine Repair"),
              sp("fryer-repair", "تعمیر سرخ کن", ["سرخ کن"]),
              sp("samovar-repair", "تعمیر سماور", ["سماور"]),
            ],
          },
          {
            slug: "food-preparation-appliances",
            name: "لوازم آماده‌سازی غذا",
            keywords: ["غذاساز", "چرخ گوشت", "مخلوط کن", "همزن", "آبمیوه"],
            specialties: [
              sp("food-processor-repair", "تعمیر غذاساز و خردکن", ["غذاساز", "خردکن"]),
              sp("meat-grinder-repair", "تعمیر چرخ گوشت", ["چرخ گوشت"]),
              sp("juicer-repair", "تعمیر آبمیوه گیری", ["آبمیوه گیری"]),
              sp("blender-repair", "تعمیر مخلوط کن", ["مخلوط کن", "بلندر"], "Blender Repair"),
              sp("mixer-repair", "تعمیر همزن برقی", ["همزن"], "Mixer Repair"),
            ],
          },
          {
            slug: "cleaning-and-comfort-appliances",
            name: "لوازم نظافت و تهویه",
            keywords: ["جاروبرقی", "بخارشوی", "اتو", "جارو رباتیک", "تصفیه هوا", "پنکه"],
            specialties: [
              sp("vacuum-repair", "تعمیر جاروبرقی", ["جاروبرقی"]),
              sp("vacuum-robot-repair", "تعمیر جارو رباتیک", ["جارو رباتیک"], "Robot Vacuum Repair"),
              sp("steam-cleaner-repair", "تعمیر بخارشوی", ["بخارشوی"]),
              sp("iron-repair", "تعمیر اتو", ["اتو"]),
              sp("sewing-machine-repair", "تعمیر چرخ خیاطی", ["چرخ خیاطی"]),
              sp("air-purifier-repair", "تعمیر تصفیه هوا", ["تصفیه هوا"], "Air Purifier Repair"),
              sp("fan-repair", "تعمیر پنکه", ["پنکه"]),
              sp("humidifier-repair", "تعمیر بخور و رطوبت ساز", ["بخور"]),
            ],
          },
          {
            slug: "personal-and-entertainment-appliances",
            name: "لوازم شخصی و سرگرمی",
            keywords: ["تلویزیون", "سشوار", "تردمیل", "لوازم برقی کوچک"],
            specialties: [
              sp("tv-repair", "تعمیر تلویزیون", ["تلویزیون", "ال سی دی", "ال ای دی"]),
              sp("treadmill-repair", "تعمیر تردمیل و تجهیزات ورزشی", ["تردمیل"]),
              sp("hair-dryer-repair", "تعمیر سشوار", ["سشوار"], "Hair Dryer Repair"),
              sp("small-appliance", "تعمیر لوازم برقی کوچک", ["چرخ گوشت", "آبمیوه گیری", "توستر"]),
            ],
          },
        ],
        specialties: [],
      },
      {
        slug: "audio-visual",
        name: "صوتی و تصویری",
        keywords: ["صوتی", "تصویری"],
        specialties: [
          sp("home-theater-install", "نصب سینما خانگی", ["سینما خانگی", "ساندبار"]),
          sp("satellite-install", "نصب ماهواره و آنتن", ["ماهواره", "آنتن"]),
          sp("security-camera-repair", "تعمیر دوربین مداربسته", ["دوربین", "مداربسته"]),
          sp("smart-tv-setup", "راه اندازی تلویزیون هوشمند", ["تلویزیون هوشمند", "اندروید تی وی"]),
          sp("projector-install", "نصب ویدئو پروژکتور", ["پروژکتور"], "Projector Installation"),
          sp("sound-system-install", "نصب سیستم صوتی خانگی", ["سیستم صوتی"], "Sound System"),
        ],
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────
  {
    slug: "cleaning",
    name: "نظافت و خدمات منزل",
    nameEn: "Cleaning & Housekeeping",
    icon: "🧹",
    keywords: ["نظافت", "نظافتچی", "خدمتکار", "تمیزکاری"],
    subcategories: [
      {
        slug: "general-cleaning",
        name: "نظافت عمومی",
        keywords: ["نظافت منزل", "نظافت"],
        specialties: [
          sp("home-cleaning", "نظافت منزل", ["نظافت خانه", "نظافتچی منزل"]),
          sp("office-cleaning", "نظافت اداری و شرکتی", ["نظافت شرکت", "نظافت اداره"]),
          sp("stairwell-cleaning", "نظافت راه‌پله و مشاعات", ["راه پله", "مشاعات"]),
          sp("post-construction", "نظافت پس از ساخت‌وساز", ["نظافت بعد بنایی"]),
          sp("window-cleaning", "شیشه‌شویی", ["شیشه شور", "نظافت شیشه"]),
          sp("industrial-cleaning", "نظافت صنعتی", ["نظافت صنعتی"]),
          sp("move-cleaning", "نظافت پس از اسباب کشی", ["نظافت اسباب کشی"]),
          sp("housekeeping-deep", "خانه تکانی", ["خانه تکانی"]),
          sp("daily-housekeeping", "نظافت روزمزد", ["نظافت روزمزد", "کارگر روزمزد"], "Daily Housekeeping"),
          sp("move-out-cleaning", "نظافت پایان قرارداد اجاره", ["نظافت تخلیه"], "Move-out Cleaning"),
          sp("hospital-cleaning", "نظافت بیمارستان و کلینیک", ["نظافت بیمارستان"], "Hospital Cleaning"),
          sp("school-cleaning", "نظافت مدرسه", ["نظافت مدرسه"], "School Cleaning"),
          sp("corona-disinfection", "ضدعفونی کرونا و ویروس", ["ضدعفونی ویروس"], "Corona Disinfection"),
        ],
      },
      {
        slug: "deep-cleaning",
        name: "شستشوی تخصصی",
        keywords: ["قالیشویی", "مبل شویی"],
        specialties: [
          sp("carpet-wash", "قالیشویی و موکت‌شویی", ["قالی شویی", "فرش شویی", "موکت شویی"]),
          sp("sofa-wash", "مبل‌شویی", ["مبل شویی", "شستشوی مبل"]),
          sp("dry-cleaning", "خشکشویی", ["خشکشویی لباس"]),
          sp("mattress-wash", "شستشوی تشک", ["تشک شویی"]),
          sp("curtain-wash", "شستشوی پرده", ["پرده شویی"]),
          sp("curtain-cleaning-pro", "شستشوی پرده در محل", ["پرده شویی"]),
          sp("mattress-cleaning-pro", "شستشوی تشک خوشخواب", ["تشک شویی"]),
          sp("carpet-repair-pro", "قالیشویی و رفوگری", ["رفوگری"]),
          sp("office-chair-cleaning", "شستشوی صندلی اداری", ["صندلی اداری"], "Office Chair Cleaning"),
          sp("carpet-dyeing", "رنگرزی فرش", ["رنگرزی"], "Carpet Dyeing"),
          sp("leather-cleaning", "شستشوی مبل چرم", ["مبل چرم"], "Leather Cleaning"),
        ],
      },
      {
        slug: "pest-control",
        name: "سمپاشی و ضدعفونی",
        keywords: ["سمپاشی", "حشرات", "ضدعفونی"],
        specialties: [
          sp("pest-spray", "سمپاشی حشرات", ["سوسک", "مورچه", "ساس", "سمپاشی"]),
          sp("rodent-control", "دفع موش و جوندگان", ["موش", "جوندگان"]),
          sp("disinfection", "ضدعفونی و گندزدایی", ["ضد عفونی", "گندزدایی"]),
          sp("termite-control", "سمپاشی موریانه", ["موریانه"]),
          sp("cockroach-control", "سمپاشی سوسک", ["سوسک"]),
          sp("ant-control", "سمپاشی مورچه", ["مورچه"]),
          sp("bedbug-spray", "سمپاشی ساس", ["ساس"], "Bedbug Spray"),
          sp("snake-repellent", "دفع مار و عقرب", ["مار", "عقرب"], "Snake Repellent"),
        ],
      },
      {
        slug: "household-staff",
        name: "نیروی خدماتی",
        keywords: ["خدمتکار", "پذیرایی"],
        specialties: [
          sp("housekeeper", "خدمتکار منزل", ["خدمتکار", "کارگر منزل"]),
          sp("catering-staff", "نیروی پذیرایی", ["گارسون", "پذیرایی"]),
          sp("building-caretaker", "سرایدار ساختمان", ["سرایدار"]),
          sp("guest-hosting", "مهمانداری مجالس", ["مهماندار"], "Guest Hosting"),
          sp("day-laborer", "کارگر ساده روزمزد", ["کارگر ساده"], "Day Laborer"),
          sp("babysitting-hourly", "پرستار ساعتی کودک", ["پرستار ساعتی"], "Hourly Babysitting"),
        ],
      },
      {
        slug: "specialized-cleaning",
        name: "نظافت تخصصی",
        keywords: ["تخصصی", "صنعتی"],
        specialties: [
          sp("factory-deep-cleaning", "نظافت صنعتی و کارخانه", ["نظافت صنعتی", "کارخانه"]),
          sp("housekeeping-move", "نظافت بعد از اسباب کشی", ["نظافت اسباب کشی"]),
          sp("pool-cleaning", "نظافت استخر", ["نظافت استخر"]),
          sp("carpet-repair", "رفوگری فرش", ["رفوگری", "فرش"]),
          sp("factory-shed-cleaning", "نظافت کارخانه و سوله", ["نظافت کارخانه"], "Factory Shed Cleaning"),
        ],
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────
  {
    slug: "transport",
    name: "حمل و نقل و باربری",
    nameEn: "Moving & Logistics",
    icon: "🚚",
    keywords: ["باربری", "اتوبار", "حمل بار", "اسباب کشی"],
    subcategories: [
      {
        slug: "moving",
        name: "اسباب‌کشی",
        keywords: ["اسباب کشی", "جابجایی"],
        specialties: [
          sp("home-moving", "اسباب‌کشی منزل", ["اسباب کشی", "حمل اثاثیه"]),
          sp("office-moving", "جابجایی لوازم اداری", ["اسباب کشی اداری"]),
          sp("packing", "بسته‌بندی اثاثیه", ["بسته بندی", "کارتن"]),
          sp("heavy-moving", "حمل لوازم سنگین", ["پیانو", "گاوصندوق"]),
          sp("student-moving", "اسباب کشی دانشجویی", ["دانشجویی"]),
          sp("villa-moving", "اسباب کشی ویلا", ["ویلا"]),
          sp("moving-with-worker", "اسباب کشی با کارگر", ["با کارگر"], "Moving with Workers"),
          sp("packing-professional", "بسته بندی حرفه‌ای", ["بسته بندی حرفه‌ای"], "Professional Packing"),
          sp("furniture-disassembly", "باز و بسته کردن مبلمان", ["باز کردن مبلمان"], "Furniture Disassembly"),
        ],
      },
      {
        slug: "freight",
        name: "حمل بار",
        keywords: ["حمل بار", "بار"],
        specialties: [
          sp("pickup-truck", "وانت‌بار", ["وانت", "نیسان"]),
          sp("intercity-freight", "باربری بین‌شهری", ["باربری شهرستان", "تریلی"]),
          sp("courier", "پیک موتوری", ["پیک", "موتور", "ارسال فوری"]),
          sp("debris-removal", "حمل نخاله ساختمانی", ["نخاله", "خاور"]),
          sp("crane-service", "جرثقیل و بالابر", ["جرثقیل", "بالابر"]),
          sp("tow-truck", "یدک کش و خودروبر", ["یدک کش"]),
          sp("refrigerated-transport", "حمل بار یخچالی", ["یخچالی"]),
          sp("hazardous-transport", "حمل بار خطرناک", ["خطرناک"]),
          sp("car-transport", "حمل خودرو با خودروبر", ["حمل خودرو"], "Car Transport"),
          sp("motor-transport", "حمل موتورسیکلت", ["حمل موتور"], "Motorcycle Transport"),
          sp("express-courier", "پیک فوری و ویژه", ["پیک فوری"], "Express Courier"),
          sp("cold-chain-transport", "حمل زنجیره سرد", ["زنجیره سرد"], "Cold Chain"),
          sp("furniture-freight", "حمل مبلمان", ["حمل مبل"], "Furniture Freight"),
          sp("dump-truck-freight", "حمل با کامیون کمپرسی", ["کمپرسی"], "Dump Truck Freight"),
          sp("fridge-van-transport", "حمل با نیسان یخچالدار", ["نیسان یخچالی"], "Fridge Van Transport"),
        ],
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────
  {
    slug: "auto",
    name: "خودرو و موتورسیکلت",
    nameEn: "Automotive",
    icon: "🚗",
    keywords: ["ماشین", "خودرو", "مکانیکی", "اتومبیل"],
    subcategories: [
      {
        slug: "mechanical",
        name: "مکانیکی",
        keywords: ["مکانیک"],
        // 4th level (زیرزیردسته): 20 mechanical services grouped by system.
        services: [
          {
            slug: "engine-drivetrain",
            name: "موتور و انتقال قدرت",
            keywords: ["موتور", "گیربکس", "تسمه تایم", "کلاچ", "توربو", "ریمپ"],
            specialties: [
              sp("engine-repair", "تعمیر موتور خودرو", ["موتور", "تعمیرات موتور"]),
              sp("gearbox", "تعمیر گیربکس", ["گیربکس", "دنده"]),
              sp("timing-belt", "تعویض تسمه تایم", ["تسمه تایم"]),
              sp("clutch-repair", "تعمیر کلاچ", ["کلاچ"]),
              sp("turbo-repair", "تعمیر توربو شارژ", ["توربو"], "Turbo Repair"),
              sp("engine-tuning", "تنظیم موتور", ["تنظیم موتور"], "Engine Tuning"),
              sp("ecu-remap", "ریمپ ایسیو", ["ریمپ", "ایسیو"], "ECU Remap"),
              sp("car-heater-repair", "تعمیر بخاری خودرو", ["بخاری ماشین"], "Car Heater Repair"),
            ],
          },
          {
            slug: "suspension-brakes",
            name: "جلوبندی، فرمان و ترمز",
            keywords: ["جلوبندی", "فرمان", "ترمز", "لنت"],
            specialties: [
              sp("suspension", "جلوبندی و تنظیم فرمان", ["جلوبندی", "میزان فرمان"]),
              sp("brake-repair", "تعمیر ترمز", ["ترمز"]),
              sp("brake-pad-change", "تعویض لنت ترمز", ["لنت ترمز"], "Brake Pad Change"),
            ],
          },
          {
            slug: "general-maintenance",
            name: "سرویس و نگهداری عمومی",
            keywords: ["مکانیک سیار", "تعویض روغن", "دیاگ", "کارشناسی", "شمع"],
            specialties: [
              sp("mobile-mechanic", "مکانیک سیار", ["مکانیک سیار", "امداد مکانیکی"]),
              sp("oil-change", "تعویض روغن و فیلتر", ["تعویض روغن", "فیلتر"]),
              sp("diagnostics", "دیاگ و عیب‌یابی", ["دیاگ", "عیب یابی"]),
              sp("car-expertise", "کارشناسی خودرو", ["کارشناسی"]),
              sp("plate-change", "تعویض پلاک", ["تعویض پلاک"]),
              sp("spark-plug-change", "تعویض شمع خودرو", ["شمع"], "Spark Plug"),
            ],
          },
          {
            slug: "accessories-repair",
            name: "لوازم و تجهیزات خودرو",
            keywords: ["ایربگ", "سانروف", "کیلومتر"],
            specialties: [
              sp("airbag-repair", "تعمیر ایربگ", ["ایربگ"], "Airbag Repair"),
              sp("sunroof-repair", "تعمیر سانروف", ["سانروف"], "Sunroof Repair"),
              sp("kilometer-repair", "تعمیر کیلومتر", ["کیلومتر"], "Kilometer Repair"),
            ],
          },
        ],
        specialties: [],
      },
      {
        slug: "body-paint",
        name: "صافکاری و رنگ",
        keywords: ["صافکاری", "نقاشی خودرو"],
        specialties: [
          sp("dent-repair", "صافکاری", ["صافکار", "بدنه"]),
          sp("car-painting", "نقاشی خودرو", ["رنگ خودرو", "رنگ کاری ماشین"]),
          sp("pdr", "صافکاری بدون رنگ (PDR)", ["پی دی آر", "مکش"]),
          sp("paint-protection", "سرامیک بدنه و کاور", ["سرامیک", "کاور"]),
          sp("full-body-paint", "نقاشی تمام بدنه", ["نقاشی کامل"], "Full Body Paint"),
          sp("ceramic-coating-pro", "سرامیک بدنه حرفه‌ای", ["سرامیک بدنه"], "Ceramic Coating"),
          sp("bodykit-install", "نصب بادی کیت", ["بادی کیت"], "Body Kit"),
          sp("windshield-repair", "ترمیم و تعویض شیشه خودرو", ["شیشه خودرو"], "Windshield Repair"),
          sp("dent-paintless-pro", "صافکاری PDR حرفه‌ای", ["PDR حرفه‌ای"], "Pro PDR"),
        ],
      },
      {
        slug: "auto-electrical",
        name: "برق و باتری",
        keywords: ["برق خودرو", "باتری"],
        specialties: [
          sp("auto-electric", "برق‌کاری خودرو", ["برقکار خودرو", "سیم کشی خودرو"]),
          sp("battery-service", "باتری‌سازی و امداد باتری", ["باتری", "باطری"]),
          sp("car-audio", "نصب سیستم صوتی خودرو", ["ضبط", "باند", "سیستم صوتی"]),
          sp("car-ac-repair", "تعمیر کولر ماشین", ["کولر ماشین"]),
          sp("car-ac-gas", "شارژ گاز کولر ماشین", ["شارژ گاز کولر"]),
          sp("car-alarm-install", "نصب دزدگیر خودرو", ["دزدگیر خودرو"], "Car Alarm Install"),
          sp("central-lock-repair", "تعمیر قفل مرکزی", ["قفل مرکزی"], "Central Lock"),
          sp("window-lift-repair", "تعمیر شیشه بالابر", ["شیشه بالابر"], "Window Lift"),
          sp("heavy-auto-electric", "برق خودرو سنگین", ["برق کامیون"], "Heavy Auto Electric"),
          sp("car-diagnostic-pro", "دیاگ تخصصی", ["دیاگ تخصصی"], "Pro Diagnostic"),
        ],
      },
      {
        slug: "auto-services",
        name: "خدمات جانبی خودرو",
        keywords: ["کارواش", "لاستیک"],
        specialties: [
          sp("car-wash", "کارواش سیار", ["کارواش", "شستشوی خودرو"]),
          sp("tire-service", "تعویض و بالانس لاستیک", ["لاستیک", "پنچرگیری", "بالانس"]),
          sp("towing", "امداد خودرو و یدک‌کش", ["یدک کش", "امداد خودرو", "خودروبر"]),
          sp("car-detailing", "پولیش و صفرشویی", ["پولیش", "دیتیلینگ", "سرامیک بدنه"]),
          sp("car-inspection", "کارشناسی فنی خودرو", ["کارشناسی فنی"]),
          sp("car-wash-home", "کارواش در منزل", ["کارواش منزل"]),
          sp("nano-wash", "کارواش نانو", ["نانو"], "Nano Wash"),
          sp("interior-detailing", "دیتیلینگ داخلی", ["دیتیلینگ داخلی"], "Interior Detailing"),
          sp("engine-bay-cleaning", "صفرشویی موتور", ["صفرشویی موتور"], "Engine Bay Cleaning"),
        ],
      },
      {
        slug: "motorcycle",
        name: "موتورسیکلت",
        keywords: ["موتور", "موتورسیکلت"],
        specialties: [
          sp("motorcycle-repair", "تعمیر موتورسیکلت", ["تعمیر موتور", "مکانیک موتور"]),
          sp("electric-motorcycle-repair", "تعمیر موتورسیکلت برقی", ["موتور برقی"], "Electric Motorcycle Repair"),
          sp("motorcycle-service", "سرویس دوره ای موتورسیکلت", ["سرویس موتور"], "Motorcycle Service"),
        ],
      },
      {
        slug: "car-accessories",
        name: "لوازم جانبی و آپشن",
        keywords: ["آپشن", "لوازم جانبی"],
        specialties: [
          sp("car-wrapping", "کاور و بادی فنس خودرو", ["کاور خودرو", "بادی فنس"]),
          sp("window-tinting", "شیشه دودی و ضد آفتاب", ["شیشه دودی", "دودی کردن"]),
          sp("car-gps-install", "نصب ردیاب خودرو", ["ردیاب", "جی پی اس"]),
          sp("car-seat-cover", "روکش صندلی خودرو", ["روکش صندلی"]),
          sp("floor-mat-install", "نصب کفپوش خودرو", ["کفپوش خودرو"], "Floor Mat"),
          sp("steering-cover", "روکش فرمان", ["روکش فرمان"], "Steering Cover"),
          sp("headlight-tint", "دودی کردن چراغ", ["دودی چراغ"], "Headlight Tint"),
        ],
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────
  {
    slug: "digital",
    name: "دیجیتال و فناوری اطلاعات",
    nameEn: "Digital & IT",
    icon: "💻",
    keywords: ["کامپیوتر", "آی تی", "IT", "نرم افزار"],
    subcategories: [
      {
        slug: "device-repair",
        name: "تعمیر دستگاه",
        keywords: ["تعمیر موبایل", "تعمیر لپ تاپ"],
        specialties: [
          sp("mobile-repair", "تعمیر موبایل و تبلت", ["تعمیر موبایل", "تعمیر گوشی", "تبلت"]),
          sp("laptop-repair", "تعمیر لپ‌تاپ و کامپیوتر", ["تعمیر لپ تاپ", "تعمیر کامپیوتر", "پی سی"]),
          sp("printer-repair", "تعمیر پرینتر و اسکنر", ["پرینتر", "چاپگر", "اسکنر"]),
          sp("data-recovery", "بازیابی اطلاعات", ["ریکاوری", "بازیابی هارد"]),
          sp("console-repair", "تعمیر کنسول بازی", ["پلی استیشن", "ایکس باکس"]),
          sp("smartwatch-repair", "تعمیر ساعت هوشمند", ["ساعت هوشمند"]),
          sp("modem-repair", "تعمیر مودم و اینترنت", ["مودم"]),
          sp("tablet-repair", "تعمیر تبلت", ["تبلت"], "Tablet Repair"),
          sp("iphone-repair", "تعمیر آیفون", ["آیفون"], "iPhone Repair"),
          sp("hardware-upgrade", "ارتقا سخت افزار کامپیوتر", ["ارتقا", "سخت افزار"], "Hardware Upgrade"),
          sp("drone-repair", "تعمیر پهپاد", ["پهپاد", "درون"], "Drone Repair"),
        ],
      },
      {
        slug: "software-dev",
        name: "توسعه نرم‌افزار",
        keywords: ["برنامه نویسی", "توسعه"],
        specialties: [
          sp("web-design", "طراحی سایت", ["طراحی وب", "وردپرس", "سایت"]),
          sp("app-dev", "برنامه‌نویسی اپلیکیشن", ["اپلیکیشن", "اندروید", "iOS"]),
          sp("backend-dev", "برنامه‌نویسی بک‌اند", ["بک اند", "API"]),
          sp("ui-ux", "طراحی رابط کاربری UI/UX", ["یو آی", "یو ایکس", "فیگما"]),
          sp("bot-dev", "ساخت ربات تلگرام و واتساپ", ["ربات", "بات"]),
          sp("wordpress-design", "طراحی سایت وردپرس", ["وردپرس"], "WordPress Design"),
          sp("shopify-store", "طراحی فروشگاه اینترنتی", ["فروشگاه اینترنتی"], "Online Store Design"),
          sp("api-development", "توسعه API", ["API"], "API Development"),
          sp("flutter-app-dev", "توسعه اپ فلاتر", ["فلاتر"], "Flutter App Dev"),
          sp("python-backend-dev", "برنامه نویسی پایتون بک اند", ["پایتون بک اند"], "Python Backend Dev"),
          sp("database-design", "طراحی دیتابیس", ["دیتابیس", "پایگاه داده"], "Database Design"),
        ],
      },
      {
        slug: "digital-marketing",
        name: "دیجیتال مارکتینگ",
        keywords: ["مارکتینگ", "تبلیغات آنلاین"],
        specialties: [
          sp("seo", "سئو و بهینه‌سازی", ["سئو", "SEO", "بهینه سازی گوگل"]),
          sp("content-creation", "تولید محتوا", ["محتوا", "کپی رایتینگ"]),
          sp("social-media", "مدیریت شبکه‌های اجتماعی", ["اینستاگرام", "ادمین پیج"]),
          sp("google-ads", "تبلیغات گوگل و آنلاین", ["گوگل ادز", "تبلیغات کلیکی"]),
          sp("instagram-ads", "تبلیغات اینستاگرام", ["تبلیغات اینستاگرام"], "Instagram Ads"),
          sp("content-marketing", "بازاریابی محتوایی", ["بازاریابی محتوا"], "Content Marketing"),
          sp("email-marketing", "ایمیل مارکتینگ", ["ایمیل مارکتینگ"], "Email Marketing"),
          sp("video-content-production", "تولید محتوای ویدیویی", ["محتوای ویدیویی"], "Video Content"),
          sp("tiktok-marketing", "تبلیغات تیک تاک", ["تیک تاک"], "TikTok Marketing"),
          sp("snapchat-ads", "تبلیغات اسنپ چت", ["اسنپ چت"], "Snapchat Ads"),
        ],
      },
      {
        slug: "it-support",
        name: "پشتیبانی شبکه",
        keywords: ["شبکه", "سرور"],
        specialties: [
          sp("network-setup", "راه‌اندازی شبکه", ["شبکه", "پسیو", "اکتیو"]),
          sp("server-admin", "مدیریت سرور و هاست", ["سرور", "هاست", "لینوکس"]),
          sp("os-install", "نصب ویندوز و نرم‌افزار", ["نصب ویندوز", "نرم افزار"]),
          sp("smart-home", "نصب خانه هوشمند", ["خانه هوشمند", "هوشمند سازی"]),
          sp("voip-setup", "راه اندازی ویپ", ["ویپ", "VoIP"]),
          sp("cctv-network", "نصب شبکه دوربین", ["شبکه دوربین"]),
          sp("wifi-setup", "راه اندازی وای فای", ["وای فای"], "WiFi Setup"),
          sp("windows-server-install", "نصب ویندوز سرور", ["ویندوز سرور"], "Windows Server Install"),
          sp("microsoft-support", "پشتیبانی شبکه مایکروسافت", ["مایکروسافت"], "Microsoft Support"),
        ],
      },
      {
        slug: "emerging-tech",
        name: "فناوری‌های نوظهور",
        keywords: ["هوش مصنوعی", "بلاکچین"],
        specialties: [
          sp("ai-development", "توسعه هوش مصنوعی", ["هوش مصنوعی", "AI", "یادگیری ماشین"]),
          sp("data-analysis", "تحلیل داده", ["داده", "تحلیل", "BI"]),
          sp("cybersecurity", "امنیت سایبری", ["امنیت", "هک", "تست نفوذ"]),
          sp("cloud-services", "خدمات ابری", ["ابر", "کلود", "AWS"]),
          sp("blockchain-dev", "توسعه بلاکچین", ["بلاکچین", "قرارداد هوشمند"]),
          sp("iot-development", "اینترنت اشیا", ["IoT", "اینترنت اشیا"]),
          sp("game-development", "بازی سازی", ["بازی", "یونیتی"]),
          sp("ar-vr", "واقعیت افزوده و مجازی", ["AR", "VR", "متاورس"]),
          sp("ecommerce-dev", "راه اندازی فروشگاه اینترنتی", ["فروشگاه", "ووکامرس", "شاپیفای"]),
          sp("chatbot-development", "ساخت چت بات", ["چت بات"], "Chatbot Development"),
          sp("office-automation", "اتوماسیون اداری", ["اتوماسیون"], "Office Automation"),
          sp("image-processing", "پردازش تصویر", ["پردازش تصویر"], "Image Processing"),
          sp("voice-bot", "ساخت ویس بات", ["ویس بات"], "Voice Bot"),
          sp("data-engineering", "مهندسی داده", ["مهندسی داده"], "Data Engineering"),
          sp("pen-test", "تست نفوذ و امنیت", ["تست نفوذ", "پن تست"], "Penetration Testing"),
          sp("data-mining", "داده کاوی", ["داده کاوی"], "Data Mining"),
        ],
      },
      {
        slug: "tech-support",
        name: "پشتیبانی فنی",
        keywords: ["پشتیبانی", "ساپورت"],
        specialties: [
          sp("remote-support", "پشتیبانی ریموت", ["ریموت", "انی دسک"], "Remote Support"),
          sp("it-consulting", "مشاوره IT", ["مشاوره آی تی"], "IT Consulting"),
          sp("software-installation", "نصب نرم افزار تخصصی", ["نصب نرم افزار"], "Software Installation"),
        ],
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────
  {
    slug: "beauty",
    name: "زیبایی و آرایش",
    nameEn: "Beauty & Grooming",
    icon: "💄",
    keywords: ["آرایشگاه", "سالن زیبایی", "زیبایی"],
    subcategories: [
      {
        slug: "hair",
        name: "خدمات مو",
        keywords: ["مو", "آرایشگر"],
        specialties: [
          sp("womens-hair", "آرایشگری زنانه", ["آرایشگر زنانه", "سالن زنانه"]),
          sp("mens-barber", "پیرایش مردانه", ["آرایشگر مردانه", "سلمانی", "پیرایشگر"]),
          sp("hair-color", "رنگ و مش مو", ["رنگ مو", "مش", "لایت", "بالیاژ", "آمبره"]),
          sp("keratin", "کراتینه و احیای مو", ["کراتین", "بوتاکس مو", "پروتئین تراپی"]),
          sp("hair-extension", "اکستنشن مو", ["اکستنشن"]),
          sp("bridal-hair", "شینیون عروس", ["شینیون", "بافت مو"]),
          sp("hair-straightening", "صافی و احیای مو", ["صافی مو"]),
          sp("hair-loss-treatment", "درمان ریزش مو", ["ریزش مو"]),
          sp("men-haircut", "کوتاهی مو مردانه", ["کوتاهی مردانه"], "Men Haircut"),
          sp("women-haircut", "کوتاهی مو زنانه", ["کوتاهی زنانه"], "Women Haircut"),
          sp("hair-braiding", "بافت مو", ["بافت"], "Hair Braiding"),
          sp("hair-protein", "پروتئین تراپی مو", ["پروتئین مو"], "Hair Protein"),
          sp("brow-lift", "لیفت ابرو", ["لیفت ابرو"], "Brow Lift"),
          sp("lash-lamination", "لمینت مژه", ["لمینت مژه"], "Lash Lamination"),
        ],
      },
      {
        slug: "skin",
        name: "پوست و مراقبت",
        keywords: ["پوست", "فیشیال"],
        specialties: [
          sp("facial", "پاکسازی و فیشیال پوست", ["پاکسازی پوست", "فیشیال", "میکرودرم"]),
          sp("laser-hair", "لیزر موهای زائد", ["لیزر", "موهای زائد"]),
          sp("epilation", "اپیلاسیون و وکس", ["اپیلاسیون", "وکس", "موم"]),
          sp("skin-rejuvenation", "جوانسازی پوست", ["مزوتراپی", "هایفو", "جوانسازی"]),
          sp("botox", "تزریق بوتاکس", ["بوتاکس"]),
          sp("filler", "تزریق ژل و فیلر", ["فیلر", "ژل"]),
          sp("microblading", "میکروبلیدینگ", ["میکروبلیدینگ"], "Microblading"),
          sp("microneedling", "میکرونیدلینگ", ["میکرونیدلینگ"], "Microneedling"),
          sp("skin-mesotherapy", "مزوتراپی صورت", ["مزوتراپی"], "Mesotherapy"),
          sp("eyeliner-tattoo", "تتو خط چشم", ["تتو خط چشم"], "Eyeliner Tattoo"),
          sp("lip-tattoo", "تتو لب و رژ لب دائم", ["تتو لب"], "Lip Tattoo"),
          sp("face-deep-clean", "پاکسازی عمیق صورت", ["پاکسازی عمیق"], "Deep Face Cleaning"),
        ],
      },
      {
        slug: "makeup-nails",
        name: "میکاپ و ناخن",
        keywords: ["میکاپ", "ناخن"],
        specialties: [
          sp("bridal-makeup", "میکاپ عروس", ["میکاپ عروس", "گریم عروس"]),
          sp("party-makeup", "میکاپ مجلسی", ["میکاپ", "گریم"]),
          sp("nail-art", "کاشت و طراحی ناخن", ["کاشت ناخن", "ناخن کار", "ژلیش", "مانیکور"]),
          sp("lash-brow", "کاشت مژه و ابرو", ["کاشت مژه", "لیفت مژه", "میکروبلیدینگ", "تاتو ابرو"]),
          sp("tattoo-body", "تتو بدن", ["تتو"]),
          sp("eyelash-extension", "اکستنشن مژه", ["اکستنشن مژه"], "Eyelash Extension"),
          sp("gel-polish", "ژلیش ناخن", ["ژلیش"], "Gel Polish"),
          sp("nail-implant", "کاشت ناخن پودری", ["کاشت پودری"], "Nail Implant"),
          sp("nail-design-pro", "طراحی ناخن حرفه‌ای", ["طراحی ناخن"], "Pro Nail Design"),
        ],
      },
      {
        slug: "massage",
        name: "ماساژ",
        keywords: ["ماساژ", "ماساژور"],
        specialties: [
          sp("relax-massage", "ماساژ ریلکسی", ["ماساژ ریلکسی", "ماساژ سوئدی"]),
          sp("therapeutic-massage", "ماساژ درمانی و ریلکسی", ["ماساژ درمانی", "ماساژ تخصصی", "ماساژ ریلکسی"]),
          sp("hot-stone-massage", "ماساژ سنگ داغ", ["سنگ داغ"], "Hot Stone Massage"),
          sp("sports-massage", "ماساژ ورزشی", ["ماساژ ورزشی"], "Sports Massage"),
        ],
      },
      {
        slug: "bridal-services",
        name: "خدمات عروس",
        keywords: ["عروس", "عروسی"],
        specialties: [
          sp("bridal-package", "پکیج کامل عروس", ["عروس", "پکیج عروس"]),
          sp("henna-artist", "طراحی حنا", ["حنا", "نقش حنا"]),
          sp("bridal-car-decor", "گل آرایی ماشین عروس", ["ماشین عروس", "گل ماشین"]),
          sp("bridal-makeup-home", "میکاپ عروس در منزل", ["عروس در منزل"], "Bridal Makeup at Home"),
          sp("wedding-dress-rental", "اجاره لباس عروس", ["اجاره لباس عروس"], "Wedding Dress Rental"),
        ],
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────
  {
    slug: "education",
    name: "آموزش و تدریس",
    nameEn: "Education & Tutoring",
    icon: "📚",
    keywords: ["معلم", "مدرس", "تدریس", "کلاس", "آموزشگاه"],
    subcategories: [
      {
        slug: "academic",
        name: "دروس مدرسه و کنکور",
        keywords: ["کنکور", "مدرسه"],
        specialties: [
          sp("math-tutor", "تدریس ریاضی", ["ریاضی", "حسابان", "هندسه"]),
          sp("physics-tutor", "تدریس فیزیک", ["فیزیک"]),
          sp("chemistry-tutor", "تدریس شیمی", ["شیمی"]),
          sp("biology-tutor", "تدریس زیست‌شناسی", ["زیست", "زیست شناسی"]),
          sp("literature-tutor", "تدریس ادبیات و عربی", ["ادبیات", "عربی", "دینی"]),
          sp("elementary-tutor", "معلم خصوصی ابتدایی", ["ابتدایی", "دبستان"]),
          sp("konkur-counseling", "مشاوره کنکور و انتخاب رشته", ["مشاوره کنکور", "انتخاب رشته"]),
          sp("physics-tutor-adv", "تدریس فیزیک پیشرفته", ["فیزیک"]),
          sp("chemistry-lab", "آزمایشگاه شیمی", ["آزمایشگاه"]),
          sp("history-tutor", "تدریس تاریخ و جغرافیا", ["تاریخ", "جغرافیا"], "History Tutor"),
          sp("science-tutor", "تدریس علوم", ["علوم"], "Science Tutor"),
          sp("computer-tutor", "تدریس کامپیوتر مدرسه", ["کامپیوتر"], "Computer Tutor"),
          sp("konkur-math", "ریاضی کنکور", ["ریاضی کنکور"], "Konkur Math"),
          sp("abacus-training", "آموزش چرتکه", ["چرتکه"], "Abacus Training"),
          sp("sign-language-teaching", "آموزش زبان اشاره", ["زبان اشاره"], "Sign Language Teaching"),
        ],
      },
      {
        slug: "languages",
        name: "زبان‌های خارجی",
        keywords: ["زبان", "مکالمه"],
        specialties: [
          sp("english-tutor", "تدریس زبان انگلیسی", ["انگلیسی", "مکالمه انگلیسی"]),
          sp("ielts-toefl", "آمادگی آیلتس و تافل", ["آیلتس", "تافل", "IELTS", "TOEFL"]),
          sp("german-tutor", "تدریس زبان آلمانی", ["آلمانی"]),
          sp("french-tutor", "تدریس زبان فرانسه", ["فرانسه", "فرانسوی"]),
          sp("turkish-tutor", "تدریس زبان ترکی استانبولی", ["ترکی", "استانبولی"]),
          sp("arabic-tutor", "تدریس زبان عربی", ["عربی مکالمه"]),
          sp("spanish-tutor", "تدریس زبان اسپانیایی", ["اسپانیایی"]),
          sp("italian-tutor", "تدریس زبان ایتالیایی", ["ایتالیایی"]),
          sp("russian-tutor", "تدریس زبان روسی", ["روسی"], "Russian Tutor"),
          sp("chinese-tutor", "تدریس زبان چینی", ["چینی"], "Chinese Tutor"),
          sp("korean-tutor", "تدریس زبان کره ای", ["کره ای"], "Korean Tutor"),
          sp("japanese-tutor", "تدریس زبان ژاپنی", ["ژاپنی"], "Japanese Tutor"),
        ],
      },
      {
        slug: "arts-skills",
        name: "هنر و مهارت",
        keywords: ["هنر", "مهارت"],
        specialties: [
          sp("music-tutor", "آموزش موسیقی", ["پیانو", "گیتار", "ویولن", "سنتور", "تار", "سه تار", "دف"]),
          sp("painting-tutor", "آموزش نقاشی و طراحی", ["نقاشی", "طراحی", "خوشنویسی"]),
          sp("cooking-class", "آموزش آشپزی و شیرینی‌پزی", ["آشپزی", "شیرینی پزی", "قنادی"]),
          sp("sewing-class", "آموزش خیاطی", ["خیاطی", "طراحی لباس"]),
          sp("driving-instructor", "آموزش رانندگی", ["رانندگی", "آموزشگاه رانندگی"]),
          sp("photography-class", "آموزش عکاسی", ["عکاسی"], "Photography Class"),
          sp("videography-class", "آموزش فیلمبرداری", ["فیلمبرداری"], "Videography Class"),
          sp("editing-class", "آموزش تدوین", ["تدوین"], "Editing Class"),
        ],
      },
      {
        slug: "professional-training",
        name: "آموزش تخصصی و شغلی",
        keywords: ["آموزش حرفه‌ای"],
        specialties: [
          sp("programming-class", "آموزش برنامه‌نویسی", ["پایتون", "جاوا", "برنامه نویسی"]),
          sp("graphic-class", "آموزش نرم‌افزارهای گرافیک", ["فتوشاپ", "ایلاستریتور", "پریمیر"]),
          sp("accounting-class", "آموزش حسابداری", ["حسابداری", "سپیدار", "هلو", "اکسل"]),
          sp("business-class", "آموزش بورس و بازارهای مالی", ["بورس", "فارکس", "ارز دیجیتال"]),
          sp("icdl-training", "آموزش ICDL", ["ICDL"], "ICDL Training"),
          sp("solidworks-training", "آموزش سالیدورک", ["سالیدورک"], "SolidWorks Training"),
          sp("autocad-training", "آموزش اتوکد", ["اتوکد"], "AutoCAD Training"),
          sp("excel-training", "آموزش اکسل پیشرفته", ["اکسل"], "Advanced Excel"),
          sp("forex-gold-training", "آموزش فارکس و طلا", ["فارکس طلا"], "Forex Gold Training"),
          sp("crypto-trading-training", "آموزش ترید ارز دیجیتال", ["ترید ارز دیجیتال"], "Crypto Trading Training"),
          sp("python-training", "آموزش پایتون", ["پایتون"], "Python Training"),
          sp("flutter-training", "آموزش فلاتر", ["فلاتر"], "Flutter Training"),
        ],
      },
      {
        slug: "online-education",
        name: "آموزش آنلاین",
        keywords: ["آنلاین", "مجازی"],
        specialties: [
          sp("online-course-production", "تولید دوره آنلاین", ["دوره آنلاین", "ویدیو آموزشی"]),
          sp("exam-proctoring", "مراقبت آزمون آنلاین", ["مراقبت آزمون"]),
          sp("lms-setup", "راه اندازی سامانه آموزش آنلاین", ["LMS", "سامانه آموزش"], "LMS Setup"),
          sp("educational-support", "پشتیبانی آموزشی", ["پشتیبانی آموزشی"], "Educational Support"),
        ],
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────
  {
    slug: "health-care",
    name: "سلامت و مراقبت",
    nameEn: "Health & Care",
    icon: "🩺",
    keywords: ["پرستار", "درمان", "سلامت", "پزشکی"],
    subcategories: [
      {
        slug: "home-nursing",
        name: "پرستاری در منزل",
        keywords: ["پرستار", "مراقب"],
        specialties: [
          sp("elderly-care", "پرستاری سالمند", ["پرستار سالمند", "مراقب سالمند", "نگهداری سالمند"]),
          sp("patient-care", "پرستاری بیمار", ["پرستار بیمار", "همراه بیمار"]),
          sp("child-care", "نگهداری کودک", ["پرستار کودک", "پرستار بچه", "نگهداری بچه"]),
          sp("newborn-care", "مراقبت از نوزاد", ["پرستار نوزاد", "مادریار"]),
          sp("dementia-care", "مراقبت از سالمند آلزایمری", ["آلزایمر", "زوال عقل"]),
          sp("disability-care", "مراقبت از معلول", ["معلول"]),
          sp("night-elderly-care", "پرستار شبانه روزی سالمند", ["شبانه روزی سالمند"], "Night Elderly Care"),
          sp("hospital-companion", "همراه بیمار در بیمارستان", ["همراه بیمار بیمارستان"], "Hospital Companion"),
          sp("disabled-children-care", "نگهداری کودک معلول", ["کودک معلول"], "Disabled Children Care"),
          sp("icu-nurse-home", "پرستار ICU در منزل", ["پرستار ICU"], "ICU Nurse Home"),
          sp("chemo-nurse", "پرستار شیمی درمانی", ["شیمی درمانی"], "Chemo Nurse"),
          sp("child-sick-care", "مراقبت از کودک بیمار", ["کودک بیمار"], "Sick Child Care"),
        ],
      },
      {
        slug: "medical-home",
        name: "خدمات پزشکی در منزل",
        keywords: ["پزشک در منزل", "ویزیت"],
        // 4th level (زیرزیردسته): 20 home-medical services grouped by type.
        services: [
          {
            slug: "home-doctor-visit",
            name: "ویزیت پزشک در منزل",
            keywords: ["پزشک در منزل", "دکتر در منزل", "ویزیت اطفال", "ویزیت زنان", "ویزیت قلب"],
            specialties: [
              sp("home-doctor", "ویزیت پزشک در منزل", ["پزشک در منزل", "دکتر در منزل"]),
              sp("pediatrician-home", "ویزیت پزشک اطفال در منزل", ["پزشک اطفال"], "Pediatrician Home"),
              sp("gynecologist-home", "ویزیت پزشک زنان در منزل", ["پزشک زنان"], "Gynecologist Home"),
              sp("cardiologist-home", "ویزیت متخصص قلب در منزل", ["متخصص قلب"], "Cardiologist Home"),
            ],
          },
          {
            slug: "nursing-medical-care",
            name: "پرستاری و مراقبت درمانی",
            keywords: ["تزریقات", "سرم تراپی", "پانسمان", "بخیه", "ساکشن", "اکسیژن", "دیالیز"],
            specialties: [
              sp("injection", "تزریقات و سرم‌تراپی", ["تزریقات", "سرم", "آمپول"]),
              sp("serum-therapy", "سرم تراپی در منزل", ["سرم تراپی"], "Serum Therapy"),
              sp("suction-therapy", "ساکشن تراپی", ["ساکشن"]),
              sp("ng-tube", "ان جی تیوب", ["ان جی"]),
              sp("enema", "انما", ["انما"]),
              sp("wound-care", "پانسمان و مراقبت زخم", ["پانسمان", "زخم بستر"]),
              sp("bedsore-dressing", "پانسمان زخم بستر", ["زخم بستر"], "Bedsore Dressing"),
              sp("home-stitching", "بخیه در منزل", ["بخیه در منزل"], "Home Stitching"),
              sp("suture-removal", "کشیدن بخیه", ["بخیه"]),
              sp("home-oxygen", "اکسیژن در منزل", ["اکسیژن"], "Home Oxygen"),
              sp("dialysis-home", "دیالیز در منزل", ["دیالیز"], "Dialysis Home"),
            ],
          },
          {
            slug: "home-diagnostics",
            name: "نمونه‌گیری و تشخیص در منزل",
            keywords: ["آزمایش در منزل", "نمونه گیری", "قند خون", "فشار خون", "نوار قلب", "آزمایش ژنتیک"],
            specialties: [
              sp("home-sampling", "نمونه‌گیری آزمایش در منزل", ["آزمایش در منزل", "نمونه گیری"]),
              sp("genetic-test-home", "آزمایش ژنتیک در منزل", ["آزمایش ژنتیک"], "Genetic Test Home"),
              sp("blood-sugar-test", "تست قند خون", ["قند خون"]),
              sp("blood-pressure-control", "کنترل فشار خون", ["فشار خون"]),
              sp("ecg", "نوار قلب در منزل", ["نوار قلب"]),
            ],
          },
        ],
        specialties: [],
      },
      {
        slug: "rehabilitation",
        name: "توانبخشی",
        keywords: ["توانبخشی", "درمان"],
        specialties: [
          sp("physiotherapy", "فیزیوتراپی در منزل", ["فیزیوتراپی", "فیزیوتراپ"]),
          sp("speech-therapy", "گفتاردرمانی", ["گفتار درمانی"]),
          sp("occupational-therapy", "کاردرمانی", ["کار درمانی"]),
          sp("massage-therapy", "ماساژ درمانی و توانبخشی", ["ماساژ درمانی", "ماساژ فیزیوتراپی"]),
          sp("diet-therapy", "رژیم درمانی", ["رژیم"]),
          sp("occupational-therapy-2", "کاردرمانی در منزل", ["کاردرمانی منزل"], "Home Occupational Therapy"),
          sp("speech-therapy-2", "گفتاردرمانی در منزل", ["گفتاردرمانی منزل"], "Home Speech Therapy"),
          sp("post-surgery-rehab", "توانبخشی پس از جراحی", ["توانبخشی جراحی"], "Post Surgery Rehab"),
          sp("elderly-physio", "فیزیوتراپی سالمند", ["فیزیوتراپی سالمند"], "Elderly Physiotherapy"),
        ],
      },
      {
        slug: "lab-services",
        name: "آزمایشگاه در منزل",
        keywords: ["آزمایش", "آزمایشگاه"],
        specialties: [
          sp("blood-test-home", "آزمایش خون در منزل", ["آزمایش خون"]),
          sp("covid-test-home", "تست کرونا در منزل", ["تست کرونا", "PCR"]),
          sp("ultrasound-home", "سونوگرافی در منزل", ["سونوگرافی"]),
          sp("xray-home", "رادیولوژی در منزل", ["رادیولوژی", "عکس برداری"]),
          sp("ecg-home", "نوار قلب و مغز در منزل", ["نوار مغز"], "ECG & EEG Home"),
          sp("physiotherapy-device", "فیزیوتراپی با دستگاه", ["فیزیوتراپی دستگاه"], "Device Physiotherapy"),
        ],
      },
      {
        slug: "elderly-specialized",
        name: "خدمات تخصصی سالمندان",
        keywords: ["سالمند", "سالمندان", "نگهداری سالمند"],
        specialties: [
          sp("elderly-companion", "همراه سالمند", ["همراه سالمند"], "Elderly Companion"),
          sp("elderly-physio-home", "فیزیوتراپی سالمند در منزل", ["فیزیوتراپی سالمند"], "Elderly Physio Home"),
          sp("elderly-daily-care", "مراقبت روزانه سالمند", ["مراقبت روزانه سالمند"], "Elderly Daily Care"),
          sp("alzheimer-specialized-care", "مراقبت تخصصی آلزایمر", ["مراقبت آلزایمر"], "Alzheimer Specialized Care"),
          sp("elderly-nutrition-consult", "مشاوره تغذیه سالمند", ["تغذیه سالمند"], "Elderly Nutrition"),
          sp("elderly-exercise", "ورزش سالمندان", ["ورزش سالمند"], "Elderly Exercise"),
        ],
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────
  {
    slug: "professional-services",
    name: "خدمات تخصصی و مشاوره",
    nameEn: "Professional Services",
    icon: "⚖️",
    keywords: ["مشاوره", "وکیل", "حسابدار", "خدمات حرفه‌ای"],
    subcategories: [
      {
        slug: "legal",
        name: "حقوقی و وکالت",
        keywords: ["وکیل", "حقوقی", "دادگستری"],
        specialties: [
          sp("family-lawyer", "وکیل خانواده", ["طلاق", "مهریه", "حضانت", "نفقه"]),
          sp("property-lawyer", "وکیل ملکی", ["ملکی", "خلع ید", "سرقفلی"]),
          sp("criminal-lawyer", "وکیل کیفری", ["کیفری", "چک برگشتی", "کلاهبرداری"]),
          sp("labor-lawyer", "وکیل اداره کار", ["اداره کار", "بیمه بیکاری"]),
          sp("contract-drafting", "تنظیم قرارداد", ["قرارداد", "مبایعه نامه", "اجاره نامه"]),
          sp("consult-phone", "مشاوره حقوقی تلفنی", ["مشاوره تلفنی"]),
          sp("consult-written", "مشاوره حقوقی کتبی", ["مشاوره کتبی"]),
          sp("consult-inperson", "مشاوره حقوقی حضوری", ["مشاوره حضوری"]),
          sp("registry-lawyer", "وکیل امور ثبتی", ["ثبتی"], "Registry Lawyer"),
          sp("cyber-lawyer", "وکیل جرائم اینترنتی", ["جرائم اینترنتی", "سایبری"], "Cyber Lawyer"),
          sp("startup-lawyer", "وکیل استارتاپی", ["وکیل استارتاپ"], "Startup Lawyer"),
          sp("administrative-lawyer", "وکیل دیوان عدالت", ["دیوان عدالت"], "Administrative Lawyer"),
          sp("inheritance-lawyer", "وکیل ارث و انحصار وراثت", ["ارث", "انحصار وراثت"], "Inheritance Lawyer"),
          sp("mehrieh-lawyer", "وکیل مهریه", ["مهریه"], "Mehrieh Lawyer"),
          sp("sarqofli-lawyer", "وکیل سرقفلی", ["سرقفلی"], "Sarqofli Lawyer"),
          sp("drug-crime-lawyer", "وکیل مواد مخدر", ["مواد مخدر"], "Drug Crime Lawyer"),
          sp("tax-lawyer", "وکیل مالیاتی", ["وکیل مالیاتی"], "Tax Lawyer"),
        ],
      },
      {
        slug: "financial",
        name: "مالی و حسابداری",
        keywords: ["حسابدار", "مالیات"],
        specialties: [
          sp("accounting", "خدمات حسابداری", ["حسابدار", "دفترداری"]),
          sp("tax-consulting", "مشاوره مالیاتی", ["مالیات", "اظهارنامه مالیاتی"]),
          sp("company-registration", "ثبت شرکت و برند", ["ثبت شرکت", "ثبت برند", "علامت تجاری"]),
          sp("audit", "حسابرسی", ["حسابرس", "حسابرسی مالی"]),
          sp("payroll", "حقوق و دستمزد", ["حقوق", "دستمزد"]),
          sp("budgeting", "بودجه بندی", ["بودجه"]),
          sp("value-added-tax", "مالیات بر ارزش افزوده", ["ارزش افزوده"], "VAT Services"),
          sp("financial-statement", "تهیه صورت مالی", ["صورت مالی"], "Financial Statement"),
          sp("insurance-services", "خدمات بیمه تامین اجتماعی", ["تامین اجتماعی"], "Social Security Insurance"),
          sp("tax-return-filing", "تنظیم اظهارنامه مالیاتی شرکت", ["اظهارنامه شرکت"], "Tax Return Filing"),
          sp("payroll-outsourcing", "برون سپاری حقوق و دستمزد", ["برون سپاری حقوق"], "Payroll Outsourcing"),
        ],
      },
      {
        slug: "business",
        name: "کسب‌وکار و بازاریابی",
        keywords: ["کسب و کار", "بیزینس"],
        specialties: [
          sp("business-plan", "تدوین طرح کسب‌وکار", ["بیزینس پلن", "طرح توجیهی"]),
          sp("marketing-consulting", "مشاوره بازاریابی و برندینگ", ["بازاریابی", "برندینگ"]),
          sp("startup-consulting", "مشاوره استارتاپ", ["استارتاپ"]),
          sp("hr-consulting", "مشاوره منابع انسانی", ["منابع انسانی"]),
          sp("legal-entity", "ثبت شرکت دانش بنیان", ["دانش بنیان"]),
          sp("project-management", "مدیریت پروژه", ["مدیریت پروژه", "PM"], "Project Management"),
          sp("business-coaching", "کوچینگ کسب و کار", ["کوچ"], "Business Coaching"),
          sp("digital-marketing-consult", "مشاوره دیجیتال مارکتینگ", ["مشاوره دیجیتال مارکتینگ"], "Digital Marketing Consulting"),
          sp("branding-consulting", "مشاوره برندینگ", ["برندینگ"], "Branding Consulting"),
          sp("market-research", "تحقیقات بازار", ["تحقیق بازار"], "Market Research"),
          sp("iso-consulting", "مشاوره ایزو", ["ایزو"], "ISO Consulting"),
          sp("export-consulting", "مشاوره صادرات و واردات", ["صادرات", "واردات"], "Export Consulting"),
        ],
      },
      {
        slug: "insurance-realestate",
        name: "بیمه و املاک",
        keywords: ["بیمه", "املاک"],
        specialties: [
          sp("insurance-agent", "مشاوره و صدور بیمه", ["بیمه شخص ثالث", "بیمه عمر", "بیمه تکمیلی"]),
          sp("real-estate-agent", "مشاوره املاک", ["املاک", "خرید و فروش ملک", "رهن و اجاره"]),
          sp("property-appraisal", "کارشناسی و ارزیابی ملک", ["ارزیابی ملک", "کارشناس رسمی"]),
          sp("car-insurance", "بیمه بدنه و ثالث خودرو", ["بیمه خودرو"], "Car Insurance"),
          sp("life-insurance", "بیمه عمر و زندگی", ["بیمه عمر"], "Life Insurance"),
        ],
      },
      {
        slug: "translation-admin",
        name: "ترجمه و امور اداری",
        keywords: ["ترجمه", "اداری"],
        specialties: [
          sp("official-translation", "ترجمه رسمی مدارک", ["دارالترجمه", "ترجمه رسمی"]),
          sp("text-translation", "ترجمه متون تخصصی", ["مترجم", "ترجمه مقاله"]),
          sp("immigration-consulting", "مشاوره مهاجرت", ["مهاجرت", "ویزا", "اقامت"]),
          sp("typing-service", "تایپ و صفحه‌آرایی", ["تایپیست", "تایپ", "صفحه آرایی"]),
          sp("data-entry", "ورود اطلاعات", ["تایپ", "ورود داده"], "Data Entry"),
          sp("secretary-service", "منشی و مسئول دفتر", ["منشی", "مسئول دفتر"], "Secretary Service"),
          sp("call-center", "پشتیبانی تلفنی و کال سنتر", ["کال سنتر", "پشتیبانی تلفنی"], "Call Center"),
          sp("subtitle-translation", "ترجمه فیلم و زیرنویس", ["زیرنویس"], "Subtitle Translation"),
          sp("resume-writing", "رزومه نویسی", ["رزومه"], "Resume Writing"),
          sp("content-typing", "تایپ فوری", ["تایپ فوری"], "Urgent Typing"),
        ],
      },
      {
        slug: "investment",
        name: "سرمایه گذاری",
        keywords: ["سرمایه", "سرمایه گذاری"],
        specialties: [
          sp("investment-consulting", "مشاوره سرمایه گذاری", ["سرمایه گذاری", "بورس"]),
          sp("startup-funding", "جذب سرمایه استارتاپ", ["جذب سرمایه", "استارتاپ"]),
          sp("crypto-consulting", "مشاوره ارز دیجیتال", ["ارز دیجیتال", "بیت کوین"]),
          sp("stock-consulting", "مشاوره بورس", ["مشاوره بورس"], "Stock Consulting"),
          sp("forex-consulting", "مشاوره فارکس", ["فارکس"], "Forex Consulting"),
          sp("business-valuation", "ارزش گذاری کسب و کار", ["ارزش گذاری"], "Business Valuation"),
        ],
      },
      {
        slug: "admin-support",
        name: "خدمات اداری و پشتیبانی",
        keywords: ["اداری", "پشتیبانی", "دفتری"],
        specialties: [
          sp("office-management", "مدیریت دفتر", ["مدیریت دفتر"], "Office Management"),
          sp("executive-assistant", "منشی اجرایی", ["منشی اجرایی"], "Executive Assistant"),
          sp("data-entry-pro", "ورود اطلاعات حرفه‌ای", ["ورود اطلاعات"], "Professional Data Entry"),
          sp("document-archiving", "بایگانی اسناد", ["بایگانی"], "Document Archiving"),
          sp("meeting-coordination", "هماهنگی جلسات", ["هماهنگی جلسه"], "Meeting Coordination"),
        ],
      },
      {
        slug: "family-services",
        name: "خدمات خانواده و کودک",
        keywords: ["خانواده", "کودک", "مشاوره خانواده"],
        specialties: [
          sp("family-counseling", "مشاوره خانواده", ["مشاوره خانواده"], "Family Counseling"),
          sp("child-counseling", "مشاوره کودک و نوجوان", ["مشاوره کودک"], "Child Counseling"),
          sp("marriage-counseling", "مشاوره ازدواج", ["مشاوره ازدواج"], "Marriage Counseling"),
          sp("divorce-counseling", "مشاوره طلاق", ["مشاوره طلاق"], "Divorce Counseling"),
          sp("childcare-fulltime", "نگهداری کودک تمام وقت", ["کودک تمام وقت"], "Full-time Childcare"),
          sp("nanny-service", "خدمات نانی و مادریار", ["نانی", "مادریار"], "Nanny Service"),
          sp("baby-sitting-night", "پرستار شب کودک", ["پرستار شب کودک"], "Night Baby Sitting"),
          sp("child-language-teaching", "آموزش زبان کودک", ["زبان کودک"], "Child Language Teaching"),
          sp("child-robotic-teaching", "آموزش رباتیک کودک", ["رباتیک کودک"], "Child Robotics Teaching"),
        ],
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────
  {
    slug: "events",
    name: "مجالس و تشریفات",
    nameEn: "Events & Catering",
    icon: "🎉",
    keywords: ["مجلس", "مراسم", "جشن", "عروسی", "تشریفات"],
    subcategories: [
      {
        slug: "event-planning",
        name: "برگزاری مراسم",
        keywords: ["تشریفات", "برگزاری"],
        specialties: [
          sp("wedding-planner", "تشریفات عروسی", ["تشریفات", "مجری عروسی"]),
          sp("birthday-decor", "تزیین تولد", ["تولد", "بادکنک آرایی", "تم تولد"]),
          sp("flower-decor", "گل‌آرایی مراسم", ["گل آرایی", "گل فروشی", "ماشین عروس"]),
          sp("event-rental", "اجاره تجهیزات مراسم", ["اجاره ظروف", "میز و صندلی", "چادر"]),
          sp("balloon-decoration", "بادکنک آرایی", ["بادکنک"], "Balloon Decoration"),
          sp("table-rental-decor", "اجاره میز و صندلی", ["اجاره میز", "صندلی"], "Table Rental"),
          sp("led-wall-rental", "اجاره ال ای دی وال", ["ال ای دی وال"], "LED Wall Rental"),
        ],
      },
      {
        slug: "catering",
        name: "پذیرایی و غذا",
        keywords: ["کترینگ", "غذا", "پذیرایی"],
        specialties: [
          sp("catering-service", "کترینگ مراسم", ["کترینگ", "غذای مجلسی"]),
          // آشپز در منزل → food/private-chef (chef-home) و کیک و شیرینی سفارشی → food/bakery (cake-bakery)
          sp("barista-service", "باریستا و کافی‌بار", ["باریستا", "کافی بار", "قهوه"]),
          sp("coffee-catering", "کافی شاپ سیار", ["کافی شاپ سیار"]),
          sp("ice-cream-catering", "بستنی و آبمیوه", ["بستنی"]),
          sp("corporate-catering", "کترینگ سازمانی", ["کترینگ شرکتی"], "Corporate Catering"),
          sp("traditional-foods", "غذای سنتی و ایرانی", ["غذای سنتی"], "Traditional Foods"),
          sp("diet-catering", "غذای رژیمی و سالم", ["غذای رژیمی"], "Diet Catering"),
          sp("table-setup", "سفره آرایی", ["سفره آرایی"], "Table Setup"),
        ],
      },
      {
        // slug avoids colliding with the top-level category slug "entertainment"
        slug: "event-music-entertainment",
        name: "موسیقی و سرگرمی",
        keywords: ["موسیقی", "دی جی"],
        specialties: [
          sp("live-music", "گروه موسیقی زنده", ["موسیقی زنده", "نوازنده", "بند"]),
          sp("dj-service", "دی‌جی مراسم", ["دی جی", "DJ"]),
          sp("sound-lighting", "صدابرداری و نورپردازی", ["نورپردازی", "سیستم صوتی", "باند"]),
          sp("host-mc", "مجری مراسم", ["مجری"], "MC Host"),
          sp("daf-group", "گروه دف نوازی", ["دف نوازی"], "Daf Group"),
          sp("kids-entertainer", "انیماتور کودک", ["انیماتور", "سرگرمی کودک"], "Kids Entertainer"),
        ],
      },
      {
        slug: "venue",
        name: "تالار و مکان مراسم",
        keywords: ["تالار", "باغ تالار"],
        specialties: [
          sp("hall-rental", "اجاره تالار و باغ", ["تالار", "باغ تالار"]),
          sp("venue-decoration", "دیزاین و تزیین مکان", ["دیزاین", "تزیین"]),
          sp("rooftop-rental", "اجاره روف گاردن برای مراسم", ["روف گاردن"], "Rooftop Rental"),
          sp("villa-rental-event", "اجاره ویلا برای مراسم", ["اجاره ویلا مراسم"], "Villa Rental for Event"),
        ],
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────
  {
    slug: "photography",
    name: "عکاسی و فیلمبرداری",
    nameEn: "Photography & Video",
    icon: "📸",
    keywords: ["عکاس", "فیلمبردار", "آتلیه", "تصویربرداری"],
    subcategories: [
      {
        slug: "event-photography",
        name: "عکاسی مراسم",
        keywords: ["عکاسی مراسم"],
        specialties: [
          sp("wedding-photography", "عکاسی عروسی", ["عکاس عروسی", "آتلیه عروس"]),
          sp("event-videography", "فیلمبرداری مراسم", ["فیلمبردار", "فیلمبرداری عروسی"]),
          sp("birthday-photography", "عکاسی تولد و جشن", ["عکاسی تولد"]),
          sp("drone-photography", "عکاسی هوایی با پهپاد", ["پهپاد", "هلی شات"]),
          sp("wedding-formality", "فرمالتیه عروسی", ["فرمالیته"], "Wedding Formality"),
          sp("aerial-drone-video", "فیلمبرداری هوایی", ["هلی شات فیلم"], "Aerial Drone Video"),
        ],
      },
      {
        slug: "studio-photography",
        name: "عکاسی استودیویی",
        keywords: ["آتلیه", "استودیو"],
        specialties: [
          sp("portrait-photography", "عکاسی پرتره", ["پرتره", "عکس پروفایل"]),
          sp("child-photography", "عکاسی کودک و نوزاد", ["عکاسی کودک", "نوزاد", "بارداری"]),
          sp("studio-rental", "اجاره آتلیه", ["اجاره استودیو"]),
          sp("model-photography", "عکاسی مدلینگ", ["مدلینگ"], "Model Photography"),
          sp("passport-photo", "عکس پرسنلی و گذرنامه", ["عکس پرسنلی"], "Passport Photo"),
        ],
      },
      {
        slug: "commercial-photography",
        name: "عکاسی تجاری",
        keywords: ["تبلیغاتی", "صنعتی"],
        specialties: [
          sp("product-photography", "عکاسی محصول", ["عکاسی محصول", "عکس کاتالوگ"]),
          sp("industrial-photography", "عکاسی صنعتی", ["عکاسی صنعتی", "کارخانه"]),
          // عکاسی هوایی با پهپاد → photography/event-photography (drone-photography)
          sp("video-editing", "تدوین فیلم و کلیپ", ["تدوین", "میکس", "کلیپ"]),
          sp("food-photography", "عکاسی غذا و رستوران", ["عکاسی غذا"], "Food Photography"),
          sp("360-photography", "عکاسی 360 درجه", ["360"], "360 Photography"),
          sp("advertising-teaser", "ساخت تیزر تبلیغاتی", ["تیزر"], "Advertising Teaser"),
        ],
      },
      {
        slug: "editing-retouch",
        name: "تدوین و رتوش",
        keywords: ["تدوین", "رتوش"],
        specialties: [
          sp("photo-retouching", "رتوش عکس", ["رتوش"], "Photo Retouching"),
          sp("video-color-correction", "اصلاح رنگ ویدیو", ["اصلاح رنگ"], "Color Correction"),
          sp("wedding-clip-editing", "تدوین کلیپ عروسی", ["کلیپ عروسی"], "Wedding Clip Editing"),
        ],
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────
  {
    slug: "carpentry",
    name: "نجاری و دکوراسیون",
    nameEn: "Carpentry & Interior",
    icon: "🪚",
    keywords: ["نجار", "چوب", "دکوراسیون", "کابینت"],
    subcategories: [
      {
        slug: "woodwork",
        name: "نجاری",
        keywords: ["نجار", "درودگر"],
        specialties: [
          sp("cabinet-making", "ساخت کابینت آشپزخانه", ["کابینت", "کابینت ساز", "ام دی اف"]),
          sp("wardrobe", "ساخت کمد دیواری", ["کمد دیواری", "کمد لباس"]),
          sp("furniture-repair", "تعمیر مبلمان چوبی", ["تعمیر مبل", "مبل چوبی"]),
          sp("custom-furniture", "ساخت مبلمان سفارشی", ["میز", "صندلی", "سفارشی"]),
          sp("wooden-door", "ساخت درب چوبی", ["درب چوبی", "در ضد سرقت"]),
          sp("mdf-cutting", "برش ام دی اف", ["ام دی اف"]),
          sp("wood-polishing", "پولیش چوب", ["پولیش چوب"]),
          sp("pergola-wood", "ساخت آلاچیق چوبی", ["آلاچیق چوبی"], "Wooden Pergola"),
          sp("thermowood-execution", "اجرای ترمووود", ["ترمووود"], "Thermowood Execution"),
          sp("wood-plastic", "اجرای چوب پلاست", ["چوب پلاست"], "Wood Plastic"),
          sp("kitchen-island-making", "ساخت جزیره آشپزخانه", ["جزیره آشپزخانه"], "Kitchen Island Making"),
        ],
      },
      {
        slug: "interior-decor",
        name: "دکوراسیون داخلی",
        keywords: ["دکوراسیون", "طراحی داخلی"],
        specialties: [
          sp("interior-design", "طراحی دکوراسیون داخلی", ["طراح داخلی", "دکوراسیون داخلی"]),
          sp("wallpaper", "نصب کاغذ دیواری", ["کاغذ دیواری", "پوستر دیواری"]),
          sp("curtain-install", "پرده‌دوزی و نصب پرده", ["پرده", "پرده دوزی", "پرده سرا"]),
          sp("lighting-design", "طراحی نورپردازی داخلی", ["نورپردازی", "نور مخفی"]),
          sp("parquet-install", "نصب پارکت و لمینت", ["پارکت"], "Parquet Installation"),
          sp("pvc-flooring-install", "نصب کفپوش PVC", ["کفپوش PVC"], "PVC Flooring"),
          sp("wall-cladding-install", "نصب دیوارکوب", ["دیوارکوب"], "Wall Cladding"),
          sp("curtain-rail-install", "نصب ریل پرده", ["ریل پرده"], "Curtain Rail"),
        ],
      },
      {
        slug: "metalwork",
        name: "فلزکاری و جوشکاری",
        keywords: ["جوشکار", "آهنگر", "فلز"],
        specialties: [
          sp("blacksmithing", "آهنگری", ["آهنگر", "آهنگری", "آهنگری درب و پنجره"], "Blacksmithing"),
          sp("welding", "جوشکاری", ["جوشکار", "جوش", "آهنگری"]),
          sp("metal-door", "ساخت درب و پنجره فلزی", ["درب فلزی", "پنجره آهنی"]),
          sp("railing", "ساخت نرده و حفاظ", ["نرده", "حفاظ", "فنس"]),
          sp("upvc-window", "نصب درب و پنجره دوجداره", ["دوجداره", "یو پی وی سی", "UPVC"]),
          sp("upvc-window-install", "نصب پنجره UPVC", ["پنجره UPVC"], "UPVC Window"),
          sp("aluminum-door-window", "درب و پنجره آلومینیومی", ["آلومینیوم"], "Aluminum Door Window"),
          sp("stainless-railing", "نرده استیل", ["استیل"], "Stainless Railing"),
          sp("glass-cutting", "شیشه بری", ["شیشه بری"], "Glass Cutting"),
          sp("automatic-gate-install", "نصب درب اتوماتیک پارکینگ", ["درب پارکینگ اتوماتیک"], "Automatic Gate Install"),
        ],
      },
      {
        slug: "glass-aluminum",
        name: "شیشه و آلومینیوم",
        keywords: ["شیشه", "آلومینیوم"],
        specialties: [
          sp("glass-partition", "پارتیشن شیشه ای", ["پارتیشن شیشه ای"], "Glass Partition"),
          sp("aluminum-composite", "ورق کامپوزیت", ["کامپوزیت"], "Aluminum Composite"),
          sp("mirror-install", "نصب آینه دکوراتیو", ["آینه دکوراتیو"], "Mirror Installation"),
        ],
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────
  {
    slug: "gardening",
    name: "باغبانی و فضای سبز",
    nameEn: "Gardening & Landscaping",
    icon: "🌳",
    keywords: ["باغبان", "فضای سبز", "باغ", "گیاه"],
    subcategories: [
      {
        slug: "landscaping",
        name: "طراحی و اجرای فضای سبز",
        keywords: ["محوطه سازی"],
        specialties: [
          sp("garden-design", "طراحی فضای سبز", ["طراحی باغ", "لنداسکیپ"]),
          sp("roof-garden", "روف گاردن و تراس سبز", ["روف گاردن", "بام سبز", "دیوار سبز"]),
          sp("lawn-service", "چمن‌کاری و نگهداری چمن", ["چمن", "چمن زنی", "چمن مصنوعی"]),
          sp("irrigation", "آبیاری قطره‌ای و اتوماتیک", ["آبیاری قطره ای", "سیستم آبیاری"]),
          sp("pond-construction", "ساخت آبنما و برکه", ["آبنما", "برکه"]),
          sp("green-wall", "دیوار سبز", ["دیوار سبز"]),
          sp("water-feature-design", "طراحی آبنما", ["طراحی آبنما"], "Water Feature Design"),
          sp("lawn-mowing", "چمن زنی", ["چمن زنی"], "Lawn Mowing"),
          sp("garden-lighting", "نورپردازی باغ", ["نورپردازی فضای سبز"], "Garden Lighting"),
          sp("outdoor-kitchen-build", "ساخت آشپزخانه فضای باز", ["آشپزخانه فضای باز"], "Outdoor Kitchen Build"),
        ],
      },
      {
        slug: "plant-care",
        name: "نگهداری گیاهان",
        keywords: ["نگهداری گیاه"],
        specialties: [
          sp("tree-pruning", "هرس درختان", ["هرس", "قطع درخت"]),
          sp("plant-planting", "کاشت گل و درخت", ["کاشت گل", "نهال", "درختکاری"]),
          sp("garden-maintenance", "نگهداری باغ و ویلا", ["باغبان ویلا", "نگهداری باغ"]),
          sp("plant-spraying", "سمپاشی گیاهان", ["سمپاشی درخت", "آفت گیاه"]),
          sp("fertilization", "کوددهی گیاهان", ["کود", "کوددهی"], "Fertilization"),
          sp("pest-control-plants", "سمپاشی و آفت کشی گیاهان", ["آفت کشی"], "Plant Pest Control"),
          sp("indoor-plant-care", "نگهداری گل آپارتمانی", ["گل آپارتمانی"], "Indoor Plant Care"),
          sp("tree-transplant", "جابجایی درخت", ["جابجایی درخت"], "Tree Transplant"),
        ],
      },
      {
        slug: "garden-supply",
        name: "تامین گل و گیاه",
        keywords: ["گل فروشی", "گیاه"],
        specialties: [
          sp("flower-sale", "فروش گل و گیاه", ["گل فروشی"], "Flower Sale"),
          sp("seedling-sale", "فروش نهال", ["نهال فروشی"], "Seedling Sale"),
          sp("soil-fertilizer-sale", "فروش خاک و کود", ["خاک", "کود"], "Soil and Fertilizer Sale"),
        ],
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────
  {
    slug: "security",
    name: "امنیت و حفاظت",
    nameEn: "Security & Safety",
    icon: "🛡️",
    keywords: ["امنیت", "حفاظت", "دوربین", "نگهبان"],
    subcategories: [
      {
        slug: "surveillance",
        name: "نظارت تصویری",
        keywords: ["دوربین مداربسته"],
        specialties: [
          sp("cctv-install", "نصب دوربین مداربسته", ["دوربین مداربسته", "دوربین امنیتی", "CCTV"]),
          sp("alarm-system", "نصب دزدگیر اماکن", ["دزدگیر", "سیستم اعلام سرقت"]),
          sp("access-control", "کنترل تردد و اکسس کنترل", ["اکسس کنترل", "کارتخوان تردد"]),
          sp("smart-lock", "نصب قفل هوشمند", ["قفل هوشمند"]),
          sp("gate-automation", "نصب جک پارکینگ", ["جک پارکینگ"]),
          sp("smart-cctv", "دوربین مداربسته هوشمند", ["دوربین هوشمند"], "Smart CCTV"),
          sp("gate-barrier", "نصب راهبند", ["راهبند"], "Gate Barrier"),
          sp("turnstile-gate", "نصب گیت کنترل تردد", ["گیت تردد"], "Turnstile Gate"),
          sp("video-intercom", "آیفون تصویری و صوتی", ["آیفون تصویری هوشمند"], "Video Intercom"),
          sp("face-recognition-system", "نصب سیستم تشخیص چهره", ["تشخیص چهره"], "Face Recognition System"),
        ],
      },
      {
        slug: "locksmith",
        name: "قفل و کلید",
        keywords: ["قفل ساز", "کلیدساز"],
        specialties: [
          sp("locksmith-service", "کلیدسازی و قفل‌سازی سیار", ["کلیدساز", "قفل ساز", "بازکردن قفل"]),
          sp("safe-service", "نصب و بازگشایی گاوصندوق", ["گاوصندوق", "صندوق امانات"]),
          sp("car-locksmith", "کلیدسازی خودرو", ["کلید خودرو"], "Car Locksmith"),
          sp("remote-door-opener", "نصب درب اتوماتیک", ["درب اتوماتیک"], "Automatic Door Opener"),
        ],
      },
      {
        slug: "guard",
        name: "نگهبانی",
        keywords: ["نگهبان", "حراست"],
        specialties: [
          sp("security-guard", "خدمات نگهبانی و حراست", ["نگهبان", "حراست", "بادیگارد"]),
          sp("bodyguard-service", "بادیگارد شخصی", ["بادیگارد"], "Bodyguard"),
          sp("vip-protection", "حفاظت VIP", ["حفاظت وی آی پی"], "VIP Protection"),
          sp("night-guard", "نگهبانی شبانه", ["نگهبان شب"], "Night Guard"),
        ],
      },
      {
        slug: "fire-safety",
        name: "ایمنی و آتش نشانی",
        keywords: ["آتش نشانی", "ایمنی"],
        specialties: [
          sp("fire-alarm", "نصب سیستم اعلام حریق", ["اعلام حریق", "آتش نشانی"]),
          sp("fire-extinguisher-service", "شارژ کپسول آتش نشانی", ["کپسول آتش نشانی"]),
          sp("emergency-exit", "نصب درب خروج اضطراری", ["خروج اضطراری"]),
          sp("fire-door-install", "نصب درب ضد حریق", ["درب ضد حریق"], "Fire Door Install"),
          sp("emergency-lighting", "چراغ اضطراری اعلام حریق", ["چراغ اضطراری"], "Emergency Lighting"),
        ],
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────
  {
    slug: "design-art",
    name: "طراحی و هنرهای تجسمی",
    nameEn: "Design & Visual Arts",
    icon: "🎨",
    keywords: ["گرافیک", "طراحی", "هنر", "تبلیغات"],
    subcategories: [
      {
        slug: "graphic-design",
        name: "طراحی گرافیک",
        keywords: ["گرافیست"],
        specialties: [
          sp("logo-design", "طراحی لوگو و هویت بصری", ["لوگو", "برندبوک", "هویت بصری"]),
          sp("print-design", "طراحی بنر و کاتالوگ", ["بنر", "کاتالوگ", "بروشور", "کارت ویزیت"]),
          sp("packaging-design", "طراحی بسته‌بندی", ["بسته بندی", "پکیجینگ"]),
          sp("motion-graphic", "موشن گرافیک و تیزر", ["موشن گرافیک", "تیزر تبلیغاتی"]),
          sp("social-media-design", "طراحی پست شبکه اجتماعی", ["پست", "اینستاگرام"]),
          sp("infographic-design", "طراحی اینفوگرافیک", ["اینفوگرافیک"]),
          sp("business-card-design", "طراحی کارت ویزیت", ["کارت ویزیت"], "Business Card Design"),
          sp("brochure-design", "طراحی بروشور و کاتالوگ", ["بروشور"], "Brochure Design"),
          sp("poster-design", "طراحی پوستر", ["پوستر"], "Poster Design"),
          sp("character-design", "طراحی کاراکتر", ["کاراکتر"], "Character Design"),
          sp("ui-kit-design", "طراحی UI Kit", ["UI Kit"], "UI Kit Design"),
        ],
      },
      {
        slug: "fine-arts",
        name: "هنرهای دستی",
        keywords: ["هنر دستی"],
        specialties: [
          sp("painting-art", "نقاشی و تابلوسازی", ["نقاش", "تابلو", "نقاشی دیواری"]),
          sp("calligraphy", "خوشنویسی", ["خطاطی", "خوشنویس"]),
          sp("handicraft", "صنایع دستی", ["صنایع دستی", "دست سازه"]),
          sp("mural-painting", "نقاشی دیواری", ["نقاشی دیواری"], "Mural Painting"),
          sp("miniature-painting", "مینیاتور و نگارگری", ["مینیاتور"], "Miniature Painting"),
          sp("sculpture", "مجسمه سازی", ["مجسمه"], "Sculpture"),
        ],
      },
      {
        slug: "3d-arch",
        name: "طراحی سه‌بعدی و معماری",
        keywords: ["سه بعدی", "معماری"],
        specialties: [
          sp("3d-modeling", "مدل‌سازی و رندر سه‌بعدی", ["رندر", "تری دی مکس", "3D"]),
          sp("architectural-design", "طراحی معماری و نقشه‌کشی", ["نقشه کشی", "معمار", "اتوکد"]),
          sp("interior-3d-render", "رندر داخلی", ["رندر داخلی"], "Interior 3D Render"),
          sp("exterior-3d-render", "رندر نما", ["رندر نما"], "Exterior 3D Render"),
          sp("animation-3d", "انیمیشن سه بعدی", ["انیمیشن 3D"], "3D Animation"),
          sp("blueprint-drawing", "ترسیم نقشه معماری", ["نقشه معماری"], "Blueprint Drawing"),
        ],
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────
  {
    slug: "fitness",
    name: "ورزش و تناسب اندام",
    nameEn: "Sports & Fitness",
    icon: "💪",
    keywords: ["ورزش", "مربی", "باشگاه", "تناسب اندام"],
    subcategories: [
      {
        slug: "personal-training",
        name: "مربی شخصی",
        keywords: ["مربی خصوصی"],
        specialties: [
          sp("bodybuilding-coach", "مربی بدنسازی", ["بدنسازی", "فیتنس", "پرورش اندام"]),
          sp("yoga-instructor", "مربی یوگا و پیلاتس", ["یوگا", "پیلاتس"]),
          sp("swim-instructor", "مربی شنا", ["شنا", "آموزش شنا"]),
          sp("martial-arts", "مربی هنرهای رزمی", ["رزمی", "بوکس", "تکواندو", "کاراته", "دفاع شخصی"]),
          sp("crossfit-coach", "مربی کراس فیت", ["کراس فیت"]),
          sp("pilates-coach", "مربی پیلاتس", ["پیلاتس"]),
          sp("women-fitness-coach", "مربی بدنسازی بانوان", ["بدنسازی بانوان"], "Women Fitness Coach"),
          sp("functional-coach", "مربی فانکشنال", ["فانکشنال"], "Functional Coach"),
          sp("boxing-coach", "مربی بوکس", ["بوکس"], "Boxing Coach"),
          sp("football-coach", "مربی فوتبال", ["فوتبال"], "Football Coach"),
          sp("basketball-coach", "مربی بسکتبال", ["بسکتبال"], "Basketball Coach"),
          sp("volleyball-coach", "مربی والیبال", ["والیبال"], "Volleyball Coach"),
          sp("pregnancy-yoga", "یوگا بارداری", ["یوگا بارداری"], "Pregnancy Yoga"),
          sp("trx-coach", "مربی TRX", ["TRX"], "TRX Coach"),
          sp("self-defense-coach", "مربی دفاع شخصی", ["دفاع شخصی"], "Self Defense Coach"),
        ],
      },
      {
        slug: "nutrition",
        name: "تغذیه ورزشی",
        keywords: ["رژیم", "تغذیه"],
        specialties: [
          sp("diet-planning", "برنامه رژیم غذایی", ["رژیم لاغری", "برنامه غذایی", "کارشناس تغذیه"]),
          sp("sports-nutrition-consult", "مشاوره تغذیه ورزشی", ["تغذیه ورزشی"], "Sports Nutrition"),
          sp("weight-gain-program", "برنامه افزایش وزن", ["افزایش وزن"], "Weight Gain Program"),
          sp("body-analysis", "آنالیز بدن", ["آنالیز بدن", "بادی کامپوزیشن"], "Body Analysis"),
        ],
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────
  {
    slug: "pet-care",
    name: "حیوانات خانگی",
    nameEn: "Pet Care",
    icon: "🐾",
    keywords: ["حیوان خانگی", "سگ", "گربه", "پت"],
    subcategories: [
      {
        slug: "veterinary",
        name: "دامپزشکی",
        keywords: ["دامپزشک"],
        specialties: [
          sp("home-vet", "ویزیت دامپزشک در منزل", ["دامپزشک", "دامپزشکی"]),
          sp("pet-vaccination", "واکسیناسیون حیوانات", ["واکسن سگ", "واکسن گربه"]),
          sp("pet-surgery", "جراحی حیوانات", ["جراحی حیوانات"]),
          sp("pet-grooming-pro", "آرایش حیوانات حرفه‌ای", ["آرایش حیوانات"]),
          sp("pet-vaccination-home", "واکسیناسیون در منزل حیوانات", ["واکسن در منزل"], "Home Pet Vaccination"),
          sp("pet-deworming", "انگل زدایی حیوانات", ["انگل زدایی"], "Pet Deworming"),
          sp("online-vet", "دامپزشک آنلاین", ["دامپزشک آنلاین"], "Online Vet"),
        ],
      },
      {
        slug: "pet-services",
        name: "خدمات نگهداری",
        keywords: ["نگهداری حیوان"],
        specialties: [
          sp("pet-grooming", "آرایش و شستشوی حیوانات", ["گرومینگ", "آرایش سگ", "حمام گربه"]),
          sp("pet-boarding", "پانسیون حیوانات خانگی", ["پانسیون سگ", "پت هتل"]),
          sp("pet-training", "تربیت و آموزش سگ", ["تربیت سگ", "مربی سگ"]),
          sp("pet-sitting", "پت سیتینگ در منزل", ["پت سیتینگ", "نگهداری در منزل"], "Pet Sitting"),
          sp("pet-transport", "حمل و نقل حیوانات", ["حمل حیوانات"], "Pet Transport"),
          sp("anti-flea-wash", "شستشو ضد کک و کنه", ["ضد کک"], "Anti-flea Wash"),
          sp("dog-walking", "پیاده روی سگ", ["پیاده روی سگ"], "Dog Walking"),
        ],
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────
  {
    slug: "tailoring",
    name: "خیاطی و پوشاک",
    nameEn: "Tailoring & Apparel",
    icon: "🧵",
    keywords: ["خیاط", "دوخت", "لباس"],
    subcategories: [
      {
        slug: "clothing",
        name: "دوخت و تعمیر لباس",
        keywords: ["خیاطی"],
        specialties: [
          sp("custom-tailoring", "دوخت لباس سفارشی", ["خیاط", "دوخت لباس", "مزون"]),
          sp("clothing-alteration", "تعمیر و تنگ‌کردن لباس", ["تعمیر لباس", "کوتاه کردن شلوار"]),
          sp("bridal-dress", "دوخت لباس عروس", ["لباس عروس", "لباس شب"]),
          sp("suit-tailoring", "کت و شلوار", ["کت شلوار"]),
          sp("women-tailoring", "خیاطی زنانه مزون", ["مزون زنانه"], "Women Tailoring"),
          sp("men-tailoring", "خیاطی مردانه", ["خیاط مردانه"], "Men Tailoring"),
          sp("leather-repair-tailor", "تعمیر چرم و کیف", ["تعمیر چرم"], "Leather Repair"),
          sp("zipper-repair", "تعمیر زیپ و دکمه", ["تعمیر زیپ"], "Zipper Repair"),
          sp("curtain-tailoring-service", "دوخت پرده", ["دوخت پرده"], "Curtain Tailoring"),
        ],
      },
      {
        slug: "home-textile",
        name: "منسوجات خانگی",
        keywords: ["رومبلی", "پرده دوزی"],
        specialties: [
          sp("upholstery", "رویه‌کوبی و رومبلی مبل", ["رومبلی", "رویه کوبی", "تعویض پارچه مبل"]),
          sp("embroidery", "گلدوزی و منجوق‌دوزی", ["گلدوزی", "منجوق دوزی"]),
          sp("sofa-cover-tailoring", "دوخت کاور مبل", ["کاور مبل"], "Sofa Cover Tailoring"),
          sp("bedding-tailoring", "دوخت کالای خواب", ["کالای خواب"], "Bedding Tailoring"),
          sp("computerized-embroidery", "گلدوزی کامپیوتری", ["گلدوزی کامپیوتری"], "Computerized Embroidery"),
          sp("chador-tailoring", "دوخت چادر", ["چادر"], "Chador Tailoring"),
        ],
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────
  {
    slug: "industrial",
    name: "صنعتی و کشاورزی",
    nameEn: "Industrial & Agriculture",
    icon: "⚙️",
    keywords: ["صنعتی", "کارگاه", "کشاورزی"],
    subcategories: [
      {
        slug: "industrial-services",
        name: "خدمات صنعتی",
        keywords: ["صنعت"],
        specialties: [
          sp("machining", "تراشکاری و قطعه‌سازی", ["تراشکار", "تراشکاری", "CNC"]),
          sp("industrial-repair", "تعمیر ماشین‌آلات صنعتی", ["تعمیرات صنعتی", "ماشین آلات"]),
          sp("steel-structure", "ساخت سازه فلزی", ["سازه فلزی", "اسکلت فلزی"]),
          sp("industrial-painting", "رنگ کوره‌ای و گالوانیزه", ["رنگ کوره ای", "گالوانیزه"]),
          sp("welding-industrial", "جوشکاری صنعتی", ["جوشکاری صنعتی"]),
          sp("cnc-operator", "اپراتور CNC", ["CNC"]),
          sp("laser-cut-metal", "برش لیزر فلزات", ["برش لیزر"], "Laser Cut Metal"),
          sp("waterjet-cut", "برش واترجت", ["واترجت"], "Waterjet Cutting"),
          sp("sheet-bending", "خمکاری ورق", ["خمکاری"], "Sheet Bending"),
          sp("argon-welding", "جوشکاری آرگون", ["آرگون"], "Argon Welding"),
          sp("powder-coating", "رنگ پودری الکتروستاتیک", ["رنگ پودری"], "Powder Coating"),
          sp("mold-making", "قالب سازی", ["قالب سازی"], "Mold Making"),
          sp("tank-manufacturing", "ساخت مخزن", ["مخزن"], "Tank Manufacturing"),
          sp("industrial-generator-repair", "تعمیر دیزل ژنراتور", ["دیزل ژنراتور"], "Diesel Generator Repair"),
          sp("elevator-industrial", "تعمیر آسانسور صنعتی", ["آسانسور صنعتی"], "Industrial Elevator"),
          sp("plc-programming", "برنامه نویسی PLC", ["PLC"], "PLC Programming"),
          sp("industrial-robot-repair", "تعمیر ربات صنعتی", ["ربات صنعتی"], "Industrial Robot Repair"),
        ],
      },
      {
        slug: "agriculture",
        name: "کشاورزی و دامداری",
        keywords: ["کشاورز", "دامدار"],
        specialties: [
          sp("agri-consulting", "مشاوره کشاورزی", ["مشاور کشاورزی", "زراعت"]),
          sp("greenhouse", "احداث و نگهداری گلخانه", ["گلخانه"]),
          sp("livestock", "خدمات دامپروری", ["دامداری", "دامپروری"]),
          sp("farm-spraying", "سمپاشی مزارع و باغات", ["سمپاشی باغ", "سمپاشی مزرعه"]),
          sp("hydroponics-setup", "راه اندازی گلخانه هیدروپونیک", ["هیدروپونیک"], "Hydroponics Setup"),
          sp("drip-irrigation-install", "نصب آبیاری قطره ای", ["آبیاری قطره ای"], "Drip Irrigation"),
          sp("tractor-service", "تعمیر تراکتور و ماشین کشاورزی", ["تراکتور"], "Tractor Service"),
          sp("animal-husbandry", "دامپروری و پرورش", ["پرورش دام"], "Animal Husbandry"),
        ],
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────
  {
    slug: "real-estate",
    name: "املاک",
    nameEn: "Real Estate",
    icon: "🏠",
    keywords: ["املاک", "مستغلات", "خانه", "آپارتمان", "ملک"],
    subcategories: [
      {
        slug: "buy-sell",
        name: "خرید و فروش",
        keywords: ["خرید", "فروش", "ملک"],
        specialties: [
          sp("house-sell", "فروش خانه و آپارتمان", ["فروش خانه", "فروش آپارتمان"]),
          sp("land-sell", "فروش زمین", ["فروش زمین"]),
          sp("villa-sell", "فروش ویلا", ["فروش ویلا"]),
          sp("shop-sell", "فروش مغازه و تجاری", ["فروش مغازه", "تجاری"]),
          sp("apartment-pre-sale", "پیش فروش آپارتمان در املاک", ["پیش فروش آپارتمان"]),
          sp("official-appraisal", "کارشناسی رسمی دادگستری مسکن", ["کارشناس دادگستری"], "Official Real Estate Appraisal"),
          sp("land-division", "تفکیک زمین و آپارتمان", ["تفکیک"], "Land Division"),
          sp("condo-selling", "فروش آپارتمان نوساز", ["آپارتمان نوساز"], "Condo Selling"),
        ],
      },
      {
        slug: "rent",
        name: "رهن و اجاره",
        keywords: ["رهن", "اجاره"],
        specialties: [
          sp("house-rent", "رهن و اجاره خانه", ["اجاره خانه", "رهن خانه"]),
          sp("short-rent", "اجاره کوتاه مدت و مبله", ["اجاره مبله", "کوتاه مدت"]),
          sp("office-rent", "اجاره دفتر و تجاری", ["اجاره دفتر", "اداری"]),
          sp("warehouse-rent", "اجاره انبار و سوله", ["اجاره انبار", "انبار"], "Warehouse Rent"),
          sp("villa-rent-daily", "اجاره روزانه ویلا", ["اجاره ویلا روزانه"], "Daily Villa Rent"),
          sp("shop-rent", "اجاره مغازه", ["اجاره مغازه"], "Shop Rent"),
        ],
      },
      {
        slug: "real-estate-consulting",
        name: "مشاوره املاک",
        keywords: ["مشاور املاک", "املاک"],
        specialties: [
          sp("estate-consulting", "مشاوره خرید و فروش ملک", ["مشاور املاک"]),
          sp("estate-appraisal", "کارشناسی و قیمت گذاری ملک", ["کارشناسی ملک"]),
          sp("estate-legal", "مشاوره حقوقی ملکی", ["حقوقی ملکی"]),
          sp("building-management", "مدیریت ساختمان و مجتمع", ["مدیریت ساختمان"]),
          sp("land-use-change", "تغییر کاربری زمین", ["تغییر کاربری"], "Land Use Change"),
          sp("official-deed", "اخذ سند رسمی", ["اخذ سند"], "Official Deed Acquisition"),
          sp("property-legal-check", "استعلام حقوقی ملک", ["استعلام ملک"], "Property Legal Check"),
        ],
      },
      {
        slug: "pre-sale",
        name: "پیش فروش و مشارکت",
        keywords: ["پیش فروش", "مشارکت"],
        specialties: [
          sp("pre-sale-apartment", "پیش فروش آپارتمان", ["پیش فروش"]),
          sp("construction-partnership", "مشارکت در ساخت", ["مشارکت در ساخت"]),
          sp("construction-partner-find", "یافتن شریک ساخت", ["شریک ساخت"], "Find Construction Partner"),
          sp("real-estate-investment-consult", "مشاوره سرمایه گذاری ملکی", ["سرمایه گذاری ملکی"], "Real Estate Investment Consult"),
        ],
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────
  {
    slug: "tourism",
    name: "گردشگری و سفر",
    nameEn: "Tourism & Travel",
    icon: "✈️",
    keywords: ["گردشگری", "سفر", "تور", "بلیط", "هتل"],
    subcategories: [
      {
        slug: "domestic-tours",
        name: "تور داخلی",
        keywords: ["تور داخلی", "ایرانگردی"],
        specialties: [
          sp("nature-tour", "تور طبیعت گردی", ["طبیعت گردی", "اکوتوریسم"]),
          sp("historical-tour", "تور تاریخی و فرهنگی", ["تاریخی", "فرهنگی"]),
          sp("religious-tour", "تور زیارتی", ["زیارتی", "مشهد", "قم"]),
          sp("desert-tour", "تور کویر", ["کویر"]),
          sp("forest-tour", "تور جنگل", ["جنگل"]),
          sp("one-day-tour", "تور یک روزه", ["تور یک روزه"], "One Day Tour"),
          sp("weekend-tour", "تور آخر هفته", ["تور آخر هفته"], "Weekend Tour"),
          sp("island-tour", "تور جزایر جنوب", ["تور کیش", "قشم"], "Island Tour"),
        ],
      },
      {
        slug: "international-tours",
        name: "تور خارجی",
        keywords: ["تور خارجی"],
        specialties: [
          sp("europe-tour", "تور اروپا", ["تور اروپا"]),
          sp("asia-tour", "تور آسیا و خاورمیانه", ["تور دبی", "استانبول"]),
          sp("pilgrimage-tour", "تور عتبات و حج", ["عتبات", "حج"]),
          sp("schengen-visa-tour", "تور شینگن اروپا", ["تور شینگن"], "Schengen Tour"),
          sp("dubai-tour", "تور دبی", ["تور دبی"], "Dubai Tour"),
          sp("turkey-tour", "تور ترکیه", ["تور ترکیه", "استانبول"], "Turkey Tour"),
        ],
      },
      {
        slug: "travel-services",
        name: "خدمات سفر",
        keywords: ["بلیط", "هتل", "ویزا"],
        specialties: [
          sp("hotel-reservation", "رزرو هتل", ["رزرو هتل"]),
          sp("ticket-booking", "رزرو بلیط هواپیما و قطار", ["بلیط هواپیما", "قطار"]),
          sp("visa-service", "اخذ ویزا", ["ویزا"]),
          sp("airport-transfer", "ترانسفر فرودگاهی", ["ترانسفر"]),
          sp("tour-guide", "راهنمای تور", ["راهنمای تور"]),
          sp("car-rental-with-driver", "اجاره خودرو با راننده برای سفر", ["اجاره خودرو با راننده"], "Car Rental with Driver"),
          sp("tourist-van-rental", "اجاره ون توریستی", ["ون توریستی"], "Tourist Van Rental"),
          sp("travel-insurance", "بیمه مسافرتی", ["بیمه مسافرتی"], "Travel Insurance"),
          sp("passport-service", "خدمات گذرنامه و ویزا", ["گذرنامه"], "Passport Service"),
        ],
      },
      {
        slug: "eco-tourism",
        name: "بوم گردی و طبیعت",
        keywords: ["بوم گردی", "طبیعت"],
        specialties: [
          sp("ecolodge-reservation", "رزرو اقامتگاه بوم گردی", ["بوم گردی", "اقامتگاه"]),
          sp("camping-tour", "تور کمپینگ", ["کمپینگ", "طبیعت"]),
          sp("jungle-trekking", "جنگل نوردی", ["جنگل نوردی"], "Jungle Trekking"),
          sp("desert-camping", "کمپ کویر", ["کمپ کویر"], "Desert Camping"),
          sp("mountain-climbing-tour", "تور کوهنوردی", ["کوهنوردی"], "Mountain Climbing Tour"),
        ],
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────
  {
    slug: "food",
    name: "غذا و نوشیدنی",
    nameEn: "Food & Beverage",
    icon: "🍲",
    keywords: ["غذا", "رستوران", "کترینگ", "آشپزی"],
    subcategories: [
      {
        slug: "private-chef",
        name: "آشپز خصوصی",
        keywords: ["آشپز", "آشپز خصوصی"],
        specialties: [
          sp("chef-home", "آشپز در منزل", ["آشپز منزل"]),
          sp("diet-chef", "آشپز رژیمی", ["آشپز رژیمی"]),
          sp("barbecue-chef", "آشپز کباب و باربیکیو", ["کباب", "باربیکیو"]),
          sp("iranian-chef", "آشپز غذای ایرانی", ["غذای ایرانی"], "Iranian Chef"),
          sp("international-chef", "آشپز غذای فرنگی", ["غذای فرنگی"], "International Chef"),
          sp("vegan-chef", "آشپز گیاهی و وگان", ["وگان", "گیاهی"], "Vegan Chef"),
          sp("keto-chef", "آشپز کتوژنیک", ["کتو"], "Keto Chef"),
        ],
      },
      {
        slug: "catering-food",
        name: "کترینگ و تهیه غذا",
        keywords: ["کترینگ", "تهیه غذا"],
        specialties: [
          sp("catering-party", "کترینگ مجالس و مهمانی", ["کترینگ"]),
          sp("home-cooking", "تهیه غذای خانگی", ["غذای خانگی"]),
          sp("fast-food", "فست فود و تهیه غذا", ["فست فود"]),
          sp("corporate-lunch-catering", "کترینگ ناهار شرکتی", ["ناهار شرکتی"], "Corporate Lunch Catering"),
          sp("healthy-food-catering", "غذای سالم و رژیمی", ["غذای سالم"], "Healthy Food Catering"),
          sp("traditional-catering", "کترینگ سنتی", ["کترینگ سنتی"], "Traditional Catering"),
        ],
      },
      {
        slug: "bakery",
        name: "شیرینی و نان",
        keywords: ["شیرینی", "نان", "کیک"],
        specialties: [
          sp("cake-bakery", "کیک و شیرینی سفارشی", ["کیک تولد"]),
          sp("bread-bakery", "نان سنتی و فانتزی", ["نان"]),
          sp("chocolate", "شکلات و دسر", ["شکلات"]),
          sp("homemade-sweets", "شیرینی خانگی", ["شیرینی خانگی"], "Homemade Sweets"),
          sp("birthday-cake-volume", "کیک تولد حجمی", ["کیک حجمی"], "Volume Birthday Cake"),
          sp("fancy-bread", "نان فانتزی و حجیم", ["نان فانتزی"], "Fancy Bread"),
        ],
      },
      {
        slug: "cafe",
        name: "کافی شاپ و نوشیدنی",
        keywords: ["کافی شاپ", "قهوه"],
        specialties: [
          sp("barista", "باریستا و کافی بار سیار", ["باریستا"]),
          sp("juice-bar", "آبمیوه و بستنی", ["آبمیوه", "بستنی"]),
          sp("barista-training", "آموزش باریستا", ["آموزش باریستا"], "Barista Training"),
          sp("mobile-coffee-van", "ون کافه سیار", ["کافه سیار"], "Mobile Coffee Van"),
        ],
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────
  {
    slug: "entertainment",
    name: "سرگرمی و هنر",
    nameEn: "Entertainment & Arts",
    icon: "🎭",
    keywords: ["سرگرمی", "هنر", "هنرمند", "اجرای زنده"],
    subcategories: [
      {
        slug: "music-performance",
        name: "اجرای موسیقی و سرگرمی",
        keywords: ["موسیقی زنده", "اجرای مراسم"],
        specialties: [
          sp("live-band-wedding", "گروه موسیقی عروسی", ["موسیقی عروسی"], "Wedding Live Band"),
          sp("traditional-music-group", "گروه موسیقی سنتی", ["موسیقی سنتی"], "Traditional Music Group"),
          sp("dj-pro-wedding", "دی جی حرفه‌ای عروسی", ["دی جی عروسی"], "Pro Wedding DJ"),
          sp("light-show", "رقص نور و لیزر", ["رقص نور"], "Light Show"),
          sp("children-entertainment-show", "اجرای کودک و عروسک گردانی", ["عروسک گردانی"], "Children Entertainment Show"),
        ],
      },
      {
        slug: "art-workshops",
        name: "کارگاه هنری",
        keywords: ["کارگاه هنر", "آموزش هنر"],
        specialties: [
          sp("pottery-workshop", "آموزش سفالگری", ["سفالگری"], "Pottery Workshop"),
          sp("sculpture-workshop", "آموزش مجسمه سازی", ["مجسمه سازی"], "Sculpture Workshop"),
          sp("calligraphy-workshop", "آموزش خوشنویسی", ["خوشنویسی"], "Calligraphy Workshop"),
          sp("painting-workshop", "کارگاه نقاشی", ["کارگاه نقاشی"], "Painting Workshop"),
          sp("photography-workshop", "کارگاه عکاسی", ["کارگاه عکاسی"], "Photography Workshop"),
        ],
      },
      {
        slug: "games-rental",
        name: "بازی و تفریح",
        keywords: ["بازی", "تفریح", "سرگرمی"],
        specialties: [
          sp("foosball-rental", "اجاره فوتبال دستی", ["فوتبال دستی"], "Foosball Rental"),
          sp("billiard-rental", "اجاره میز بیلیارد", ["بیلیارد"], "Billiard Rental"),
          sp("playstation-rental", "اجاره پلی استیشن و بازی", ["پلی استیشن"], "PlayStation Rental"),
          sp("vr-rental", "اجاره واقعیت مجازی", ["VR", "واقعیت مجازی"], "VR Rental"),
          sp("escape-room-booking", "رزرو اتاق فرار", ["اتاق فرار"], "Escape Room Booking"),
        ],
      },
    ],
  },

];

export interface FlatSpecialty extends Specialty {
  categorySlug: string;
  categoryName: string;
  categoryIcon: string;
  subcategorySlug: string;
  subcategoryName: string;
  /** Present when the specialty lives under a 4th-level group. */
  serviceSlug?: string;
  serviceName?: string;
}

/** All specialties of a subcategory — direct list + 4th-level groups. */
export function getSubcategorySpecialties(sub: Subcategory): Specialty[] {
  return sub.services && sub.services.length > 0
    ? sub.services.flatMap((g) => g.specialties)
    : sub.specialties;
}

/** Find the 4th-level group a specialty belongs to (if any). */
export function findSpecialtyGroup(
  sub: Subcategory,
  specialtySlug: string
): ServiceGroup | undefined {
  return (sub.services ?? []).find((g) =>
    g.specialties.some((s) => s.slug === specialtySlug)
  );
}

export const ALL_SPECIALTIES: FlatSpecialty[] = CATEGORIES.flatMap((category) =>
  category.subcategories.flatMap((sub) => {
    const groups = sub.services ?? [];
    const grouped = groups.flatMap((g) =>
      g.specialties.map((specialty) => ({
        specialty,
        serviceSlug: g.slug,
        serviceName: g.name,
      }))
    );
    const direct =
      groups.length === 0
        ? sub.specialties.map((specialty) => ({
            specialty,
            serviceSlug: undefined as string | undefined,
            serviceName: undefined as string | undefined,
          }))
        : [];
    return [...direct, ...grouped].map(({ specialty, serviceSlug, serviceName }) => ({
      ...specialty,
      ...(serviceSlug ? { serviceSlug, serviceName } : {}),
      categorySlug: category.slug,
      categoryName: category.name,
      categoryIcon: category.icon,
      subcategorySlug: sub.slug,
      subcategoryName: sub.name,
    }));
  })
);

export const CATEGORY_BY_SLUG = new Map(CATEGORIES.map((c) => [c.slug, c]));
export const SPECIALTY_BY_SLUG = new Map(ALL_SPECIALTIES.map((s) => [s.slug, s]));

export const ALL_SUBCATEGORIES = CATEGORIES.flatMap((category) =>
  category.subcategories.map((subcategory) => ({
    ...subcategory,
    categorySlug: category.slug,
    categoryName: category.name,
    categoryIcon: category.icon,
    specialtyCount: getSubcategorySpecialties(subcategory).length,
  }))
);

export interface FlatServiceGroup extends ServiceGroup {
  categorySlug: string;
  categoryName: string;
  categoryIcon: string;
  subcategorySlug: string;
  subcategoryName: string;
  specialtyCount: number;
}

/** Every 4th-level group (زیرزیردسته) with its breadcrumb. */
export const ALL_SERVICE_GROUPS: FlatServiceGroup[] = CATEGORIES.flatMap((category) =>
  category.subcategories.flatMap((sub) =>
    (sub.services ?? []).map((group) => ({
      ...group,
      categorySlug: category.slug,
      categoryName: category.name,
      categoryIcon: category.icon,
      subcategorySlug: sub.slug,
      subcategoryName: sub.name,
      specialtyCount: group.specialties.length,
    }))
  )
);

/**
 * Canonical database id for a specialty slug. Shared by seeds, APIs and tests
 * so the DB mirror of the taxonomy stays a pure derivation (single source of
 * truth). Injective: slugs never contain underscores.
 */
export const serviceIdFromSlug = _serviceIdFromSlug;

/** Canonical specialist-service IDs contained by one top-level category. */
export function serviceIdsForCategorySlug(categorySlug: string): string[] {
  const category = CATEGORY_BY_SLUG.get(categorySlug);
  if (!category) return [];
  return [...new Set(
    category.subcategories
      .flatMap(getSubcategorySpecialties)
      .map((specialty) => serviceIdFromSlug(specialty.slug))
  )];
}

/** Inverse of `serviceIdFromSlug`; returns null for non-service ids. */
export const serviceSlugFromId = _serviceSlugFromId;

export function getCategorySearchTerms(category: Category): string[] {
  const terms: string[] = [category.name, ...(category.keywords ?? [])];
  if (category.nameEn) terms.push(category.nameEn);
  category.subcategories.forEach((sub) => {
    terms.push(sub.name, ...(sub.keywords ?? []));
    for (const group of sub.services ?? []) {
      terms.push(group.name, ...(group.keywords ?? []));
    }
    getSubcategorySpecialties(sub).forEach((specialty) => {
      terms.push(specialty.name, ...(specialty.keywords ?? []), ...(specialty.synonyms ?? []));
    });
  });
  return terms;
}

export { getSpecialtySearchTerms, type SearchTermInput };

export function getSpecialtiesByCategory(categorySlug: string): FlatSpecialty[] {
  return ALL_SPECIALTIES.filter((s) => s.categorySlug === categorySlug);
}

export function getSubcategoriesByCategory(categorySlug: string) {
  return CATEGORY_BY_SLUG.get(categorySlug)?.subcategories ?? [];
}

export const TAXONOMY_STATS = {
  categories: CATEGORIES.length,
  subcategories: ALL_SUBCATEGORIES.length,
  serviceGroups: ALL_SERVICE_GROUPS.length,
  specialties: ALL_SPECIALTIES.length,
};
