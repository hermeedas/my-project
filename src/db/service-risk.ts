// ─── SERVICE RISK PROFILE — derived from the canonical taxonomy ─────────────
// Every specialty in src/db/taxonomy.ts (901) receives a risk profile computed
// deterministically here: category base risk → name/keyword rules (upward
// only) → explicit per-slug overrides. This module DERIVES from taxonomy.ts
// (the single source of truth) exactly like taxonomy-seed.ts does — no
// parallel service list is maintained here, so taxonomy stays canonical and
// this classifier stays auditable.
//
// Semantics:
//   LOW      — minimal harm, skill easy to verify, fully replaceable.
//   MEDIUM   — property / financial harm possible, needs basic evidence.
//   HIGH     — significant financial / property / health / safety risk,
//              requires reviewed evidence.
//   CRITICAL — legally licensed activity (medical, legal, insurance, …);
//              experiential evidence can NEVER bypass the license.
//
// All consumers (qualification engine, offers, bookings, marketplace filters,
// profiles, admin, seeds, tests) import from here — one shared source.

import { ALL_SPECIALTIES, type FlatSpecialty } from "./taxonomy";

export type ServiceRiskLevel = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

export interface ServiceRiskProfile {
  slug: string;
  name: string;
  categorySlug: string;
  subcategorySlug: string;
  risk: ServiceRiskLevel;
  /** True when the activity legally requires a professional license. */
  requiresLicense: boolean;
  /** Whether the experiential (non-documented) path may qualify. Never for CRITICAL. */
  allowExperiential: boolean;
  /** Persian hints for the specialist UI ("what to upload"). */
  evidenceHints: string[];
  /** Short Persian justification for the risk rating. */
  reasonFa: string;
}

const RISK_ORDER: Record<ServiceRiskLevel, number> = { LOW: 0, MEDIUM: 1, HIGH: 2, CRITICAL: 3 };

export function riskRank(risk: ServiceRiskLevel): number {
  return RISK_ORDER[risk];
}

/** Base risk for each of the 25 top-level categories (audited from the service names). */
const CATEGORY_BASE_RISK: Record<string, ServiceRiskLevel> = {
  facilities: "MEDIUM",
  "building-repair": "MEDIUM",
  "home-electronics": "MEDIUM",
  cleaning: "LOW",
  transport: "MEDIUM",
  auto: "MEDIUM",
  digital: "MEDIUM",
  beauty: "LOW",
  education: "LOW",
  "health-care": "HIGH",
  "professional-services": "MEDIUM",
  events: "LOW",
  photography: "LOW",
  carpentry: "MEDIUM",
  gardening: "LOW",
  security: "MEDIUM",
  "design-art": "LOW",
  fitness: "LOW",
  "pet-care": "MEDIUM",
  tailoring: "LOW",
  industrial: "HIGH",
  "real-estate": "HIGH",
  tourism: "LOW",
  food: "MEDIUM",
  entertainment: "LOW",
};

interface RiskRule {
  pattern: RegExp;
  risk: ServiceRiskLevel;
  requiresLicense?: boolean;
  reasonFa: string;
}

/**
 * Name patterns that lift a service to a higher risk tier (first match wins;
 * final risk = max(category base, matched rule)). `requiresLicense` marks
 * legally licensed activities (CRITICAL).
 *
 * Patterns are deliberately precise: every alternative below was audited
 * against the 901 taxonomy names so substrings like «سم» (matches مراسم /
 * تسمه / پانسمان / رسمی), «سرم» (matches سرمایه), «ویزیت» (matches کارت
 * ویزیت), «داربست» (matches مداربسته) or «بارداری» (matches یوگا بارداری)
 * cannot lift unrelated services.
 */
const RISK_NAME_RULES: RiskRule[] = [
  // ── Legally licensed (CRITICAL) ─────────────────────────────────────────
  { pattern: /وکیل|وکالت/, risk: "CRITICAL", requiresLicense: true, reasonFa: "وکالت فعالیت دارای مجوز قانونی است" },
  { pattern: /دامپزشک|دامپزشکی/, risk: "CRITICAL", requiresLicense: true, reasonFa: "دامپزشکی دارای مجوز قانونی است" },
  { pattern: /پزشک|پزشکی|ویزیت متخصص/, risk: "CRITICAL", requiresLicense: true, reasonFa: "خدمات پزشکی دارای مجوز قانونی است" },
  { pattern: /جراح|جراحی/, risk: "CRITICAL", requiresLicense: true, reasonFa: "اقدامات جراحی دارای مجوز قانونی است" },
  { pattern: /تزریق|تزریقات|سرم تراپی|سرم‌تراپی|حجامت|بادکش|خونگیری/, risk: "CRITICAL", requiresLicense: true, reasonFa: "اقدامات تهاجمی دارای مجوز قانونی است" },
  { pattern: /ماما|زایمان/, risk: "CRITICAL", requiresLicense: true, reasonFa: "خدمات مامایی دارای مجوز قانونی است" },
  { pattern: /پاتولوژی|آزمایش پزشکی/, risk: "CRITICAL", requiresLicense: true, reasonFa: "آزمایشگاه پزشکی دارای مجوز قانونی است" },
  { pattern: /فیزیوتراپی/, risk: "CRITICAL", requiresLicense: true, reasonFa: "فیزیوتراپی دارای مجوز قانونی است" },
  // ── HIGH — significant safety / financial risk (no license) ─────────────
  { pattern: /گاز|شعله|مشعل|بخاری|اجاق گاز/, risk: "HIGH", reasonFa: "کار با سیستم گاز خطر ایمنی و انفجار دارد" },
  { pattern: /آسانسور|پله برقی/, risk: "HIGH", reasonFa: "کار روی آسانسور خطر ایمنی جانی دارد" },
  // (?<!م)داربست → «دوربین مداربسته» must not match «داربست».
  { pattern: /ارتفاع|(?<!م)داربست|پشت بام|پشت‌بام|نمای ساختمان|ایزوگام/, risk: "HIGH", reasonFa: "کار در ارتفاع خطر جانی دارد" },
  { pattern: /آتش|اطفاء|آتش نشانی|کپسول/, risk: "HIGH", reasonFa: "فعالیت اطفاء حریق پرریسک است" },
  // «سم» alone is too broad (مراسم، تسمه، پانسمان، رسمی، مجسمه، میکروسمنت).
  { pattern: /سمپاشی|مواد شیمیایی|پایش محیط|آفت کش|آفت‌کش/, risk: "HIGH", reasonFa: "استفاده از سم و مواد شیمیایی خطر سلامت دارد" },
  { pattern: /سرمایه گذاری|سرمایه‌گذاری|بورس|سهام|سرمایه|فارکس|ترید/, risk: "HIGH", reasonFa: "مشاوره و آموزش سرمایه‌گذاری و معاملات مالی ریسک مالی بالا دارد" },
  { pattern: /حسابرسی/, risk: "HIGH", reasonFa: "حسابرسی مسئولیت مالی و قانونی دارد" },
  { pattern: /ناظر ساختمان|نظارت ساختمان|کنترل کیفیت ساختمان/, risk: "HIGH", reasonFa: "نظارت ساختمان مسئولیت فنی و قانونی دارد" },
  { pattern: /برق صنعتی|برق فشار|تابلو برق/, risk: "HIGH", reasonFa: "کار با برق صنعتی و فشار قوی خطر جانی دارد" },
  { pattern: /لوله کشی گاز|گازرسانی|گاز رسانی/, risk: "HIGH", reasonFa: "لوله‌کشی گاز خطر ایمنی دارد" },
  { pattern: /مشاوره حقوقی/, risk: "HIGH", reasonFa: "مشاوره حقوقی ریسک حقوقی و مالی دارد" },
  // ── MEDIUM lifters ───────────────────────────────────────────────────────
  { pattern: /لیزر|تاتو|تتو|خالکوبی|پیرسینگ|لایه برداری|میکروبلیدینگ|میکرونیدلینگ|مزوتراپی/, risk: "MEDIUM", reasonFa: "اقدامات پوستی و تهاجمی نیاز به مراقبت دارد" },
  { pattern: /بازسازی|تخریب|سازه/, risk: "MEDIUM", reasonFa: "بازسازی ساختمان ریسک مالی و ایمنی دارد" },
  { pattern: /تغذیه|رژیم/, risk: "MEDIUM", reasonFa: "توصیه تغذیه‌ای بر سلامت اثر دارد" },
  { pattern: /پرستار|پرستاری|نگهداری کودک|مراقبت از نوزاد|مراقبت از کودک|مراقبت از سالمند|مراقبت از معلول|همراه سالمند/, risk: "MEDIUM", reasonFa: "مراقبت از کودکان و سالمندان حساس است" },
];

/**
 * Explicit per-slug overrides for services where name heuristics would be
 * wrong. Values replace (or force) the computed profile.
 */
const SERVICE_RISK_OVERRIDES: Record<string, Partial<Omit<ServiceRiskProfile, "slug" | "name" | "categorySlug" | "subcategorySlug">>> = {
  // Transport — moving is low risk (lifted from MEDIUM by the transport base)
  "home-moving": { risk: "LOW", reasonFa: "اسباب‌کشی منزل ریسک پایین دارد" },
  "student-moving": { risk: "LOW", reasonFa: "اسباب‌کشی دانشجویی ریسک پایین دارد" },
  "villa-moving": { risk: "LOW", reasonFa: "اسباب‌کشی ویلا ریسک پایین دارد" },
  "moving-with-worker": { risk: "LOW", reasonFa: "اسباب‌کشی با کارگر ریسک پایین دارد" },
  // Security — guarding is a HIGH-liability activity
  "security-guard": { risk: "HIGH", reasonFa: "نگهبانی مسئولیت ایمنی اشخاص و اموال دارد" },
  "night-guard": { risk: "HIGH", reasonFa: "نگهبانی شبانه مسئولیت ایمنی اشخاص و اموال دارد" },
  // Professional-services — translation/admin are low risk
  "official-translation": { risk: "LOW", reasonFa: "ترجمه رسمی ریسک پایین دارد" },
  "secretary-service": { risk: "LOW", reasonFa: "خدمات منشی‌گری ریسک پایین دارد" },
  "executive-assistant": { risk: "LOW", reasonFa: "خدمات دستیار اجرایی ریسک پایین دارد" },
  // Digital — content writing is low risk
  "content-creation": { risk: "LOW", reasonFa: "تولید محتوا ریسک پایین دارد" },
  // Fitness — prenatal yoga is sensitive but not a licensed activity
  "pregnancy-yoga": { risk: "MEDIUM", reasonFa: "یوگا بارداری نیاز به ملاحظات ویژه دوران بارداری دارد" },
  // Education — chemistry lab classes involve chemicals and supervision
  "chemistry-lab": { risk: "MEDIUM", reasonFa: "کار با مواد شیمیایی آزمایشگاهی نیاز به نظارت دارد" },
  // Entertainment — laser light show is not a medical/skin procedure
  "light-show": { risk: "LOW", reasonFa: "رقص نور و لیزر ریسک پایین دارد" },
  // Cleaning — pest control lifted by the سمپاشی rule; general cleaning stays LOW
};

function maxRisk(a: ServiceRiskLevel, b: ServiceRiskLevel): ServiceRiskLevel {
  return RISK_ORDER[a] >= RISK_ORDER[b] ? a : b;
}

function buildEvidenceHints(risk: ServiceRiskLevel, requiresLicense: boolean): string[] {
  if (requiresLicense) {
    return ["پروانه کسب / مجوز قانونی معتبر", "گواهینامه‌های تخصصی مرتبط"];
  }
  switch (risk) {
    case "HIGH":
      return ["سابقه کاری مستند", "نمونه‌کار مرتبط", "معرف یا مرجع قابل تماس", "گواهینامه تخصصی (اختیاری)"];
    case "MEDIUM":
      return ["سابقه کاری", "نمونه‌کار یا معرف"];
    default:
      return [];
  }
}

/** Deterministic risk classifier — one derivation over the canonical taxonomy. */
export function classifyServiceRisk(s: FlatSpecialty): Omit<ServiceRiskProfile, "slug" | "name" | "categorySlug" | "subcategorySlug"> {
  const base = CATEGORY_BASE_RISK[s.categorySlug] ?? "MEDIUM";
  let risk: ServiceRiskLevel = base;
  let requiresLicense = false;
  let reasonFa = `ریسک پایه دسته ${base === "LOW" ? "کم" : base === "MEDIUM" ? "متوسط" : base === "HIGH" ? "زیاد" : "بحرانی"}`;
  for (const rule of RISK_NAME_RULES) {
    if (rule.pattern.test(s.name)) {
      risk = maxRisk(risk, rule.risk);
      if (rule.requiresLicense) requiresLicense = true;
      reasonFa = rule.reasonFa;
      break; // first (most specific) match wins
    }
  }
  const profile = {
    risk,
    requiresLicense,
    allowExperiential: risk !== "CRITICAL" && !requiresLicense,
    evidenceHints: buildEvidenceHints(risk, requiresLicense),
    reasonFa,
  };
  const override = SERVICE_RISK_OVERRIDES[s.slug];
  if (override) {
    if (override.risk !== undefined) profile.risk = override.risk;
    if (override.requiresLicense !== undefined) profile.requiresLicense = override.requiresLicense;
    if (override.allowExperiential !== undefined) profile.allowExperiential = override.allowExperiential;
    if (override.evidenceHints) profile.evidenceHints = override.evidenceHints;
    if (override.reasonFa) profile.reasonFa = override.reasonFa;
    // Overrides can never enable experiential on a licensed service.
    profile.allowExperiential = profile.requiresLicense ? false : profile.risk !== "CRITICAL";
  }
  return profile;
}

/** Risk profile for every specialty — built once from the canonical taxonomy. */
export const SERVICE_RISK_PROFILES: ServiceRiskProfile[] = ALL_SPECIALTIES.map((s) => ({
  slug: s.slug,
  name: s.name,
  categorySlug: s.categorySlug,
  subcategorySlug: s.subcategorySlug,
  ...classifyServiceRisk(s),
}));

/** Slug → risk profile lookup (O(1)). */
export const RISK_BY_SLUG: Map<string, ServiceRiskProfile> = new Map(
  SERVICE_RISK_PROFILES.map((p) => [p.slug, p])
);

export function getServiceRiskProfile(slug: string): ServiceRiskProfile | undefined {
  return RISK_BY_SLUG.get(slug);
}

export const TAXONOMY_RISK_STATS = {
  LOW: SERVICE_RISK_PROFILES.filter((p) => p.risk === "LOW").length,
  MEDIUM: SERVICE_RISK_PROFILES.filter((p) => p.risk === "MEDIUM").length,
  HIGH: SERVICE_RISK_PROFILES.filter((p) => p.risk === "HIGH").length,
  CRITICAL: SERVICE_RISK_PROFILES.filter((p) => p.risk === "CRITICAL").length,
  requiresLicense: SERVICE_RISK_PROFILES.filter((p) => p.requiresLicense).length,
};

/** Human-readable Persian label for a risk level. */
export function riskLabelFa(risk: ServiceRiskLevel): string {
  switch (risk) {
    case "LOW": return "کم";
    case "MEDIUM": return "متوسط";
    case "HIGH": return "زیاد";
    case "CRITICAL": return "بحرانی";
  }
}

/**
 * Builds a complete ServiceRiskProfile for a service whose risk decision was
 * made by an admin (a `service_risk_overrides` row) rather than by the seeded
 * classifier. The tier itself is the admin's explicit, audited input — this
 * function only derives the mechanical parts with the SAME deterministic
 * rules the classifier uses (evidence hints, experiential eligibility). It
 * never "upgrades" or invents a tier.
 *
 * Server use only (fine to import client-side too — it is pure).
 */
export function riskProfileFromOverride(input: {
  slug: string;
  name: string;
  categorySlug?: string | null;
  subcategorySlug?: string | null;
  risk: ServiceRiskLevel;
  requiresLicense: boolean;
  reasonFa: string;
}): ServiceRiskProfile {
  const risk = input.risk;
  const requiresLicense = input.requiresLicense;
  return {
    slug: input.slug,
    name: input.name,
    categorySlug: input.categorySlug ?? "",
    subcategorySlug: input.subcategorySlug ?? "",
    risk,
    requiresLicense,
    allowExperiential: !requiresLicense && risk !== "CRITICAL",
    evidenceHints: buildEvidenceHints(risk, requiresLicense),
    reasonFa: input.reasonFa,
  };
}
