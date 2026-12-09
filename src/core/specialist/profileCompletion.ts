// ─── PROFILE COMPLETION — the single 8-item formula ────────────────────────
// `specialist_private_profiles.profile_completion_score` gates the booking ladder
// (`getSpecialistPermissionLevel` requires ≥ 60 for the "verified" tier), so
// it must be ONE number computed ONE way.
//
// Before this module existed there were three live versions of it:
//   1. the 8-item `computeProfileCompletion()` in `app/api/_lib/specialist.ts`
//      (returned in API payloads),
//   2. a 5-factor inline version in `api/specialists/me/trust` that counted the
//      tautological `!!profile.userId`,
//   3. a hard-coded `70` with a `// TODO` in `api/bookings` and
//      `api/specialists/me/booking-settings` — i.e. in exactly the two places
//      that decide whether a specialist may be booked. The constant 70 always
//      satisfied the ≥60 gate, so the real completion bar was never enforced.
//
// This file is version (1), lifted verbatim into a dependency-free module so
// the DB glue (`./profileCompletion-db`) and the slice helper can share it.
// Pure: no DB, no I/O, no client input.

export interface CompletionItem {
  key: string;
  label: string;
  done: boolean;
}

export interface ProfileCompletion {
  score: number;
  items: CompletionItem[];
}

export interface ProfileCompletionInput {
  hasAvatar: boolean;
  hasBio: boolean;
  hasSkills: boolean;
  hasPortfolio: boolean;
  hasCertificates: boolean;
  hasPricing: boolean;
  hasWorkHours: boolean;
  isVerified: boolean;
}

/** The 8 completion items, in the order the UI renders them. */
export const PROFILE_COMPLETION_ITEMS = [
  { key: "avatar", label: "تصویر پروفایل" },
  { key: "bio", label: "درباره من" },
  { key: "skills", label: "مهارت‌ها" },
  { key: "portfolio", label: "نمونه‌کار" },
  { key: "certificates", label: "گواهینامه" },
  { key: "pricing", label: "قیمت‌گذاری" },
  { key: "workHours", label: "ساعات کاری" },
  { key: "verification", label: "احراز هویت" },
] as const;

/**
 * Completion score (0–100) = share of the 8 items satisfied, rounded.
 * Deterministic; every caller passes server-resolved booleans (never client
 * input), so a specialist cannot raise their own score by posting a number.
 */
export function computeProfileCompletion(input: ProfileCompletionInput): ProfileCompletion {
  const flags: Record<keyof ProfileCompletionInput, boolean> = {
    hasAvatar: Boolean(input.hasAvatar),
    hasBio: Boolean(input.hasBio),
    hasSkills: Boolean(input.hasSkills),
    hasPortfolio: Boolean(input.hasPortfolio),
    hasCertificates: Boolean(input.hasCertificates),
    hasPricing: Boolean(input.hasPricing),
    hasWorkHours: Boolean(input.hasWorkHours),
    isVerified: Boolean(input.isVerified),
  };
  const keys: (keyof ProfileCompletionInput)[] = [
    "hasAvatar",
    "hasBio",
    "hasSkills",
    "hasPortfolio",
    "hasCertificates",
    "hasPricing",
    "hasWorkHours",
    "isVerified",
  ];
  const items: CompletionItem[] = PROFILE_COMPLETION_ITEMS.map((meta, i) => ({
    key: meta.key,
    label: meta.label,
    done: flags[keys[i]],
  }));
  const done = items.filter((i) => i.done).length;
  return { score: Math.round((done / items.length) * 100), items };
}

/**
 * The booking-ladder completion bar. Kept next to the formula so the threshold
 * and the number it is compared against cannot drift apart.
 */
export const MIN_COMPLETION_FOR_BOOKING_TIER = 60;
