import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PORT = process.env.PORT || 3000;
const PROXY_TARGET = (process.env.API_HOST || "").trim();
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

async function readBody(req) {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return undefined;
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return undefined;
  const raw = Buffer.concat(chunks).toString("utf8");
  const ct = String(req.headers["content-type"] || "").toLowerCase();
  if (ct.includes("application/json")) return JSON.parse(raw);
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

async function handleLocalApi(req, res, urlObj) {
  const route = decodeURIComponent(urlObj.pathname.slice("/api/".length)).replace(/\/+$/, "");
  enhanceRes(res);
  if (!route || route.includes("/")) {
    return res.status(404).json({ ok: false, error: `沒有 /api/${route} 這個服務` });
  }
  req.query = parseQuery(urlObj.searchParams, route);
  try {
    req.body = await readBody(req);
  } catch (e) {
    return res.status(400).json({ ok: false, error: "Invalid JSON body: " + (e?.message || String(e)) });
  }
  try {
    const { default: apiHandler } = await import("../api/[route].js");
    await apiHandler(req, res);
  } catch (e) {
    if (!res.headersSent) {
      res.status(500).json({ ok: false, error: "Local API error: " + (e?.message || String(e)) });
    }
  }
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url, `http://localhost:${PORT}`);

  if (urlObj.pathname.startsWith("/api/")) {
    if (PROXY_TARGET) {
      const targetUrl = new URL(req.url, PROXY_TARGET);
      try {
        const upstream = await fetch(targetUrl.href, {
          method: req.method,
          headers: {
            "user-agent": req.headers["user-agent"] || "Mozilla/5.0",
            "accept": req.headers["accept"] || "*/*"
          }
        });
        res.writeHead(upstream.status, {
          "content-type": upstream.headers.get("content-type") || "application/json; charset=utf-8",
          "access-control-allow-origin": "*"
        });
        const buf = Buffer.from(await upstream.arrayBuffer());
        res.end(buf);
      } catch (e) {
        res.writeHead(502, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: "API Proxy error: " + e.message }));
      }
      return;
    }
    await handleLocalApi(req, res, urlObj);
    return;
  }

  let u = decodeURIComponent(urlObj.pathname);
  if (u === "/" || u === "") u = "/learner/";
  if (u.endsWith("/")) u += "index.html";
  const f = path.join(ROOT, u);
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

server.listen(PORT, () => {
  const modeMsg = PROXY_TARGET
    ? `已自動轉發 /api/* ➔ ${PROXY_TARGET}`
    : `本機直接執行 api/[route].js（設定 API_HOST 環境變數可切換為轉發模式）`;
  console.log(`\n🚀 本地即時預覽伺服器已啟動！`);
  console.log(`👉 首頁： http://localhost:${PORT}/learner/`);
  console.log(`👉 看盤： http://localhost:${PORT}/learner/watch.html`);
  console.log(`👉 存股： http://localhost:${PORT}/learner/savings.html\n`);
  console.log(modeMsg);
  console.log(`修改程式碼後存檔，在瀏覽器按 F5 即可即時預覽！按 Ctrl + C 可停止。\n`);
});
