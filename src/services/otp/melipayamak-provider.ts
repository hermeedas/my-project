// ─── KARIXO MELIPAYAMAK OTP PROVIDER — PRODUCTION SMS DELIVERY ─────────────
// Sends the OTP through the Melipayamak (ملی‌پیامک) shared service line
// ("خط خدماتی اشتراکی") pattern endpoint:
//   POST https://rest.payamak-panel.com/api/SendSMS/BaseServiceNumber
//   Content-Type: application/json
//   { username, password, text: [code], to: "09123456789", bodyId: <pattern id> }
//
// Env vars: MELIPAYAMAK_USERNAME, MELIPAYAMAK_PASSWORD, MELIPAYAMAK_PATTERN_ID
// (optionally MELIPAYAMAK_API_URL to point at a mirror/proxy endpoint).
//
// Credentials must ONLY ever come from the environment — never hardcode them.

import type { OtpProvider, OtpSendResult, OtpVerifyResult, OtpErrorCode } from "./otp-provider";
import { isProductionRuntime } from "@/core/dev/devMode";

export const MELIPAYAMAK_ENDPOINT = "https://rest.payamak-panel.com/api/SendSMS/BaseServiceNumber";

/** Provider credentials and OTPs must never travel over remote plaintext. */
function allowedEndpoint(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.username || url.password || url.hash) return false;
    if (url.protocol === "https:") return true;
    return !isProductionRuntime() && url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  } catch {
    return false;
  }
}

/**
 * Normalizes any accepted input form to the local "09XXXXXXXXX" format that
 * Melipayamak expects for the `to` field.
 */
export function toMelipayamakRecipient(phone: string): string {
  const cleaned = phone.replace(/[\s\-()]+/g, "");
  if (cleaned.startsWith("+98")) return `0${cleaned.slice(3)}`;
  if (cleaned.startsWith("0098")) return `0${cleaned.slice(4)}`;
  if (cleaned.startsWith("98") && cleaned.length === 12) return `0${cleaned.slice(2)}`;
  if (cleaned.startsWith("9") && cleaned.length === 10) return `0${cleaned}`;
  return cleaned;
}

/**
 * Melipayamak return values. `Value` holds either a recId (a unique number
 * longer than 15 digits = success) or one of the documented error codes.
 * See https://www.melipayamak.com/api/sendbybasenumber/
 */
const MELIPAYAMAK_ERRORS: Record<string, { message: string; errorCode: OtpErrorCode }> = {
  "-110": { message: "استفاده از ApiKey به جای رمز عبور الزامی است", errorCode: "provider_unavailable" },
  "-109": { message: "تنظیم IP مجاز برای استفاده از وب‌سرویس الزامی است", errorCode: "provider_unavailable" },
  "-108": { message: "IP سرور به دلیل تلاش‌های ناموفق مسدود شده است", errorCode: "provider_unavailable" },
  "-10": { message: "متغیرهای ارسالی نباید حاوی لینک باشند", errorCode: "provider_unavailable" },
  "-7": { message: "خطا در شماره فرستنده", errorCode: "provider_unavailable" },
  "-6": { message: "خطای داخلی سامانه پیامک", errorCode: "provider_unavailable" },
  "-5": { message: "متن ارسالی با متغیرهای الگو همخوانی ندارد", errorCode: "provider_unavailable" },
  "-4": { message: "کد الگو (bodyId) نامعتبر یا تأیید نشده است", errorCode: "provider_unavailable" },
  "-3": { message: "خط ارسالی در سامانه تعریف نشده است", errorCode: "provider_unavailable" },
  "-2": { message: "در هر درخواست تنها یک شماره موبایل مجاز است", errorCode: "invalid_phone" },
  "-1": { message: "دسترسی به این وب‌سرویس غیرفعال است", errorCode: "provider_unavailable" },
  "0": { message: "نام کاربری یا رمز عبور سامانه پیامک صحیح نیست", errorCode: "provider_unavailable" },
  "2": { message: "اعتبار پنل پیامک کافی نیست", errorCode: "provider_unavailable" },
  "6": { message: "سامانه پیامک در حال به‌روزرسانی است", errorCode: "provider_unavailable" },
  "7": { message: "متن پیامک حاوی کلمه فیلترشده است", errorCode: "provider_unavailable" },
  "10": { message: "کاربر سامانه پیامک فعال نیست", errorCode: "provider_unavailable" },
  "11": { message: "پیامک ارسال نشد", errorCode: "provider_unavailable" },
  "12": { message: "مدارک کاربر سامانه پیامک کامل نیست", errorCode: "provider_unavailable" },
  "16": { message: "شماره گیرنده یافت نشد", errorCode: "invalid_phone" },
  "17": { message: "متن پیامک خالی است", errorCode: "provider_unavailable" },
  "18": { message: "شماره گیرنده نامعتبر است", errorCode: "invalid_phone" },
  "19": { message: "از محدودیت ساعتی ارسال فراتر رفته‌اید", errorCode: "rate_limited" },
};

/** A recId (successful send) is a unique number longer than 15 digits. */
export function isMelipayamakSuccessValue(value: string): boolean {
  const trimmed = value.trim();
  return /^\d+$/.test(trimmed) && trimmed.length >= 15;
}

interface MelipayamakResponse {
  Value?: string | number;
  RetStatus?: number;
  StrRetStatus?: string;
  value?: string | number;
  retStatus?: number;
  strRetStatus?: string;
}

export class MelipayamakProvider implements OtpProvider {
  readonly name = "melipayamak";

  private username: string;
  private password: string;
  private patternId: number;
  private endpoint: string;

  constructor(opts?: {
    username?: string;
    password?: string;
    patternId?: number | string;
    endpoint?: string;
  }) {
    // SECURITY: credentials come ONLY from the environment — never hardcode
    // them in source.
    this.username = opts?.username || process.env.MELIPAYAMAK_USERNAME || "";
    this.password = opts?.password || process.env.MELIPAYAMAK_PASSWORD || "";
    this.patternId = Number(opts?.patternId ?? process.env.MELIPAYAMAK_PATTERN_ID ?? 0) || 0;
    this.endpoint = opts?.endpoint || process.env.MELIPAYAMAK_API_URL || MELIPAYAMAK_ENDPOINT;

    if (process.env.NODE_ENV === "production") {
      if (!this.username || !this.password) {
        console.warn("[melipayamak] MELIPAYAMAK_USERNAME/MELIPAYAMAK_PASSWORD are missing — real SMS delivery is disabled");
      } else if (!this.patternId) {
        console.warn("[melipayamak] MELIPAYAMAK_PATTERN_ID is missing — the pattern (bodyId) is required");
      }
    }
  }

  private get isConfigured(): boolean {
    return Boolean(this.username && this.password && this.patternId);
  }

  async sendOTP(phone: string, code: string, strictIdentityChange = false): Promise<OtpSendResult> {
    const cleanPhone = toMelipayamakRecipient(phone);

    // NOTE: the OTP challenge itself is persisted in PostgreSQL by the auth
    // route as an HMAC digest (never plaintext) — the single source of truth
    // that also works across serverless instances. The provider keeps NO
    // in-memory copy, otherwise a consumed code could be replayed.

    // Fail fast when unconfigured — no fake success anywhere, ever.
    if (!this.isConfigured) {
      console.error("[melipayamak] MELIPAYAMAK_USERNAME/MELIPAYAMAK_PASSWORD/MELIPAYAMAK_PATTERN_ID are not configured in this environment");
      return {
        success: false,
        message: "سرویس پیامک پیکربندی نشده است",
        errorCode: "provider_unavailable",
      };
    }

    const endpoint = strictIdentityChange ? MELIPAYAMAK_ENDPOINT : this.endpoint;
    if (!allowedEndpoint(endpoint)) {
      console.error("[melipayamak] unsafe SMS endpoint configuration");
      return { success: false, message: "سرویس پیامک پیکربندی نشده است", errorCode: "provider_unavailable" };
    }

    try {
      const res = await fetch(endpoint, {
        signal: AbortSignal.timeout(5000),
        // A 307/308 redirect would otherwise forward the OTP and credentials.
        redirect: "error",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          username: this.username,
          password: this.password,
          text: [code],
          to: cleanPhone,
          bodyId: this.patternId,
        }),
      });

      // HTTP-level failure — never throw, always normalize.
      if (!res.ok) {
        void res.body?.cancel().catch(() => undefined);
        console.error(`[melipayamak] send failed HTTP ${res.status}`);
        return {
          success: false,
          message: "سرویس پیامک در دسترس نیست",
          errorCode: "provider_unavailable",
        };
      }

      const payload = await res.text().catch(() => "");
      let data: MelipayamakResponse = {};
      try {
        data = payload ? (JSON.parse(payload) as MelipayamakResponse) : {};
      } catch {
        console.warn("[melipayamak] response was not JSON");
      }

      const value = String(data.Value ?? data.value ?? payload ?? "").trim();
      const retStatus = Number(data.RetStatus ?? data.retStatus ?? NaN);

      // Success: RetStatus === 1 and Value is a recId (> 15 digits).
      if (isMelipayamakSuccessValue(value) && (Number.isNaN(retStatus) || retStatus === 1)) {
        return {
          success: true,
          message: "کد تایید به شماره شما ارسال شد",
          referenceId: value,
          errorCode: "none",
        };
      }

      const known = MELIPAYAMAK_ERRORS[value];
      console.error("[melipayamak] send rejected", { classified: !!known });

      return {
        success: false,
        message: known?.message || "خطا در ارسال پیامک از طریق ملی‌پیامک",
        errorCode: known?.errorCode || "provider_unavailable",
      };
    } catch {
      // Network outage / DNS / abort — handled, never crashes the caller.
      console.error("[melipayamak] network error");
      return {
        success: false,
        message: "سرویس پیامک در دسترس نیست",
        errorCode: "provider_unavailable",
      };
    }
  }

  /**
   * Melipayamak does not verify codes itself — real OTP verification is done
   * against the PostgreSQL challenge in the auth route, which consumes the
   * code exactly once. No in-memory codes, no fixed/guessable code, no
   * phone-specific exception: every code is rejected here.
   */
  async verifyOTP(_phone: string, _code: string): Promise<OtpVerifyResult> {
    return {
      success: false,
      message: "کد تایید نامعتبر یا منقضی شده است",
      errorCode: "invalid_code",
    };
  }
}
