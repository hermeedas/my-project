// ─── ISOLATED SYNTHETIC OTP FIXTURES (test-only, never operational) ─────────
// Synthetic OTP flow for test suites. The mock provider is injected in-process
// and issues real random codes with expiry; tests read the issued code from
// the mock rather than from any fixed, echoed or hard-coded value. No fixed
// OTPs, no dev-login routes, no synthetic phones that exist in any deployed
// environment — each suite generates its own synthetic phone and cleans up
// exactly the rows it created.

import { randomInt } from "node:crypto";
import { otpService } from "@/services/otp/otp-service";
import { MockOtpProvider } from "@/services/otp/otp-provider";

/**
 * Inject a synthetic mock OTP provider and return a code-reader.
 * The caller is responsible for always restoring the real provider:
 *
 *   const { mock, getCode } = injectSyntheticOtp();
 *   try { ... await requestOtp(...); const code = getCode(phone); ... }
 *   finally { restoreSyntheticOtp(mock); }
 */
export function injectSyntheticOtp(): { mock: MockOtpProvider; getCode: (phone: string) => string } {
  const mock = new MockOtpProvider();
  otpService.setProviderForTesting(mock);
  return {
    mock,
    getCode: (phone: string) => {
      const code = mock.getIssuedCode(phone);
      if (!code) throw new Error(`no synthetic OTP was issued for ${phone}`);
      return code;
    },
  };
}

export function restoreSyntheticOtp(_mock: MockOtpProvider): void {
  otpService.setProviderForTesting(null);
}

/** Generate a unique Iranian-format synthetic phone (09 + 9 digits) per call. */
export function syntheticPhone(prefix = "0936"): string {
  return `${prefix}${String(randomInt(0, 10_000_000)).padStart(7, "0")}`;
}
