import assert from "node:assert/strict";
import test from "node:test";
import { SYNTHETIC_REFUND_SCOPE, reviewRefundEvidence, type RefundEvidenceCase, type RefundEvidenceStatement } from "../../src/core/finance/refund-evidence-review";

const captured = "capture-opaque-1";
const providerRefund = "refund-opaque-1";
const recorded: RefundEvidenceCase = { correlationId: "aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa", stage: "recorded",
  captureRef: captured, refundRef: providerRefund, earliestAtMs: 100, recordedAtMs: 250, amountMinor: 17_021n };
const processing: RefundEvidenceCase = { correlationId: "bbbbbbbb-0000-4000-8000-bbbbbbbbbbbb", stage: "processing",
  captureRef: "capture-opaque-2", earliestAtMs: 190, amountMinor: 17_021n };
const canonical = { correlationId: recorded.correlationId, captureRef: captured, refundRef: providerRefund,
  amountMinor: 17_021n, occurredAtMs: 200, status: "completed" as const };
const second = { ...canonical, correlationId: processing.correlationId, captureRef: processing.captureRef, refundRef: "refund-opaque-2" };
const batch = (rows: RefundEvidenceStatement["rows"]): RefundEvidenceStatement => ({ ...SYNTHETIC_REFUND_SCOPE, fromMs: 50, untilMs: 500, rows });
const classify = (rows: RefundEvidenceStatement["rows"], subject: RefundEvidenceCase = recorded) => reviewRefundEvidence([subject], batch(rows)).rows[0].finding;

test("exact synthetic rows classify recorded and in-flight outcomes without authority or identifiers", () => {
  const report = reviewRefundEvidence([processing, recorded], batch([canonical, { ...second, correlationId: second.correlationId.toUpperCase() }]));
  assert.equal(report.evidenceStatus, "not_authenticated");
  assert.equal(report.actionAuthorized, false);
  assert.deepEqual(report.rows, [{ slot: 0, finding: "processing_match_candidate" }, { slot: 1, finding: "recorded_match_candidate" }]);
  for (const hidden of [captured, providerRefund, recorded.correlationId, "17021"]) assert.ok(!JSON.stringify(report).includes(hidden));
});

test("no fallback by amount or parent capture; wrong refs, timing and non-final states remain distinct", () => {
  assert.equal(classify([second]), "statement_missing");
  assert.equal(reviewRefundEvidence([recorded], batch([second])).outOfCohortRows, 1);
  assert.equal(classify([{ ...canonical, captureRef: "elsewhere" }]), "capture_reference_mismatch");
  assert.equal(classify([{ ...canonical, refundRef: "another" }]), "refund_reference_mismatch");
  assert.equal(classify([{ ...canonical, amountMinor: 17_020n }]), "amount_mismatch");
  assert.equal(classify([{ ...second, occurredAtMs: 189 }], processing), "event_too_early");
  for (const status of ["pending", "rejected", "reversed"] as const) assert.equal(classify([{ ...canonical, status }]), `provider_${status}`);
});

test("duplicate refund ref and conflicting correlation block candidates, even across cohort boundary", () => {
  assert.equal(classify([canonical, { ...canonical, refundRef: "new-ref" }]), "ambiguous_reference");
  assert.equal(classify([canonical, { ...second, refundRef: providerRefund }]), "ambiguous_reference");
  assert.equal(classify([{ ...second, refundRef: providerRefund }]), "ambiguous_reference");
  assert.equal(classify([canonical, { ...second, captureRef: captured }]), "ambiguous_reference");
  assert.equal(reviewRefundEvidence([recorded, processing], batch([{ ...second, refundRef: providerRefund }])).rows[1].finding, "ambiguous_reference");
  assert.throws(() => reviewRefundEvidence([recorded, { ...recorded, correlationId: recorded.correlationId.toUpperCase() }], batch([canonical])), /REFUND_EVIDENCE_CASES_INVALID/);
});

test("scope, half-open UTC window, formats and bounds fail closed", () => {
  assert.throws(() => reviewRefundEvidence([recorded], { ...batch([canonical]), currency: "IRR" as "TOMAN" }), /REFUND_EVIDENCE_SCOPE_INVALID/);
  assert.throws(() => reviewRefundEvidence([recorded], { ...batch([canonical]), accountScope: "wrong" as typeof SYNTHETIC_REFUND_SCOPE.accountScope }), /REFUND_EVIDENCE_SCOPE_INVALID/);
  assert.throws(() => reviewRefundEvidence([recorded], batch(Array(5_001).fill(canonical))), /REFUND_EVIDENCE_SCOPE_INVALID/);
  for (const row of [{ ...canonical, occurredAtMs: 500 }, { ...canonical, occurredAtMs: 49 }, { ...canonical, refundRef: captured },
    { ...canonical, amountMinor: 1_000_000_001n }, { ...canonical, captureRef: " white-space " }, { ...canonical, correlationId: "unknown" }]) {
    assert.throws(() => reviewRefundEvidence([recorded], batch([row])), /REFUND_EVIDENCE_ROW_INVALID/);
  }
  assert.throws(() => reviewRefundEvidence([{ ...recorded, recordedAtMs: 500 }], batch([canonical])), /REFUND_EVIDENCE_CASE_INVALID/);
});
