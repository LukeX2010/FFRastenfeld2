import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { LocalStore } from "../scripts/admin-local.mjs";
import { loadRegionalIncidents, loadWastlMap } from "../server/wastl.mjs";
import { createInfoscreenHandler, publicInfoscreen } from "../server/infoscreen.mjs";

test("today's events remain visible after their scheduled time and only past dates expire", () => {
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Vienna" }).format(new Date());
  const event = { id: "morning-event", kind: "event", title: "Heute", date: today, time: "00:01", location: "FF-Haus", details: "", visible: true };
  const result = publicInfoscreen({ archiveCount: 4, rotationSeconds: 12, entries: [
    event, { ...event, id: "past-event", date: "2000-01-01" },
    { ...event, id: "future-event", date: "2099-12-01" }, { ...event, id: "hidden-event", visible: false },
  ] });
  assert.deepEqual(result.entries.map(item => item.id), ["morning-event", "future-event"]);
});

test("the local preview uses current website data and preserves local publications with a colliding ID", async t => {
  const directory = await mkdtemp(join(tmpdir(), "ffr-preview-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = new LocalStore(directory);
  const path = "wwwroot/data/posts.json";
  const website = JSON.parse(await readFile(path, "utf8"));
  const newest = website.filter(post => post.Kategorie === "Einsätze").sort((a, b) => b.Datum.localeCompare(a.Datum))[0];
  const older = website.find(post => post.Id !== newest.Id);
  const trial = { ...newest, Slug: "lokaler-test", AdminDraftId: "local-publication", AdminPublicationHash: "local-hash" };
  const publicSnap = await store.snapshot();
  await store.commit(await store.snapshot(true), [{ path: "drafts/local-publication.json", content: JSON.stringify({ id: trial.AdminDraftId }) }]);
  await store.commit(publicSnap, [{ path, content: JSON.stringify([{ ...older, Titel: "Veraltete Kopie" }, trial]) }]);
  const result = await store.read(publicSnap, path);
  assert.deepEqual(result.find(post => post.Id === newest.Id), newest);
  assert.deepEqual(result.find(post => post.Id === older.Id), older);
  assert.notEqual(result.find(post => post.Slug === trial.Slug).Id, newest.Id);
  assert.equal(result.length, website.length + 1);
});

const row = (place, alarm, stamp, centre = "Alarmzentrale") =>
  `<tr><td class="ListeUngerade"></td><td>${centre}</td><td>${place}</td><td>${alarm}</td><td>${stamp}</td></tr>`;
const response = html => async () => new Response(`<table>${html}</table>`);

test("WASTL prioritizes nearby calls of every level, deduplicates and keeps the last 24 hours across midnight", async () => {
  const now = new Date("2026-11-20T22:50:00Z");
  const near = row("Gf&ouml;hl", "B2 Geb&auml;udebrand", "20.11.2026 21:01:43", "BAZ Krems/Donau");
  const html = [near,near,row("Rastenfeld","B3 Brand","19.11.2026 23:59:10"),
    row("Rastenfeld","U3 Übung","20.11.2026 12:00:00"),row("Rastenfeld","B1 Kleinbrand","20.11.2026 12:00:00"),
    ...["19", "20", "21", "22", "23"].map(hour => row("Wiener Neustadt", "T2 Menschenrettung", `20.11.2026 ${hour}:00:31`))].join("");
  const feed = await loadRegionalIncidents(response(html), now);
  assert.equal(feed.date, "2026-11-20");
  assert.equal(feed.items.length, 8);
  assert.deepEqual(feed.items.slice(0, 3).map(item => item.time), ["21:01", "12:00", "23:59"]);
  assert.deepEqual([feed.items[0].place, feed.items[0].title, feed.items[0].priority], ["Gföhl", "Gebäudebrand", true]);
  assert.equal(feed.items.filter(item => item.priority).length, 3);
  assert.deepEqual(feed.items.slice(3).map(item => item.time), ["23:00", "22:00", "21:00", "20:00", "19:00"]);
  const tomorrow = await loadRegionalIncidents(response(html), new Date("2026-11-20T23:00:01Z"));
  assert.equal(tomorrow.items.length, 7);
  assert.equal(tomorrow.items[0].date, "2026-11-20");
  assert.equal(tomorrow.date, "2026-11-21");
});

test("WASTL distinguishes a quiet day from unreadable HTML and decodes older pages", async () => {
  const now = new Date("2026-11-20T13:00:00Z");
  const sample = row("Zwettl-Niederösterreich", "B3 Gebäudebrand", "20.11.2026 09:01:03");
  const feed = await loadRegionalIncidents(async () => new Response(Buffer.from(sample, "latin1"), { headers: { "Content-Type": "text/html; charset=iso-8859-1" } }), now);
  assert.equal(feed.items[0].place, "Zwettl-Niederösterreich");
  assert.equal(feed.items[0].priority, true);
  assert.deepEqual((await loadRegionalIncidents(response(row("Krems", "U2 Übung", "20.11.2026 09:00:00")), now)).items, []);
  assert.equal((await loadRegionalIncidents(response(row("Rastenfeld", "T0 Hilfeleistung", "20.11.2026 09:00:00")), now)).items[0].priority, true);
  await assert.rejects(loadRegionalIncidents(response("<p>Wartung</p>"), now));
});

test("WASTL rejects future calls, excludes expired calls and handles the spring clock change", async () => {
  const html = [row("Rastenfeld", "B1 Brand", "28.03.2026 11:15:00"),
    row("Gföhl", "T1 Bergung", "28.03.2026 10:30:00"),
    row("Zwettl", "T2 Rettung", "29.03.2026 14:00:00")].join("");
  const feed = await loadRegionalIncidents(response(html), new Date("2026-03-29T10:00:00Z"));
  assert.deepEqual(feed.items.map(item => item.place), ["Rastenfeld"]);
});

test("the live map endpoint validates WASTL districts, caches data and recovers after a failed request", async () => {
  const data = { Bezirke: Array.from({ length: 24 }, (_, i) => ({ k: String(i).padStart(2, "0"), t: `BAZ ${i}`, z: i % 4, e: i, f: i + 1 })) };
  const parsed = await loadWastlMap(async () => Response.json(data));
  assert.equal(parsed.districts[3].level, 3);
  assert.equal(parsed.districts[3].incidents, 3);
  await assert.rejects(loadWastlMap(async () => Response.json({ Bezirke: [] })));
  let calls = 0;
  const handler = createInfoscreenHandler({}, { store: {}, fetch: async () => {
    if (++calls === 1) throw new Error("temporary outage");
    return Response.json(data);
  } });
  const request = new Request("https://example.test/api/infoscreen/map");
  assert.equal((await handler(request)).status, 503);
  assert.equal((await handler(request)).status, 200);
  assert.equal((await handler(request)).status, 200);
  assert.equal(calls, 2);
});
