// ─── KARIXO PLATFORM RATES ─────────────────────────────────────────────────
// Single source of truth for default financial numbers. Values are READ from
// the existing repository seed (`SEED_SYSTEM_SETTINGS`), not invented here.
//
//   commission.default_percentage = 10   → specialist fee
//   (no customer-fee key exists)         → customer fee 0
//   payment.min_amount / max_amount      → bounds
//
// Runtime quoting still goes through the fee engine + contract snapshot so a
// later admin version cannot rewrite an old deal.

import { SEED_SYSTEM_SETTINGS } from "@/db/seed";

function settingNumber(key: string, fallback: number): number {
  const row = SEED_SYSTEM_SETTINGS.find((s) => s.key === key);
  const n = Number(row?.value);
  return Number.isFinite(n) ? n : fallback;
}

/** Specialist commission % — `SEED_SYSTEM_SETTINGS["commission.default_percentage"]`. */
export const PLATFORM_DEFAULT_COMMISSION_PERCENTAGE = settingNumber(
  "commission.default_percentage",
  10
);

/**
 * Customer fee %. The seed/settings table has never defined a customer fee;
 * the historical product charged the offer price to the customer and deducted
 * commission from the specialist. That is 0% customer fee — not a new rate.
 */
export const PLATFORM_CUSTOMER_FEE_PERCENTAGE = 0;

export const PLATFORM_MIN_TRANSACTION_AMOUNT = settingNumber("payment.min_amount", 50_000);
export const PLATFORM_MAX_TRANSACTION_AMOUNT = settingNumber("payment.max_amount", 100_000_000);
export const PLATFORM_PRE_PAYMENT_PERCENTAGE = settingNumber("payment.pre_payment_percentage", 100);
export const PLATFORM_SETTLEMENT_DELAY_HOURS = settingNumber("settlement.delay_hours", 24);
