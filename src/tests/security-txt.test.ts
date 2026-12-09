import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("security.txt uses only the published support contact and a non-expired canonical record", () => {
  const value = readFileSync("public/.well-known/security.txt", "utf8");
  assert.match(value, /^Contact: mailto:support@karixo\.ir$/m);
  assert.match(value, /^Canonical: https:\/\/karixo\.ir\/\.well-known\/security\.txt$/m);
  assert.match(value, /^Expires: 2027-12-03T00:00:00\.000Z$/m);
  assert.match(value, /^Preferred-Languages: fa, en$/m);
  assert.doesNotMatch(value, /security@|example\.com/i);

  const contactPage = readFileSync("src/app/contact/page.tsx", "utf8");
  assert.match(contactPage, /support@karixo\.ir/);
});
