const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = __dirname;
const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.K_SERVICE ? "0.0.0.0" : "127.0.0.1";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon"
};

const PUBLIC_FILES = new Set([
  "/index.html",
  "/sw.js",
  "/manifest.webmanifest",
  "/icon.svg",
  "/firebase-bundle.js",
  "/firebase-applet-config.json"
]);

const server = http.createServer((req, res) => {
  const urlPath = (req.url || "/").split("?")[0];

  if (urlPath === "/healthz") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  let safePath = urlPath === "/" ? "/index.html" : urlPath;
  if (!PUBLIC_FILES.has(safePath)) {
    if (path.extname(safePath) === "") {
      safePath = "/index.html";
    } else {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
  }

  const filePath = path.join(ROOT, safePath.slice(1));
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Forbidden");
    return;
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(err.code === "ENOENT" ? 404 : 500, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Error loading asset");
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const isFresh = safePath === "/index.html" || safePath === "/sw.js" || safePath === "/firebase-applet-config.json";
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": isFresh ? "no-cache" : "public, max-age=3600",
      "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Opener-Policy": "same-origin-allow-popups"
    });
    res.end(data);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`Sprint OS listening on http://localhost:${PORT}`);
});
