import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createLocalInfoscreenServer } from "../scripts/infoscreen-local.mjs";

let serial = 0;
async function client(host, fetcher, action) {
  const previousFetch = globalThis.fetch;
  const previousLocation = Object.getOwnPropertyDescriptor(globalThis, "location");
  Object.defineProperty(globalThis, "location", { configurable: true, value: new URL(host) });
  globalThis.fetch = fetcher;
  try {
    const api = await import(`../wwwroot/js/infoscreen-api.js?test=${serial++}`);
    await action(api.fetchInfoscreen);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousLocation) Object.defineProperty(globalThis, "location", previousLocation);
    else delete globalThis.location;
  }
}

test("standalone Blazor HTML fallback switches to the companion and remembers it", async () => {
  const calls = [];
  await client("http://localhost:5000", async url => {
    calls.push(url);
    return url.startsWith("http://localhost:5000") ? new Response("<!doctype html>", { headers: { "Content-Type": "text/html" } })
      : Response.json({ temperature: 4, code: 2, isDay: true });
  }, async load => {
    assert.equal((await load("/api/infoscreen/weather")).temperature, 4);
    await load("/api/infoscreen/map");
    assert.deepEqual(calls, ["http://localhost:5000/api/infoscreen/weather", "http://127.0.0.1:5051/api/infoscreen/weather", "http://127.0.0.1:5051/api/infoscreen/map"]);
  });
});

test("published sites never access a local API, even if their endpoint returns HTML", async () => {
  const calls = [];
  await client("https://fire.example", async url => {
    calls.push(url);
    return new Response("<!doctype html>", { headers: { "Content-Type": "text/html" } });
  }, async load => {
    await assert.rejects(load("/api/infoscreen/map"));
    assert.deepEqual(calls, ["https://fire.example/api/infoscreen/map"]);
    await assert.rejects(load("https://other.example/data"));
    assert.equal(calls.length, 1);
  });
});

test("a real JSON API outage does not silently switch data sources", async () => {
  const calls = [];
  await client("http://localhost:5050", async url => {
    calls.push(url);
    return Response.json({ message: "Outage" }, { status: 503 });
  }, async load => {
    await assert.rejects(load("/api/infoscreen/map"));
    assert.equal(calls.length, 1);
  });
});

test("the local companion serves real provider data, permits loopback origins and rejects remote origins and mutations", async t => {
  const server = createLocalInfoscreenServer({
    store: { snapshot: async () => ({}), read: async () => ({ archiveCount: 4, rotationSeconds: 12, entries: [] }) },
    fetch: async () => Response.json({ current: { temperature_2m: -3.4, weather_code: 73, is_day: 0 } }),
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  const url = `http://127.0.0.1:${server.address().port}`;
  const response = await fetch(url + "/api/infoscreen/weather", { headers: { Origin: "http://localhost:5000" } });
  assert.equal(response.headers.get("access-control-allow-origin"), "http://localhost:5000");
  assert.deepEqual(await response.json(), { temperature: -3.4, code: 73, isDay: false });
  const preflight = await fetch(url + "/api/infoscreen/map", { method: "OPTIONS", headers: { Origin: "http://127.0.0.1:5000" } });
  assert.equal(preflight.status, 204);
  assert.equal((await fetch(url + "/api/infoscreen", { headers: { Origin: "https://remote.example" } })).status, 403);
  assert.equal((await fetch(url + "/api/infoscreen", { headers: { Origin: "http://localhost.evil.example" } })).status, 403);
  assert.equal((await fetch(url + "/api/infoscreen", { method: "POST" })).status, 405);
  assert.equal((await fetch(url + "/api/admin/settings")).status, 404);
});
