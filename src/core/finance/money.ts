// ─── KARIXO MONEY ──────────────────────────────────────────────────────────
// Integer minor-unit arithmetic. The platform unit of account is TOMAN
// (explicit — never inferred from context). 1 minor unit = 1 Toman.
// JS Number/float is never used for fee or balance math.

export const PLATFORM_CURRENCY = "TOMAN" as const;
export type CurrencyCode = "TOMAN" | "IRR";

export const SUPPORTED_CURRENCIES: readonly CurrencyCode[] = ["TOMAN", "IRR"] as const;

/** Convert 1 Toman → Rial (display only). Never used as the unit of account. */
export const TOMAN_TO_RIAL = 10n;

const MAX_MINOR = 1_000_000_000n; // 1e9 Toman, matching existing wallet bound

export class MoneyError extends Error {
  constructor(
    message: string,
    readonly code:
      | "INVALID_AMOUNT"
      | "UNKNOWN_CURRENCY"
      | "CURRENCY_MISMATCH"
      | "OVERFLOW"
  ) {
    super(message);
    this.name = "MoneyError";
  }
}

export function assertCurrency(currency: string): asserts currency is CurrencyCode {
  if (currency !== "TOMAN" && currency !== "IRR") {
    throw new MoneyError("واحد پول نامعتبر است", "UNKNOWN_CURRENCY");
  }
}

export function requireSameCurrency(a: string, b: string): CurrencyCode {
  assertCurrency(a);
  assertCurrency(b);
  if (a !== b) {
    throw new MoneyError("واحد پول تراکنش با قرارداد یکسان نیست", "CURRENCY_MISMATCH");
  }
  return a;
}

/**
 * Parse a client/DB amount into integer Toman minor units.
 * Rejects non-finite, negative, fractional (non-integer Toman), and overflow.
 */
export function toMinor(amount: number | string): bigint {
  if (typeof amount === "number") {
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new MoneyError("مبلغ تراکنش معتبر نیست", "INVALID_AMOUNT");
    }
    if (!Number.isInteger(amount)) {
      throw new MoneyError("مبلغ باید به تومان صحیح باشد", "INVALID_AMOUNT");
    }
    const minor = BigInt(amount);
    if (minor > MAX_MINOR) {
      throw new MoneyError("مبلغ از سقف مجاز بیشتر است", "OVERFLOW");
    }
    return minor;
  }
  const trimmed = String(amount).trim();
  if (!/^[0-9]+(?:\.0+)?$/.test(trimmed)) {
    throw new MoneyError("مبلغ تراکنش معتبر نیست", "INVALID_AMOUNT");
  }
  const whole = trimmed.split(".")[0] ?? "0";
  const minor = BigInt(whole);
  if (minor <= 0n) {
    throw new MoneyError("مبلغ تراکنش معتبر نیست", "INVALID_AMOUNT");
  }
  if (minor > MAX_MINOR) {
    throw new MoneyError("مبلغ از سقف مجاز بیشتر است", "OVERFLOW");
  }
  return minor;
}

/** Non-throwing parse used when reading possibly-zero DB balances. */
export function toMinorAllowZero(amount: number | string | null | undefined): bigint {
  if (amount == null || amount === "") return 0n;
  if (typeof amount === "number") {
    if (!Number.isFinite(amount) || amount < 0 || !Number.isInteger(amount)) {
      throw new MoneyError("مبلغ تراکنش معتبر نیست", "INVALID_AMOUNT");
    }
    return BigInt(amount);
  }
  const trimmed = String(amount).trim();
  if (!/^[0-9]+(?:\.0+)?$/.test(trimmed)) {
    throw new MoneyError("مبلغ تراکنش معتبر نیست", "INVALID_AMOUNT");
  }
  return BigInt(trimmed.split(".")[0] ?? "0");
}

export function fromMinor(minor: bigint): string {
  if (minor < 0n) throw new MoneyError("مبلغ تراکنش معتبر نیست", "INVALID_AMOUNT");
  return minor.toString(10);
}

/** Decimal(15,2) wire format for existing columns. */
export function toDecimalString(minor: bigint): string {
  return `${fromMinor(minor)}.00`;
}

export function addMinor(a: bigint, b: bigint): bigint {
  const sum = a + b;
  if (sum > MAX_MINOR * 4n) throw new MoneyError("سرریز مبلغ", "OVERFLOW");
  return sum;
}

export function subMinor(a: bigint, b: bigint): bigint {
  if (b > a) throw new MoneyError("مبلغ کافی نیست", "INVALID_AMOUNT");
  return a - b;
}

/**
 * `percent` is a human percentage (10 = 10%). Computed in basis points
 * so 8% of 1_000_000 Toman is exactly 80_000 with no float rounding.
 */
export function percentOf(amountMinor: bigint, percent: number): bigint {
  if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
    throw new MoneyError("نرخ کارمزد معتبر نیست", "INVALID_AMOUNT");
  }
  const bps = BigInt(Math.round(percent * 100));
  return (amountMinor * bps) / 10000n;
}

export function minMinor(a: bigint, b: bigint): bigint {
  return a < b ? a : b;
}

export function maxMinor(a: bigint, b: bigint): bigint {
  return a > b ? a : b;
}

export function clampMinor(value: bigint, min: bigint, max: bigint): bigint {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function minorToNumber(minor: bigint): number {
  const asNumber = Number(minor);
  if (!Number.isSafeInteger(asNumber)) {
    throw new MoneyError("مبلغ از محدوده نمایش خارج است", "OVERFLOW");
  }
  return asNumber;
}

export function formatMoney(amountMinor: bigint, currency: CurrencyCode = PLATFORM_CURRENCY): string {
  const n = minorToNumber(amountMinor);
  const formatted = n.toLocaleString("fa-IR");
  if (currency === "IRR") return `${formatted} ریال`;
  return `${formatted} تومان`;
}
