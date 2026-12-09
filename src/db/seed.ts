
// ─── LEGACY-COMPATIBLE VIEWS ───────────────────────────────────────────────
// These are DERIVED from the single sources of truth (geography.ts and
// taxonomy.ts). They exist so older consumers keep working unchanged while
// the project migrates to the richer structures. No data is duplicated here.

import { PROVINCES, ALL_CITIES } from "./geography";
import { CATEGORIES, getCategorySearchTerms, getSubcategorySpecialties } from "./taxonomy";
import { IDENTITY_REQUIRED_DOCUMENT_TYPES } from "@/core/trust/identityStatus";
import { FEATURE_FLAG_DEFS } from "@/core/config/feature-flags";

export const SEED_PROVINCES = PROVINCES.map((province, index) => ({
  name: province.name,
  slug: province.slug,
  sortOrder: index + 1,
}));

/** province slug → city names (derived, never hand-maintained). */
export const SEED_CITIES: Record<string, string[]> = PROVINCES.reduce(
  (acc, province) => {
    acc[province.slug] = ALL_CITIES
      .filter((city) => city.provinceSlug === province.slug)
      .map((city) => city.name);
    return acc;
  },
  {} as Record<string, string[]>
);

/**
 * Flat category view used by legacy pages: every specialty of a category is
 * exposed as a simple service name string.
 */
export const SEED_CATEGORIES = CATEGORIES.map((category) => ({
  name: category.name,
  nameEn: category.nameEn,
  slug: category.slug,
  icon: category.icon,
  keywords: getCategorySearchTerms(category),
  services: category.subcategories.flatMap((sub) =>
    getSubcategorySpecialties(sub).map((specialty) => specialty.name)
  ),
}));

export const SEED_SYSTEM_SETTINGS = [
  {
    key: "platform.name",
    value: "کاریکسو",
    description: "نام پلتفرم",
    category: "general",
  },
  {
    key: "platform.currency",
    value: "toman",
    description: "واحد پول (toman یا rial)",
    category: "general",
  },
  {
    key: "commission.default_percentage",
    value: 10,
    description: "درصد کمیسیون پیش‌فرض",
    category: "financial",
  },
  {
    key: "payment.pre_payment_percentage",
    value: 100,
    description: "درصد پیش‌پرداخت",
    category: "financial",
  },
  {
    key: "payment.min_amount",
    value: 50000,
    description: "حداقل مبلغ تراکنش (تومان)",
    category: "financial",
  },
  {
    key: "payment.max_amount",
    value: 100000000,
    description: "حداکثر مبلغ تراکنش (تومان)",
    category: "financial",
  },
  {
    key: "settlement.delay_hours",
    value: 24,
    description: "تاخیر تسویه (ساعت)",
    category: "financial",
  },
  {
    key: "verification.required_documents",
    // Derived from the shared identity gate — this used to be a third hard-coded
    // copy of the same list (alongside both admin review routes), so the setting
    // an operator read in the admin panel could silently disagree with the rule
    // the review writer actually enforced.
    value: [...IDENTITY_REQUIRED_DOCUMENT_TYPES],
    description: "مدارک مورد نیاز احراز هویت",
    category: "verification",
  },
  {
    key: "chat.enabled",
    value: true,
    description: "فعال بودن چت",
    category: "features",
  },
  {
    key: "reviews.enabled",
    value: true,
    description: "فعال بودن نظرات",
    category: "features",
  },
  {
    key: "cash_payment.enabled",
    value: false,
    description: "فعال بودن پرداخت نقدی",
    category: "features",
  },
];

/**
 * Derived from the single registry in @/core/config/feature-flags (H-10) rather
 * than declared here, so the seed, the admin toggle list and the server-side
 * gate can never disagree about which flags exist.
 */
export const SEED_FEATURE_FLAGS = FEATURE_FLAG_DEFS.map((flag) => ({
  key: flag.key,
  enabled: flag.defaultEnabled,
  description: flag.description,
  rolloutPercent: flag.defaultRolloutPercent ?? 100,
  targetRoles: [...(flag.defaultTargetRoles ?? [])],
}));
