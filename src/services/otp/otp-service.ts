// ─── KARIXO OTP SERVICE — MELIPAYAMAK (SINGLE PROVIDER) ───────────────────
// Single entry point for OTP. Auth code must NEVER call a provider directly.
//
// There is exactly ONE SMS provider in this platform: Melipayamak (ملی‌پیامک)
//   POST https://rest.payamak-panel.com/api/SendSMS/BaseServiceNumber
//   env: MELIPAYAMAK_USERNAME, MELIPAYAMAK_PASSWORD, MELIPAYAMAK_PATTERN_ID
// No other gateway (FarazSMS/IPPanel, SMS.ir, …) exists any more, so the
// platform can never pick the "wrong" provider by accident.
//
// Hardening: timeout 5s, retry 2 for transient failures, error normalization.
// MockOtpProvider is a TEST DOUBLE only — it is injected explicitly through
// setProviderForTesting() and is never selected from the environment.

import type { OtpProvider, OtpSendResult, OtpVerifyResult, OtpErrorCode } from "./otp-provider";
import { MelipayamakProvider } from "./melipayamak-provider";

const OTP_TIMEOUT = 5000;
const OTP_RETRIES = 2;

/**
 * Resolves the active OTP provider.
 *
 * Melipayamak is the only environment-selected SMS provider. A mock may only
 * be injected directly by an in-process test, never enabled by an environment
 * flag. The isolated browser harness instead points the real adapter at a
 * private loopback SMS fixture.
 *
 * Without credentials the provider returns a normalized `provider_unavailable`
 * error and never pretends to have sent an SMS.
 */
function resolveProvider(): OtpProvider {
  const configured = (process.env.OTP_PROVIDER || "").toLowerCase().trim();
  if (!["", "melipayamak", "meli", "payamak"].includes(configured)) {
    console.warn(
      `[otp] OTP_PROVIDER="${configured}" is not supported — Melipayamak is the only SMS provider; using it.`
    );
  }

  return new MelipayamakProvider({
    username: process.env.MELIPAYAMAK_USERNAME,
    password: process.env.MELIPAYAMAK_PASSWORD,
    patternId: process.env.MELIPAYAMAK_PATTERN_ID,
  });
}

function toErrorCode(err: unknown): OtpErrorCode {
  if (err instanceof Error && /timeout|abort/i.test(err.message)) return "provider_timeout";
  return "unknown";
}

class OtpService {
  private provider: OtpProvider | null = null;

  private getProvider(): OtpProvider {
    if (!this.provider) this.provider = resolveProvider();
    return this.provider;
  }

  private async withTimeout<T>(fn: () => Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`provider_timeout after ${OTP_TIMEOUT}ms`)), OTP_TIMEOUT);
    });
    try {
      return await Promise.race([fn(), timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async sendOTP(phone: string, code: string): Promise<OtpSendResult> {
    let lastError: OtpSendResult | null = null;
    for (let attempt = 0; attempt <= OTP_RETRIES; attempt++) {
      try {
        const result = await this.withTimeout(() => this.getProvider().sendOTP(phone, code));
        if (result.success) return result;
        lastError = result;
        if (result.errorCode !== "provider_unavailable") return result;
      } catch (err) {
        lastError = {
          success: false,
          message: "سرویس پیامک در دسترس نیست",
          errorCode: toErrorCode(err),
        };
      }
    }
    return (
      lastError ?? {
        success: false,
        message: "سرویس پیامک در دسترس نیست",
        errorCode: "provider_unavailable" as OtpErrorCode,
      }
    );
  }

  async verifyOTP(phone: string, code: string): Promise<OtpVerifyResult> {
    try {
      return await this.withTimeout(() => this.getProvider().verifyOTP(phone, code));
    } catch (err) {
      return {
        success: false,
        message: "سرویس پیامک در دسترس نیست",
        errorCode: toErrorCode(err),
      };
    }
  }

  /** Test seam: inject a fake provider, pass null to restore the real one. */
  setProviderForTesting(p: OtpProvider | null) {
    this.provider = p;
  }

  get melipayamakProvider(): MelipayamakProvider | null {
    const p = this.getProvider();
    return p instanceof MelipayamakProvider ? (p as MelipayamakProvider) : null;
  }

  /** Name of the currently active provider (always "melipayamak" in runtime). */
  get activeProviderName(): string {
    return this.getProvider().name;
  }
}

export const otpService = new OtpService();
export type { OtpProvider, OtpSendResult, OtpVerifyResult, OtpErrorCode };
