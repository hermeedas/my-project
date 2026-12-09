import assert from "node:assert/strict";
import test from "node:test";
import { hasConfiguredScanner, uploadScanPolicy } from "@/services/storage/upload-scan";

test("upload scanning is required by default", () => {
  assert.equal(uploadScanPolicy({}), "require");
  assert.equal(uploadScanPolicy({ KARIXO_UPLOAD_SCAN_POLICY: "true" }), "require");
  assert.equal(uploadScanPolicy({ KARIXO_UPLOAD_SCAN_POLICY: "allow" }), "require");
});

test("the explicit opt-out only applies when no scanner is enrolled", () => {
  assert.equal(uploadScanPolicy({ KARIXO_UPLOAD_SCAN_POLICY: "allow-unscanned" }), "allow-unscanned");
  assert.equal(uploadScanPolicy({ KARIXO_UPLOAD_SCAN_POLICY: " ALLOW-UNSCANNED " }), "allow-unscanned");
  assert.equal(
    uploadScanPolicy({ KARIXO_UPLOAD_SCAN_POLICY: "allow-unscanned", KARIXO_CLAMD_HOST: "clamd.internal" }),
    "require"
  );
});

test("blank hosts are not enrolled; malformed non-empty hosts still fail closed", () => {
  assert.equal(hasConfiguredScanner({ KARIXO_CLAMD_HOST: "   " }), false);
  assert.equal(
    uploadScanPolicy({ KARIXO_CLAMD_HOST: "   ", KARIXO_UPLOAD_SCAN_POLICY: "allow-unscanned" }),
    "allow-unscanned"
  );
  assert.equal(
    uploadScanPolicy({ KARIXO_CLAMD_HOST: "not a host", KARIXO_UPLOAD_SCAN_POLICY: "allow-unscanned" }),
    "require"
  );
});
