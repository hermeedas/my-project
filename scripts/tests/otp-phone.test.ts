import assert from "node:assert/strict";
import test from "node:test";
import { maskMobile, normalizeIranianMobile } from "../../src/services/otp/otp-phone";

test("Iranian mobiles normalize Persian, Arabic and ASCII digits to one canonical identity", () => {
  for (const value of ["09123456789", "۰۹۱۲۳۴۵۶۷۸۹", "٠٩١٢٣٤٥٦٧٨٩", "+۹۸ (۹۱۲) ۳۴۵-۶۷۸۹", "00989123456789", "9123456789"]) {
    assert.equal(normalizeIranianMobile(value), "09123456789");
  }
  assert.equal(maskMobile("۰۹۱۲۳۴۵۶۷۸۹"), "0912***89");
  for (const bad of ["", "۰۹۱۲۳۴۵۶۷۸", "۰۹۱۲۳۴۵۶۷۸۹x", "+۱۹۸۹۱۲۳۴۵۶۷۸۹"]) {
    assert.equal(normalizeIranianMobile(bad), null);
  }
});
