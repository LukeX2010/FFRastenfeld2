import http from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { createInfoscreenHandler } from "../server/infoscreen.mjs";
import { LocalStore } from "./admin-local.mjs";

// Read-only companion for the standalone Blazor DevServer, which has no API routes.
// It uses the same providers and local calendar as the full preview and production.
export function createLocalInfoscreenServer(dependencies = {}) {
  const handler = createInfoscreenHandler({}, { store: new LocalStore(), ...dependencies });
  return http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    const headers = { "Cache-Control": "no-store", "Vary": "Origin", "X-Content-Type-Options": "nosniff" };
    if (origin) {
      if (!/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(origin)) {
        res.writeHead(403, headers); res.end(); return;
      }
      headers["Access-Control-Allow-Origin"] = origin;
      headers["Access-Control-Allow-Methods"] = "GET, OPTIONS";
      headers["Access-Control-Allow-Private-Network"] = "true";
    }
    if (req.method === "OPTIONS") { res.writeHead(204, headers); res.end(); return; }
    if (req.method !== "GET") { res.writeHead(405, { ...headers, Allow: "GET, OPTIONS" }); res.end(); return; }
    if (req.url === "/health") {
      res.writeHead(200, { ...headers, "Content-Type": "application/json" });
      res.end(JSON.stringify({ service: "ffr-infoscreen" })); return;
    }
    try {
      const response = await handler(new Request(new URL(req.url, "http://127.0.0.1")));
      res.writeHead(response.status, { ...Object.fromEntries(response.headers), ...headers });
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      res.writeHead(503, { ...headers, "Content-Type": "application/json" });
      res.end(JSON.stringify({ message: "Infoscreen-Daten derzeit nicht verfügbar." }));
    }
  });
}

const port = 5051;
async function healthy() {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(500) });
    return response.ok && (await response.json()).service === "ffr-infoscreen";
  } catch { return false; }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--ensure")) {
    if (!await healthy()) {
      const child = spawn(process.execPath, [fileURLToPath(import.meta.url)], {
        cwd: fileURLToPath(new URL("..", import.meta.url)), detached: true, stdio: "ignore", windowsHide: true,
      });
      child.unref();
      for (let attempt = 0; attempt < 10 && !await healthy(); attempt++)
        await new Promise(resolve => setTimeout(resolve, 200));
      if (!await healthy()) throw new Error("Lokale Infoscreen-API auf Port 5051 konnte nicht gestartet werden.");
    }
    console.log("Infoscreen-API: http://127.0.0.1:5051");
  } else {
    createLocalInfoscreenServer().listen(port, "127.0.0.1", () => console.log(`Infoscreen-API auf Port ${port}`));
  }
}
