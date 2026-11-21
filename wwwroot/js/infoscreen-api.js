let resolvedOrigin;

export async function fetchInfoscreen(path, { signal } = {}) {
    if (!/^\/api\/infoscreen(?:\/|$)/.test(path)) throw new Error("Ungültiger Infoscreen-Endpunkt");
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) && location.protocol === "http:" && location.port !== "5051";
    const candidates = resolvedOrigin ? [resolvedOrigin] : local
        ? [location.origin, "http://127.0.0.1:5051"] : [location.origin];
    for (const origin of candidates) {
        const response = await fetch(origin + path, { signal: signal ?? AbortSignal.timeout(12000) });
        const json = response.headers.get("content-type")?.includes("application/json");
        if (!json && local && origin === location.origin && candidates.length > 1) continue;
        if (!response.ok || !json) throw new Error("Infoscreen-Daten nicht erreichbar");
        const data = await response.json();
        resolvedOrigin = origin;
        return data;
    }
    throw new Error("Keine Infoscreen-API erreichbar");
}
