import { createHmac } from "node:crypto";

export const SYNTHETIC_PAYOUT_SCOPE = {
  sourceId: "sandbox-fixture", debitAccountScope: "synthetic-single-debit-account", currency: "TOMAN",
} as const;

// Deliberately fixture-only. A production adapter must use a managed secret,
// specific scope, a reviewed normalizer and no raw financial data in logs.
export function syntheticDestinationToken(destination: string) {
  if (!/^IR0{18}[0-9]{6}$/.test(destination)) throw new Error("SYNTHETIC_DESTINATION_REQUIRED");
  return createHmac("sha256", "karixo-disposable-payout-evidence-fixture-not-a-production-key")
    .update("payout-destination:v1\0sandbox-fixture\0synthetic-single-debit-account\0").update(destination).digest("hex");
}
