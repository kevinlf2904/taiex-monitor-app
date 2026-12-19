import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(fileURLToPath(new URL("../", import.meta.url)));
export const DEFAULT_HOST = process.env.HOST || "127.0.0.1";
const PORT = process.env.PORT || 3000;
const PROXY_TARGET = (process.env.API_HOST || "").trim();
const MAX_BODY_BYTES = Math.floor(4.5 * 1024 * 1024);
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json"
};

function parseQuery(searchParams, route) {
  const query = { route };
  for (const [k, v] of searchParams.entries()) {
    if (k === "route") continue;
    if (Object.hasOwn(query, k)) {
      query[k] = Array.isArray(query[k]) ? [...query[k], v] : [query[k], v];
    } else {
      query[k] = v;
    }
  }
  return query;
}

async function readRawBody(req, maxBodyBytes = MAX_BODY_BYTES) {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return undefined;
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBodyBytes) {
      const err = new Error("Payload too large");
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  if (!chunks.length) return undefined;
  return Buffer.concat(chunks);
}

async function readBody(req, maxBodyBytes = MAX_BODY_BYTES) {
  const ct = String(req.headers["content-type"] || "").toLowerCase();
  if (ct.includes("multipart/form-data")) {
    const err = new Error("multipart/form-data is not supported in local dev server");
    err.statusCode = 415;
    throw err;
  }
  const buf = await readRawBody(req, maxBodyBytes);
  if (!buf) return undefined;
  const raw = buf.toString("utf8");
  if (ct.includes("application/json")) return JSON.parse(raw);
  if (ct.includes("application/x-www-form-urlencoded")) {
    const params = new URLSearchParams(raw);
    const out = {};
    for (const [k, v] of params.entries()) {
      if (Object.hasOwn(out, k)) {
        out[k] = Array.isArray(out[k]) ? [...out[k], v] : [out[k], v];
      } else {
        out[k] = v;
      }
    }
    return out;
  }
  return raw;
}

function enhanceRes(res) {
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (data) => {
    if (!res.getHeader("content-type")) {
      res.setHeader("Content-Type", "application/json; charset=utf-8");
    }
    res.end(JSON.stringify(data));
    return res;
  };
  res.send = (data) => {
    if (data === undefined || data === null) {
      res.end();
    } else if (Buffer.isBuffer(data) || data instanceof Uint8Array) {
      res.end(data);
    } else if (typeof data === "object") {
      if (!res.getHeader("content-type")) {
        res.setHeader("Content-Type", "application/json; charset=utf-8");
      }
      res.end(JSON.stringify(data));
    } else {
      if (!res.getHeader("content-type")) {
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
      }
      res.end(String(data));
    }
    return res;
  };
  return res;
}

async function handleLocalApi(req, res, urlObj, { maxBodyBytes = MAX_BODY_BYTES, apiHandler } = {}) {
  enhanceRes(res);
  let route;
  try {
    route = decodeURIComponent(urlObj.pathname.slice("/api/".length)).replace(/\/+$/, "");
  } catch {
    return res.status(400).json({ ok: false, error: "Invalid URL encoding" });
  }
  if (!route || route.includes("/")) {
    return res.status(404).json({ ok: false, error: "Not found" });
  }
  req.query = parseQuery(urlObj.searchParams, route);
  try {
    req.body = await readBody(req, maxBodyBytes);
  } catch (e) {
    if (e?.statusCode === 413) {
      return res.status(413).json({ ok: false, error: "Payload too large" });
    }
    if (e?.statusCode === 415) {
      return res.status(415).json({ ok: false, error: e.message });
    }
    return res.status(400).json({ ok: false, error: "Invalid request body" });
  }
  try {
    const handler = apiHandler || (await import("../api/[route].js")).default;
    await handler(req, res);
  } catch (e) {
    console.error("[local-api]", e);
    if (!res.headersSent) {
      res.status(500).json({ ok: false, error: "Internal server error" });
    }
  }
}

export function createDevServer({
  host = DEFAULT_HOST,
  port = PORT,
  proxyTarget = PROXY_TARGET,
  maxBodyBytes = MAX_BODY_BYTES,
  apiHandler
} = {}) {
  return http.createServer(async (req, res) => {
    let urlObj;
    try {
      urlObj = new URL(req.url || "/", `http://${host}:${port}`);
    } catch {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("400 Bad Request");
      return;
    }

    if (urlObj.pathname.startsWith("/api/")) {
      if (proxyTarget) {
        let targetUrl;
        try {
          targetUrl = new URL(req.url || "/", proxyTarget);
        } catch {
          res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ ok: false, error: "Invalid request URL" }));
          return;
        }
        let rawBody;
        try {
          rawBody = await readRawBody(req, maxBodyBytes);
        } catch (e) {
          if (e?.statusCode === 413) {
            res.writeHead(413, { "content-type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
          res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ ok: false, error: "Invalid request body" }));
          return;
        }
        try {
          const headers = {
            "user-agent": req.headers["user-agent"] || "Mozilla/5.0",
            "accept": req.headers["accept"] || "*/*"
          };
          if (req.headers["content-type"]) {
            headers["content-type"] = req.headers["content-type"];
          }
          // 用戶端世代標頭（learner/core.js 自動帶）要轉給正式站，否則高頻路由會被 clientGate 當成舊分頁擋下
          if (req.headers["x-kl-client"]) {
            headers["x-kl-client"] = req.headers["x-kl-client"];
          }
          const upstream = await fetch(targetUrl.href, {
            method: req.method,
            headers,
            body: rawBody
          });
          res.writeHead(upstream.status, {
            "content-type": upstream.headers.get("content-type") || "application/json; charset=utf-8",
            "access-control-allow-origin": "*"
          });
          const buf = Buffer.from(await upstream.arrayBuffer());
          res.end(buf);
        } catch (e) {
          console.error("[api-proxy]", e);
          res.writeHead(502, { "content-type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ ok: false, error: "API proxy error" }));
        }
        return;
      }
      await handleLocalApi(req, res, urlObj, { maxBodyBytes, apiHandler });
      return;
    }

    let u;
    try {
      u = decodeURIComponent(urlObj.pathname);
    } catch {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("400 Bad Request");
      return;
    }
    if (u.includes("\0")) {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("400 Bad Request");
      return;
    }
    if (u === "/" || u === "") u = "/learner/";
    if (u.endsWith("/")) u += "index.html";
    const f = path.resolve(ROOT, "." + (u.startsWith("/") ? u : "/" + u));
    if (f !== ROOT && !f.startsWith(ROOT + path.sep)) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("403 Forbidden");
      return;
    }
    try {
      const data = await readFile(f);
      res.writeHead(200, {
        "Content-Type": TYPES[path.extname(f)] || "application/octet-stream",
        "Cache-Control": "no-cache"
      });
      res.end(data);
    } catch {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("404 Not Found");
    }
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const server = createDevServer();
  server.listen(PORT, DEFAULT_HOST, () => {
    const modeMsg = PROXY_TARGET
      ? `已自動轉發 /api/* ➔ ${PROXY_TARGET}`
      : `本機直接執行 api/[route].js（設定 API_HOST 環境變數可切換為轉發模式）`;
    console.log(`\n🚀 本地即時預覽伺服器已啟動！`);
    console.log(`👉 首頁： http://${DEFAULT_HOST}:${PORT}/learner/`);
    console.log(`👉 看盤： http://${DEFAULT_HOST}:${PORT}/learner/watch.html`);
    console.log(`👉 存股： http://${DEFAULT_HOST}:${PORT}/learner/savings.html\n`);
    console.log(modeMsg);
    console.log(`修改程式碼後存檔，在瀏覽器按 F5 即可即時預覽！按 Ctrl + C 可停止。\n`);
  });
}
