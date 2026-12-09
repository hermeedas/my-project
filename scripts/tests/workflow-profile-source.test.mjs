import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { readWorkflowProfiles } from "../workflow-profile-source.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
test("canonical profiles supply valid default mode and matching booking type", () => {
  const profiles = readWorkflowProfiles(root);
  assert.ok(profiles.length > 0);
  for (const profile of profiles) {
    assert.ok(profile.allowedBookingModes.includes(profile.bookingMode), profile.slug);
    const bookingType = profile.bookingMode === "direct_booking" ? "direct" :
      profile.bookingMode === "disabled" ? "no_booking" : "approval_required";
    assert.equal(profile.bookingType, bookingType, profile.slug);
  }
});
