import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, cp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { execFile } from "node:child_process";

test("production SEO keeps infoscreens reachable and excludes internal views from the sitemap", async t => {
  const directory = await mkdtemp(join(tmpdir(), "ffr-seo-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await Promise.all([cp("wwwroot/css", join(directory, "css"), { recursive: true }), cp("wwwroot/js", join(directory, "js"), { recursive: true }), mkdir(join(directory, "data"))]);
  const post = { Id: 1, Slug: "seo-test-einsatz", Titel: "Einsatz für den SEO-Test", Kategorie: "Einsätze", Datum: "2026-11-21T12:00:00", Kurztext: "Einsatzbericht aus Rastenfeld.", Volltext: "Veröffentlichter Bericht.", Bilder: [], Emoji: "keinbild" };
  await writeFile(join(directory, "data/posts.json"), JSON.stringify([post]));
  await writeFile(join(directory, "appsettings.json"), JSON.stringify({ WebsiteData: { PostsUrl: "data/posts.json" } }));
  await promisify(execFile)(process.execPath, ["scripts/build-seo.mjs", directory]);
  const [redirects, sitemap, catalog] = await Promise.all([readFile(join(directory, "_redirects"), "utf8"), readFile(join(directory, "sitemap.xml"), "utf8"), readFile(join(directory, "_seo/routes.json"), "utf8").then(JSON.parse)]);
  for (const path of ["/infoscreen", "/Infoscreen/V2", "/infoscreen/v2"]) {
    assert.ok(redirects.includes(`${path} /_seo/pages${path}.html 200`));
    const html = await readFile(join(directory, `_seo/pages${path}.html`), "utf8");
    assert.match(html, /name="robots" content="noindex"/);
    assert.equal(catalog.routes[path].noindex, true);
    assert.equal(sitemap.includes(path), false);
  }
  assert.match(sitemap, /https:\/\/ffrastenfeld.at\/einsaetze\/seo-test-einsatz/);
  assert.equal(sitemap.includes("undefined"), false);
  assert.equal(sitemap.includes("/admin"), false);
  assert.match(redirects, /\/api\/infoscreen \/.netlify\/functions\/infoscreen 200/);
  assert.equal(redirects.includes("/* /index.html 200"), false);
});
