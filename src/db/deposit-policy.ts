// ─── DEPOSIT POLICY — single definition ──────────────────────────────────────
// ONE list of the top-level categories whose services reserve a date/venue
// (a late cancellation is a direct financial loss for the specialist) plus
// ONE risk floor. Both the seed-time derivation (`service-deposit.ts`) and
// the runtime booking resolver (`service-booking-db.ts`) read from here, so
// the two can never drift.
//
// Every entry MUST be one of the 25 canonical top-level contract slugs —
// validated at module load, so a typo can never silently create a phantom
// category again.
import { CANONICAL_TOP_CATEGORY_SLUGS } from "@/core/catalog/canonicalTopCategories";

export const DEPOSIT_REQUIRED_CATEGORY_SLUGS = [
  "events",        // مراسم، جشن، تالار — date + venue reserved
  "photography",   // عکاسی مراسم — date reserved, non-repeatable
  "tourism",       // تور و اقامت — capacity booked ahead
  "entertainment", // اجرای زنده — date + equipment committed
] as const;

/** Risk tiers whose commitment/liability justifies a default deposit. */
export const DEPOSIT_REQUIRED_MIN_RISK = "HIGH" as const;

const CANONICAL_SET = new Set<string>(CANONICAL_TOP_CATEGORY_SLUGS);
for (const slug of DEPOSIT_REQUIRED_CATEGORY_SLUGS) {
  if (!CANONICAL_SET.has(slug)) {
    throw new Error(
      `[deposit-policy] "${slug}" is not a canonical top-level category slug — ` +
        `deposit policy must come from the canonical 25-slug contract.`
    );
  }
}
