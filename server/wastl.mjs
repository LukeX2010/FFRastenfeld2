const historyUrl = "https://www.feuerwehr-krems.at/CodePages/Wastl/WastlMain/Land_EinsatzHistorie.asp";
const viennaDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Vienna" });
const viennaTime = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Vienna", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });

function eventTime(date, time, now) {
  const clock = time.length === 5 ? `${time}:00` : time;
  const wall = Date.parse(`${date}T${clock}Z`);
  // Vienna can be UTC+1 or UTC+2. Verify both against the actual zone rules.
  return [wall - 3600000, wall - 7200000].filter(value => value <= now.getTime() &&
    viennaDate.format(value) === date && viennaTime.format(value) === clock).sort((a, b) => b - a)[0];
}

// Municipalities with a polygon centroid within about 25 km of Rastenfeld.
// Boundaries: Statistik Austria / Flooh Perlot, CC BY 4.0, 2021 simplified-99.9
// https://github.com/ginseng666/GeoJSON-TopoJSON-Austria
function placeKey(value) {
  return value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replaceAll("ß", "ss")
    .replace(/([aou])e/g, "$1").replace(/\bsankt\b/g, "st").replace(/[^a-z0-9]/g, "");
}
const nearby = new Set([
  "Albrechtsberg an der Großen Krems", "Allentsteig", "Altenburg", "Bad Traunstein",
  "Brunn an der Wild", "Droß", "Dürnstein", "Echsenbach", "Gars am Kamp", "Gföhl",
  "Göpfritz an der Wild", "Grafenschlag", "Großgöttfritz", "Irnfritz-Messern",
  "Jaidhof", "Kirchberg am Walde", "Kirchschlag", "Kottes-Purk", "Krumau am Kamp",
  "Lengenfeld", "Lichtenau im Waldviertel", "Mühldorf", "Ottenschlag", "Pölla",
  "Rappottenstein", "Rastenfeld", "Röhrenbach", "Rossatz-Arnsdorf", "Sallingberg",
  "Schönbach", "Schwarzenau", "Schweiggers", "Senftenberg", "Spitz", "St. Bernhard-Frauenhofen",
  "St. Leonhard am Hornerwald", "Stratzing", "Vitis", "Waldhausen", "Weinzierl am Walde",
  "Weißenkirchen in der Wachau", "Windigsteig", "Zwettl-Niederösterreich",
  // Short forms and localities used instead of the municipality name.
  "Zwettl", "Lichtenau", "Kottes", "Altpölla", "Neupölla", "Rastenberg", "Ottenstein",
  "Peygarten-Ottenstein", "Friedersbach", "Marbach im Felde", "Mottingeramt", "Niedergrünbach", "Sperkental",
].map(placeKey));
const entities = { amp: "&", nbsp: " ", quot: '"', apos: "'", lt: "<", gt: ">", auml: "ä", ouml: "ö", uuml: "ü", Auml: "Ä", Ouml: "Ö", Uuml: "Ü", szlig: "ß", ndash: "–" };
function cellText(html) {
  return html.replace(/<[^>]*>/g, " ").replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (match, entity) => {
    if (!entity.startsWith("#")) return entities[entity] ?? match;
    const code = entity[1].toLowerCase() === "x" ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return code <= 0x10ffff ? String.fromCodePoint(code) : "";
  }).replace(/\s+/g, " ").trim();
}

export async function loadRegionalIncidents(fetcher, now = new Date()) {
  const response = await fetcher(historyUrl, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error("WASTL nicht erreichbar.");
  const bytes = new Uint8Array(await response.arrayBuffer());
  const declared = (response.headers.get("content-type") || "").match(/charset=["']?([\w-]+)/i)?.[1]
    ?? new TextDecoder().decode(bytes.subarray(0, 1500)).match(/charset=["']?([\w-]+)/i)?.[1];
  let html;
  try { html = new TextDecoder(declared || "utf-8", { fatal: true }).decode(bytes); }
  catch { html = new TextDecoder("windows-1252").decode(bytes); }

  const date = viennaDate.format(now);
  const incidents = new Map();
  let readableRows = 0;
  for (const row of html.matchAll(/<tr\b[^>]*>([\s\S]*?)(?=<\/tr\s*>|<tr\b|<\/table)/gi)) {
    const fields = Array.from(row[1].matchAll(/<td\b[^>]*>([\s\S]*?)(?=<\/td\s*>|<td\b|$)/gi), match => cellText(match[1]));
    const [centre, place, alarm, timestamp] = fields.slice(-4);
    const stamp = timestamp?.match(/^(\d\d)\.(\d\d)\.(\d{4})\s+([\d:]{5,8})$/);
    if (!stamp || !place) continue;
    readableRows++;
    const eventDate = `${stamp[3]}-${stamp[2]}-${stamp[1]}`;
    const timestampMs = eventTime(eventDate, stamp[4], now);
    if (timestampMs === undefined || timestampMs < now.getTime() - 24 * 60 * 60 * 1000) continue;
    const parts = alarm.match(/^([BTSGW][0-5])\s+(.+)$/i);
    if (!parts) continue;
    const code = parts[1].toUpperCase(), title = parts[2];
    const id = [timestamp, place, code, title].join("|");
    incidents.set(id, { id, place, code, title, time: stamp[4].slice(0, 5), centre, date: eventDate,
      priority: nearby.has(placeKey(place)), sortTime: timestampMs });
  }
  if (!readableRows) throw new Error("WASTL-Tabelle nicht lesbar.");
  const items = [...incidents.values()].sort((a, b) => Number(b.priority) - Number(a.priority) || b.sortTime - a.sortTime)
    .slice(0, 12).map(({ sortTime, ...item }) => item);
  return { date, items };
}

export async function loadWastlMap(fetcher) {
  const response = await fetcher("https://infoscreen.florian10.info/OWS/wastlMobile/getMainData.ashx", { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error("WASTL-Karte nicht erreichbar.");
  const data = await response.json();
  if (!Array.isArray(data.Bezirke) || data.Bezirke.length < 20) throw new Error("Ungültige WASTL-Kartendaten.");
  const districts = data.Bezirke.map(({ k, t, z, e, f }) => {
    if (typeof k !== "string" || !/^(?:\d{2,3})?$/.test(k) || typeof t !== "string" ||
      !Number.isInteger(z) || z < 0 || z > 3 || !Number.isInteger(e) || e < 0 || !Number.isInteger(f) || f < 0)
      throw new Error("Ungültiger WASTL-Bezirk.");
    return { id: k, name: t, level: z, incidents: e, crews: f };
  });
  return { updatedAt: new Date().toISOString(), districts };
}
