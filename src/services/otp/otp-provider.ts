// ─── KARIXO OTP PROVIDER INTERFACE ─────────────────────────────────────────
// Integration seam for the SMS/OTP provider. Auth code must NEVER call a
// provider directly — it goes through the OTP service, which delegates to
// Melipayamak (the single configured provider).
//
// Security: this is a TEST DOUBLE only, injected explicitly via
// otpService.setProviderForTesting(). It issues random codes with expiry and
// accepts exactly the code that was issued — never a fixed/guessable one and
// never a phone-specific exception.

import { maskMobile } from "./otp-phone";

export type OtpErrorCode =
  | "none"
  | "provider_unavailable"
  | "provider_timeout"
  | "invalid_phone"
  | "rate_limited"
  | "invalid_code"
  | "expired_code"
  | "unknown";

export interface OtpSendResult {
  success: boolean;
  message: string;
  referenceId?: string;
  errorCode?: OtpErrorCode;
}

export interface OtpVerifyResult {
  success: boolean;
  message: string;
  errorCode?: OtpErrorCode;
}

export interface OtpProvider {
  readonly name: string;
  sendOTP(phone: string, code: string): Promise<OtpSendResult>;
  verifyOTP(phone: string, code: string): Promise<OtpVerifyResult>;
}

/**
 * Mock provider — TEST DOUBLE ONLY.
 *
 * It is never selected from the environment (Melipayamak is the single real
 * provider); tests inject it explicitly via otpService.setProviderForTesting().
 * Behaviour:
 * - only the issued code is accepted (real OTP flow), with 2-minute expiry
 * - no fixed/guessable code and no phone-specific exception
 */
export class MockOtpProvider implements OtpProvider {
  readonly name = "mock";

  private issuedCodes = new Map<string, { code: string; expiresAt: number }>();
  failNextSend = false;
  timeoutNextSend = false;

  /**
   * Test seam: return the code the mock just issued for a phone, or null.
   * Isolated tests use this instead of any fixed/echoed code. Never called
   * from operational code.
   */
  getIssuedCode(phone: string): string | null {
    const cleaned = phone.replace(/[\s\-()]+/g, "");
    return this.issuedCodes.get(cleaned)?.code ?? null;
  }

  async sendOTP(phone: string, code: string): Promise<OtpSendResult> {
    if (this.timeoutNextSend) {
      this.timeoutNextSend = false;
      throw new Error("mock-otp: simulated provider timeout");
    }
    if (this.failNextSend) {
      this.failNextSend = false;
      return {
        success: false,
        message: "سرویس پیامک در دسترس نیست",
        errorCode: "provider_unavailable",
      };
    }
    // Persist issued code with 2 minute expiry
    this.issuedCodes.set(phone, { code, expiresAt: Date.now() + 2 * 60 * 1000 });
    // Only log in development, never in production
    if (process.env.NODE_ENV !== "production") {
      console.info(`[mock-otp] OTP issued for ${maskMobile(phone)}`);
    }
    return {
      success: true,
      message: "کد تایید به شماره شما ارسال شد",
      referenceId: `mock_${Date.now()}`,
      errorCode: "none",
    };
  }

  async verifyOTP(phone: string, code: string): Promise<OtpVerifyResult> {
    const cleaned = phone.replace(/[\s\-()]+/g, "");
    const now = Date.now();

    // Real OTP flow: only the issued code is accepted

    const issued = this.issuedCodes.get(cleaned);
    if (issued) {
      if (issued.expiresAt < now) {
        this.issuedCodes.delete(cleaned);
        return {
          success: false,
          message: "کد تایید منقضی شده است",
          errorCode: "expired_code",
        };
      }
      if (issued.code === code) {
        this.issuedCodes.delete(cleaned);
        return { success: true, message: "کد تایید معتبر است", errorCode: "none" };
      }
    }

    return {
      success: false,
      message: "کد تایید نامعتبر یا منقضی شده است",
      errorCode: "invalid_code",
    };
  }
}
