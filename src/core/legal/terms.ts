// ─── KARIXO TERMS & CONDITIONS — SINGLE SOURCE OF TRUTH ─────────────────
// Centralized versioning for Terms. Every place that validates, displays or
// stores acceptance must import CURRENT_TERMS_VERSION from here — no
// hard-coded strings elsewhere.
//
// IMPORTANT LEGAL NOTICE (internal, for Owner/Project documentation):
// این متن به عنوان نمونه شرایط و ضوابط پلتفرم کاریکسو تهیه شده است و جایگزین
// مشاوره حقوقی تخصصی نمی‌باشد. قبل از استفاده تجاری نهایی، متن باید توسط
// مشاور حقوقی مسلط به حقوق جمهوری اسلامی ایران بررسی و تأیید شود.

/**
 * Current version of Terms & Conditions.
 * Follow semver: MAJOR for substantive legal changes that require re-consent,
 * MINOR for clarifications, PATCH for typo/formatting.
 */
export const CURRENT_TERMS_VERSION = "1.1.0";

/**
 * Last updated — Gregorian and Jalali for display.
 */
export const TERMS_UPDATED_AT_GREGORIAN = "2026-08-20";
export const TERMS_UPDATED_AT_JALALI = "۱۴۰۵/۰۵/۲۹";

/**
 * Effective date (when this version becomes enforceable).
 */
export const TERMS_EFFECTIVE_AT_GREGORIAN = "2026-08-20";
export const TERMS_EFFECTIVE_AT_JALALI = "۱۴۰۵/۰۵/۲۹";

/**
 * Minimal supported version that is still considered valid for old users.
 * Users who accepted a version < this must re-accept current.
 */
export const MINIMUM_SUPPORTED_TERMS_VERSION = "1.0.0";

/**
 * Helper to validate a terms version string coming from client.
 */
export function isValidTermsVersion(version: string | null | undefined): boolean {
  if (!version) return false;
  return version === CURRENT_TERMS_VERSION;
}

/**
 * Extract major version.
 */
export function getTermsMajor(version: string): number {
  const major = parseInt(version.split(".")[0] ?? "0", 10);
  return Number.isFinite(major) ? major : 0;
}

/**
 * Whether a user must re-accept because their accepted version is outdated.
 */
export function shouldReacceptTerms(acceptedVersion: string | null | undefined): boolean {
  if (!acceptedVersion) return true;
  // If major version increased, require re-acceptance.
  const acceptedMajor = getTermsMajor(acceptedVersion);
  const currentMajor = getTermsMajor(CURRENT_TERMS_VERSION);
  if (currentMajor > acceptedMajor) return true;
  // If version not current, require re-acceptance (strict for v1).
  return acceptedVersion !== CURRENT_TERMS_VERSION;
}

/**
 * Terms route — single source for linking.
 */
export const TERMS_ROUTE = "/terms";

/**
 * Terms acceptance requirement key for forms.
 */
export const TERMS_ACCEPTANCE_TEXT = "شرایط و ضوابط KARIXO را مطالعه کرده‌ام و می‌پذیرم.";

export const TERMS_META = {
  version: CURRENT_TERMS_VERSION,
  updatedAt: TERMS_UPDATED_AT_JALALI,
  updatedAtGregorian: TERMS_UPDATED_AT_GREGORIAN,
  effectiveAt: TERMS_EFFECTIVE_AT_JALALI,
  effectiveAtGregorian: TERMS_EFFECTIVE_AT_GREGORIAN,
  route: TERMS_ROUTE,
} as const;
