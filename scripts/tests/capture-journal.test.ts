import assert from "node:assert/strict";
import test from "node:test";
import { allocateCapture, captureShadowEnabled } from "../../src/services/finance/capture-shadow-journal";
import { compareCaptureEvidence, type CaptureEvidenceBatch } from "../../src/core/finance/capture-reconciliation";

const quote = {
  principal: 10_000n, customerFee: "500.00", specialistFee: "1000.00",
  quotedPlatformFee: "1500.00", quotedSpecialistPayable: "9000.00", verifiedGross: 10_500n,
};

test("capture allocation uses only integral, internally consistent quote amounts", () => {
  assert.deepEqual(allocateCapture(quote), { gross: 10_500n, specialistPayable: 9_000n, platformFee: 1_500n });
  assert.deepEqual(allocateCapture({ principal: 1n, customerFee: "0", specialistFee: "0", quotedPlatformFee: "0", quotedSpecialistPayable: "1", verifiedGross: 1n }),
    { gross: 1n, specialistPayable: 1n, platformFee: 0n });
  for (const override of [{ verifiedGross: 10_000n }, { quotedPlatformFee: "500" }, { quotedSpecialistPayable: "1" },
    { customerFee: "500.01" }, { specialistFee: "11000" }]) assert.throws(() => allocateCapture({ ...quote, ...override }));
});

test("shadow cannot be activated for live providers, production or preview builds", () => {
  const env: Record<string, string | undefined> = process.env;
  const names = ["NODE_ENV", "CONTEXT", "KARIXO_TEST_CAPTURE_JOURNAL"] as const;
  const originals = names.map((key) => env[key]);
  try {
    delete env.CONTEXT;
    env.KARIXO_TEST_CAPTURE_JOURNAL = "true";
    env.NODE_ENV = "production";
    assert.equal(captureShadowEnabled("mock"), false);
    env.CONTEXT = "deploy-preview";
    assert.equal(captureShadowEnabled("mock"), false);
    env.NODE_ENV = "test";
    assert.equal(captureShadowEnabled("mock"), true);
    assert.equal(captureShadowEnabled("zibal"), false);
    assert.equal(captureShadowEnabled("zarinpal"), false);
    env.CONTEXT = "production";
    assert.equal(captureShadowEnabled("mock"), false);
  } finally {
    names.forEach((key, i) => originals[i] === undefined ? delete env[key] : (env[key] = originals[i]));
  }
});

const batch: CaptureEvidenceBatch = { provider: "zibal", accountScope: "synthetic", currency: "TOMAN", fromMs: 100, untilMs: 200, rows: [] };
const row = (providerRef: string, grossMinor = 100n, occurredAtMs = 100) => ({ providerRef, grossMinor, occurredAtMs });

test("independent inputs show missing, mismatched and duplicate gross captures without mutation", () => {
  const internal = Object.freeze([row("matched"), row("diff"), row("not-on-statement"), row("ambiguous"), row("ambiguous")]);
  const statement = Object.freeze([row("matched"), row("diff", 90n), row("not-in-app"), row("ambiguous"), row("ambiguous")]);
  const result = compareCaptureEvidence({ ...batch, rows: internal }, { ...batch, rows: statement });
  assert.equal(result.matched, 1);
  assert.deepEqual(result.discrepancies.map(({ code }) => code).sort(),
    ["gross_mismatch", "missing_internal", "missing_statement", "duplicate_internal", "duplicate_statement"].sort());
});

test("invalid window, amount or scope cannot be reported as matched", () => {
  for (const input of [{ ...batch, rows: [row("outside", 100n, 200)] }, { ...batch, rows: [row("zero", 0n)] },
    { ...batch, accountScope: "different" }, { ...batch, provider: "zarinpal" as const }, { ...batch, fromMs: 101 }]) {
    assert.throws(() => compareCaptureEvidence(batch, input));
  }
});
