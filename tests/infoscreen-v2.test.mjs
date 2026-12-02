import test from "node:test";
import assert from "node:assert/strict";
import { initialize } from "../wwwroot/js/infoscreen-v2.js";

function environment() {
  const calls = [];
  const document = new EventTarget();
  const window = new EventTarget();
  document.visibilityState = "visible";
  const navigator = { onLine: true };
  const originals = new Map();
  for (const [name, value] of Object.entries({ document, window, navigator })) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value, configurable: true });
  }
  const dotnet = { invokeMethodAsync: async (...args) => { calls.push(args); } };
  const root = { querySelector: () => null };
  function key(value, { matches = [], ...options } = {}) {
    const event = new Event("keydown", { cancelable: true });
    Object.defineProperties(event, {
      key: { value }, target: { value: { closest: selector => matches.some(match => selector.includes(match)) } },
      ...Object.fromEntries(Object.entries(options).map(([key, value]) => [key, { value }]))
    });
    document.dispatchEvent(event);
    return event;
  }
  return {
    document, window, navigator, dotnet, root, calls, key,
    restore() {
      for (const [name, descriptor] of originals) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else delete globalThis[name];
      }
    }
  };
}

test("infoscreen shortcuts preserve native controls and stop after leaving the page", async () => {
  const env = environment();
  try {
    const controller = initialize(env.root, env.dotnet);
    env.calls.length = 0;
    assert.equal(env.key("F").defaultPrevented, true);
    env.key("ArrowRight");
    env.key(" ");
    assert.deepEqual(env.calls, [["HandleKey", "f"], ["HandleKey", "ArrowRight"], ["HandleKey", " "]]);
    env.calls.length = 0;
    assert.equal(env.key("ArrowDown").defaultPrevented, true);
    assert.equal(env.key("ArrowUp").defaultPrevented, true);
    assert.deepEqual(env.calls, [["HandleKey", "ArrowDown"], ["HandleKey", "ArrowUp"]]);
    env.calls.length = 0;
    assert.equal(env.key("ArrowDown", { matches: [".v2-calendar"] }).defaultPrevented, false);
    assert.equal(env.key(" ", { matches: ["button"] }).defaultPrevented, false);
    env.key("f", { matches: ["input"] });
    env.key("f", { ctrlKey: true });
    env.key("x");
    assert.deepEqual(env.calls, []);
    await controller.dispose();
    env.key("f");
    env.window.dispatchEvent(new Event("online"));
    assert.deepEqual(env.calls, []);
  } finally { env.restore(); }
});

test("dialog keyboard focus wraps in both directions and returns to its trigger", async () => {
  const env = environment();
  try {
    const trigger = { isConnected: true, focus() { env.document.activeElement = this; } };
    const first = { focus() { env.document.activeElement = this; } };
    const last = { focus() { env.document.activeElement = this; } };
    const dialog = { querySelectorAll: () => [first, last], focus() { env.document.activeElement = this; } };
    env.root.querySelector = () => dialog;
    env.document.activeElement = trigger;
    const controller = initialize(env.root, env.dotnet);
    controller.focusDialog(dialog);
    assert.equal(env.document.activeElement, dialog);
    assert.equal(env.key("ArrowDown").defaultPrevented, false);
    assert.equal(env.key("Tab", { shiftKey: true }).defaultPrevented, true);
    assert.equal(env.document.activeElement, last);
    env.key("Tab");
    assert.equal(env.document.activeElement, first);
    controller.restoreFocus();
    assert.equal(env.document.activeElement, trigger);
    await controller.dispose();
  } finally { env.restore(); }
});

test("connection recovery refreshes data, while hidden tabs do not trigger refreshes", async () => {
  const env = environment();
  try {
    const controller = initialize(env.root, env.dotnet);
    env.calls.length = 0;
    env.window.dispatchEvent(new Event("offline"));
    env.window.dispatchEvent(new Event("online"));
    assert.deepEqual(env.calls, [["SetOnline", false], ["SetOnline", true], ["RefreshNow"]]);
    env.calls.length = 0;
    env.document.visibilityState = "hidden";
    env.document.dispatchEvent(new Event("visibilitychange"));
    await Promise.resolve();
    assert.deepEqual(env.calls, []);
    env.document.visibilityState = "visible";
    env.document.dispatchEvent(new Event("visibilitychange"));
    await Promise.resolve();
    assert.deepEqual(env.calls, [["RefreshNow"]]);
    await controller.dispose();
  } finally { env.restore(); }
});

test("a wake lock granted after navigation is released immediately", async () => {
  const env = environment();
  try {
    let grant;
    let releases = 0;
    env.navigator.wakeLock = { request: () => new Promise(resolve => { grant = resolve; }) };
    const controller = initialize(env.root, env.dotnet);
    await controller.dispose();
    grant({ release: async () => { releases++; } });
    await Promise.resolve();
    assert.equal(releases, 1);
  } finally { env.restore(); }
});
