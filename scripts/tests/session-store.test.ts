import { strict as assert } from "node:assert";
import { test } from "node:test";
import { broadcastAuthChange, getSessionServerSnapshot, getSessionSnapshot, subscribeSession } from "../../src/core/session/sessionStore";

test("session snapshots tolerate blocked storage and track identity changes exactly once", () => {
  assert.deepEqual(getSessionSnapshot(), getSessionServerSnapshot());
  const browser = new EventTarget();
  let raw: string | null = null;
  let blocked = true;
  let reads = 0;
  Object.defineProperty(browser, "localStorage", {
    get() { if (blocked) throw new DOMException("Disabled", "SecurityError"); return { getItem: () => { reads++; return raw; } }; },
  });
  Object.defineProperty(globalThis, "window", { value: browser, configurable: true });
  const storage = (key: string | null) => browser.dispatchEvent(Object.assign(new Event("storage"), { key }));
  const observed: (string | undefined)[] = [];
  const unsub = () => {};
  let offA = unsub;
  let offB = unsub;
  try {
    assert.deepEqual(getSessionSnapshot(), { user: null, resolved: true });
    blocked = false;
    offA = subscribeSession(() => observed.push(getSessionSnapshot().user?.id));
    offB = subscribeSession(() => observed.push(getSessionSnapshot().user?.id));
    raw = '{"id":"client-1","role":"client","firstName":{"fixture":true}}';
    const before = reads;
    broadcastAuthChange();
    assert.equal(reads, before + 1);
    assert.deepEqual(observed, ["client-1", "client-1"]);
    assert.equal(getSessionSnapshot().user?.firstName, undefined);
    const same = getSessionSnapshot();
    storage("theme");
    broadcastAuthChange();
    assert.equal(getSessionSnapshot(), same);
    assert.equal(observed.length, 2);
    raw = '{"role":"constructor","id":"broken"}';
    storage("karixo_user");
    assert.equal(getSessionSnapshot().user, null);
    offA(); offB();
    raw = '{"role":"specialist","id":"new-tab"}';
    assert.equal(getSessionSnapshot().user?.id, "new-tab", "a later mount does not see the old cached identity");
    raw = null;
    offA = subscribeSession(() => {});
    storage(null);
    assert.equal(getSessionSnapshot().user, null);
  } finally {
    offA(); offB();
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("client logout waits for the acknowledgement and rejects errors and unrelated success pages", async (t) => {
  const { confirmBrowserLogout } = await import("../../src/components/auth/session");
  let response: Response | undefined;
  t.mock.method(globalThis, "fetch", async (path: string, init: RequestInit) => {
    assert.equal(path, "/api/auth/logout");
    assert.equal(init.method, "POST");
    assert.equal(init.redirect, "error");
    assert.ok(init.signal);
    if (!response) throw new Error("synthetic offline state");
    return response;
  });
  assert.equal(await confirmBrowserLogout(), false);
  response = Response.json({ error: "LOGOUT_UNCONFIRMED" }, { status: 503 });
  assert.equal(await confirmBrowserLogout(), false);
  response = new Response("<html>signed out?</html>");
  assert.equal(await confirmBrowserLogout(), false);
  response = Response.json({ success: true });
  assert.equal(await confirmBrowserLogout(), true);
});
