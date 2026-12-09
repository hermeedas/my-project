// ─── KARIXO BANK SERVICE ───────────────────────────────────────────────────
// The ONLY entry point for bank-account verification. Routes never touch a
// bank provider directly. Environment-driven selection (BANK_PROVIDER),
// mirroring OTP / payment / storage provider seams.

import type { BankProvider, BankAccountInput, BankVerificationResult } from "./bank-provider";
import { FailClosedBankProvider, MockBankProvider } from "./bank-provider";
import { isProductionRuntime } from "@/core/dev/devMode";

const BANK_TIMEOUT_MS = 10000;

function resolveProvider(): BankProvider {
  const configured = (process.env.BANK_PROVIDER || "").toLowerCase();
  if (configured === "mock" || configured === "") {
    // A format-only mock must never approve a payout destination in production.
    return isProductionRuntime() ? new FailClosedBankProvider() : new MockBankProvider();
  }
  // No real bank-ownership provider is currently implemented. Unknown or
  // unsupported configuration therefore fails closed rather than falling back.
  return new FailClosedBankProvider();
}

class BankService {
  private provider: BankProvider | null = null;

  private getProvider(): BankProvider {
    if (!this.provider) this.provider = resolveProvider();
    return this.provider;
  }

  async verifyAccount(input: BankAccountInput): Promise<BankVerificationResult> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<BankVerificationResult>((resolve) => {
      timer = setTimeout(
        () => resolve({ verified: false, unavailable: true, message: "سرویس تایید بانک در دسترس نیست" }),
        BANK_TIMEOUT_MS
      );
    });
    try {
      return await Promise.race([this.getProvider().verifyAccount(input), timeout]);
    } catch {
      return { verified: false, unavailable: true, message: "سرویس تایید بانک در دسترس نیست" };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}

export const bankService = new BankService();
