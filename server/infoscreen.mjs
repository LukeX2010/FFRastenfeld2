import { randomUUID } from "node:crypto";
import { ApiError, GitStore } from "./github.mjs";
import { loadRegionalIncidents, loadWastlMap } from "./wastl.mjs";

export const infoscreenPath = "infoscreen.json";
export const emptyInfoscreen = {
  revision: "",
  archiveCount: 4,
  rotationSeconds: 12,
  entries: [],
};

const validDate = value => typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString().slice(0, 10) === value;
const viennaDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Vienna" });

function check(condition, message) {
  if (!condition) throw new ApiError(400, message);
}

function readText(value, limit) {
  check(typeof value === "string" && value.trim().length <= limit, "Ein Textfeld ist zu lang oder ungültig.");
  return value.trim();
}

export function validateInfoscreen(value) {
  check([3, 4].includes(value?.archiveCount), "Wähle 3 oder 4 ältere Einsätze.");
  check(Number.isInteger(value.rotationSeconds) && value.rotationSeconds >= 8 && value.rotationSeconds <= 60,
    "Das Wechselintervall muss zwischen 8 und 60 Sekunden liegen.");
  check(Array.isArray(value.entries) && value.entries.length <= 150, "Maximal 150 Termine und Hinweise sind möglich.");

  const ids = new Set();
  const entries = value.entries.map(entry => {
    check(entry && typeof entry.id === "string" && /^[\w-]{12,80}$/.test(entry.id) && !ids.has(entry.id),
      "Ungültiger oder doppelter Eintrag.");
    ids.add(entry.id);
    check(["event", "notice"].includes(entry.kind) && typeof entry.visible === "boolean", "Ungültiger Eintragstyp.");
    const title = readText(entry.title, 100);
    const location = readText(entry.location, 100);
    const details = readText(entry.details, 160);
    check(title, "Gib einen Titel ein.");
    check(validDate(entry.date), "Gib ein gültiges Datum ein.");
    if (entry.kind === "notice") {
      check(validDate(entry.until) && entry.until >= entry.date, "Das Ende des Hinweises muss am oder nach dem Startdatum liegen.");
      return { id: entry.id, kind: entry.kind, title, date: entry.date, until: entry.until, details, location: "", time: "", visible: entry.visible };
    }
    check(entry.time === "" || /^([01]\d|2[0-3]):[0-5]\d$/.test(entry.time), "Gib eine gültige Uhrzeit ein.");
    return { id: entry.id, kind: entry.kind, title, date: entry.date, time: entry.time, location, details, until: "", visible: entry.visible };
  });

  return { revision: randomUUID(), entries, archiveCount: value.archiveCount, rotationSeconds: value.rotationSeconds };
}

export async function readInfoscreen(store, snapshot) {
  return await store.read(snapshot, infoscreenPath, true) ?? emptyInfoscreen;
}

export function publicInfoscreen(settings) {
  const today = viennaDate.format(new Date());
  return {
    archiveCount: settings.archiveCount,
    rotationSeconds: settings.rotationSeconds,
    entries: settings.entries.filter(entry => entry.visible === true && (
      entry.kind === "event" ? entry.date >= today : entry.date <= today && entry.until >= today
    ))
      .map(({ id, kind, title, date, until, time, location, details }) =>
        ({ id, kind, title, date, until: until || null, time, location, details })),
  };
}

const weatherUrl = "https://api.open-meteo.com/v1/forecast?latitude=48.574&longitude=15.331&current=temperature_2m,weather_code,is_day&forecast_days=1";

function cache(seconds, load) {
  let value, expires = 0, pending;
  return async () => {
    if (Date.now() < expires) return value;
    pending ??= load().then(result => {
      value = result;
      expires = Date.now() + seconds * 1000;
      return result;
    }).finally(() => { pending = undefined; });
    return pending;
  };
}

export function createInfoscreenHandler(env, dependencies = {}) {
  const store = dependencies.store ?? new GitStore(env);
  const fetcher = dependencies.fetch ?? fetch;
  // Coalesce concurrent reads, but never retain a stale calendar after an editor saved it.
  const content = cache(0, async () => publicInfoscreen(typeof store.readCurrentPrivate === "function"
    ? await store.readCurrentPrivate(infoscreenPath, true) ?? emptyInfoscreen
    : await readInfoscreen(store, await store.snapshot(true))));
  const regional = cache(60, () => loadRegionalIncidents(fetcher));
  const map = cache(60, () => loadWastlMap(fetcher));
  const weather = cache(600, async () => {
    const response = await fetcher(weatherUrl, { signal: AbortSignal.timeout(7000) });
    if (!response.ok) throw new Error("Wetterquelle nicht erreichbar.");
    const { current } = await response.json();
    if (!Number.isFinite(current?.temperature_2m) || !Number.isInteger(current.weather_code) || ![0, 1].includes(current.is_day))
      throw new Error("Ungültige Wetterdaten.");
    return { temperature: current.temperature_2m, code: current.weather_code, isDay: current.is_day === 1 };
  });

  return async request => {
    const pathname = new URL(request.url).pathname.replace(/^\/\.netlify\/functions\/infoscreen(?=\/|$)/, "/api/infoscreen");
    const isWeather = pathname === "/api/infoscreen/weather";
    const isRegional = pathname === "/api/infoscreen/region";
    const isMap = pathname === "/api/infoscreen/map";
    const isContent = pathname === "/api/infoscreen";
    if (request.method !== "GET" || (!isWeather && !isContent && !isRegional && !isMap))
      return new Response(null, { status: 404 });
    try {
      const result = await (isWeather ? weather() : isRegional ? regional() : isMap ? map() : content());
      return Response.json(result, {
        headers: {
          "Cache-Control": isContent ? "no-store" : "public, max-age=0, must-revalidate",
          "Netlify-CDN-Cache-Control": isContent ? "no-store" : `public, max-age=${isWeather ? 600 : 60}, durable`,
        },
      });
    } catch {
      return Response.json({ message: isWeather ? "Wetter derzeit nicht verfügbar." : "Infoscreen-Daten derzeit nicht verfügbar." },
        { status: 503, headers: { "Cache-Control": "no-store" } });
    }
  };
}
