import { fetchInfoscreen } from "./infoscreen-api.js";

(() => {
    const canvas = document.getElementById("map");
    const fallback = document.getElementById("fallback");
    const status = document.getElementById("status");
    const time = new Intl.DateTimeFormat("de-AT", { timeZone: "Europe/Vienna", hour: "2-digit", minute: "2-digit" });
    let lastUpdate;
    let pending = false;

    function loadRenderer() {
        if (window.WastlMobile.DrawNoeBasic) return Promise.resolve();
        return new Promise((resolve, reject) => {
            const script = document.createElement("script");
            script.src = "https://infoscreen.florian10.info/ows/wastlmobileweb/wastl.noe-1.2.js";
            const timeout = setTimeout(() => finish(new Error("Karte nicht erreichbar")), 8000);
            function finish(error) {
                clearTimeout(timeout);
                script.remove();
                if (error || !window.WastlMobile.DrawNoeBasic) reject(error ?? new Error("Karte nicht verfügbar"));
                else resolve();
            }
            script.onload = () => finish();
            script.onerror = () => finish(new Error("Karte nicht erreichbar"));
            document.head.append(script);
        });
    }

    function draw(districts) {
        if (!window.WastlMobile.DrawNoeBasic) throw new Error("Kartendarstellung nicht geladen");
        const surface = document.createElement("canvas");
        surface.width = 1050;
        surface.height = 1000;
        const levels = Object.fromEntries(districts.map(district => [district.id, district.level]));
        window.WastlMobile.DrawNoeBasic(surface.getContext("2d"), levels);
        const context = canvas.getContext("2d");
        context.clearRect(0, 0, canvas.width, canvas.height);
        context.drawImage(surface, 24, 28, 1000, 920, 0, 0, 1000, 920);
        canvas.hidden = false;
        fallback.hidden = true;
        canvas.setAttribute("aria-label", `WASTL Warnstufenkarte. ${districts.map(d => `${d.name}: Stufe ${d.level}, ${d.incidents} Einsätze`).join(". ")}`);
    }

    async function refresh() {
        if (pending) return;
        pending = true;
        try {
            const data = await fetchInfoscreen("/api/infoscreen/map");
            await loadRenderer();
            draw(data.districts);
            lastUpdate = new Date(data.updatedAt);
            document.body.dataset.stale = "false";
            status.textContent = `WASTL · FF Krems · Stand ${time.format(lastUpdate)} Uhr`;
        } catch {
            document.body.dataset.stale = "true";
            status.textContent = lastUpdate
                ? `Letzter Stand ${time.format(lastUpdate)} Uhr · Verbindung wird wiederhergestellt`
                : "Übersichtskarte · Live-Daten derzeit nicht verfügbar";
        } finally {
            pending = false;
        }
    }
    void refresh();
    setInterval(refresh, 60000);
    window.addEventListener("online", refresh);
})();
