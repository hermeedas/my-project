import { strict as assert } from "node:assert";
import { test } from "node:test";
import { decodeChatCursor } from "../../src/core/chat-cursor";

test("inbox cursor preserves microseconds and validates bounds", () => {
  const at = "2026-11-18T23:10:11.123456Z";
  assert.deepEqual(decodeChatCursor(`${at}|thread_1`), { at, id: "thread_1" });
  for (const input of [at, `${at}|`, `${at}|\0`, `${at}|${"x".repeat(256)}`, "2026-02-31T23:10:11.123456Z|id", "2026-11-18T23:59:60.123456Z|id"]) {
    assert.equal(decodeChatCursor(input), null);
  }
});
