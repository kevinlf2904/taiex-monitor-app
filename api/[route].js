// 單一入口：/api/quote、/api/kline… 都由這個 function 依網址分派到 api/_lib/ 裡的處理程式。
// Vercel 免費方案（Hobby）一次部署最多 12 個 serverless function，api/ 底下每個檔案各算一個；
// 收成一個入口後網址不變，之後新增功能也不會超過上限。api/_lib/ 以底線開頭，不會被當成 function。

import { singleFlightByKey } from "./_lib/_retry.js";
import { normalizeCdnCacheHeader, stripPublicCacheHeader, hasCdnBypassHeader, CDN_NO_STORE } from "./_lib/_cdn.js";

const ROUTES = {
  allk: () => import("./_lib/allk.js"),
  annual: () => import("./_lib/annual.js"),
  broker: () => import("./_lib/broker.js"),
  calendar: () => import("./_lib/calendar.js"),
  "chart-read": () => import("./_lib/chart-read.js"),
  chat: () => import("./_lib/chat.js"),
  company: () => import("./_lib/company.js"),
  confai: () => import("./_lib/confai.js"),
  daily: () => import("./_lib/daily.js"),
  etf: () => import("./_lib/etf.js"),
  flow: () => import("./_lib/flow.js"),
  futures: () => import("./_lib/futures.js"),
  global: () => import("./_lib/global.js"),
  hot: () => import("./_lib/hot.js"),
  mktstats: () => import("./_lib/mktstats.js"),
  import: () => import("./_lib/import.js"),
  intraday: () => import("./_lib/intraday.js"),
  kline: () => import("./_lib/kline.js"),
  macro: () => import("./_lib/macro.js"),
  market: () => import("./_lib/market.js"),
  news: () => import("./_lib/news.js"),
  oapi: () => import("./_lib/oapi.js"),
  quote: () => import("./_lib/quote.js"),
  screen: () => import("./_lib/screen.js"),
  stockinfo: () => import("./_lib/stockinfo.js"),
  status: () => import("./_lib/status.js"),
  sync: () => import("./_lib/sync.js"),
  podcast: () => import("./_lib/podcast.js"),
  poly: () => import("./_lib/poly.js"),
  stocks: () => import("./_lib/stocks.js"),
  symbol: () => import("./_lib/symbol.js"),
  tdcc: () => import("./_lib/tdcc.js"),
  tpexinsti: () => import("./_lib/tpexinsti.js"),
  usearn: () => import("./_lib/usearn.js"),
  usinfo: () => import("./_lib/usinfo.js"),
  usmarket: () => import("./_lib/usmarket.js"),
  warn: () => import("./_lib/warn.js"),
  yield: () => import("./_lib/yield.js"),
};
export const ROUTE_NAMES = Object.keys(ROUTES);
// GET 各服務實際會讀的查詢參數（SEC-03）。網址多帶其他參數（例如亂數）時 CDN 快取對不到，每次都會真的去打外部服務、耗掉額度：
// 轉回只留這些參數的標準網址（308）。處理程式新讀一個參數時，要一起加進這裡；讀參數只能寫 req.query.x、req.query?.x 或 const q = req.query 之後的 q.x（tests/unit.test.mjs 會比對，其他寫法會被測試擋下）。
export const GET_PARAMS = {
  allk: ["s"], annual: ["code", "rows"], broker: ["code", "days"], calendar: ["hol"], "chart-read": [], chat: [],
  company: ["code"], confai: ["code"], daily: ["date", "meta"], etf: ["code"], flow: ["code"],
  futures: ["bars", "before", "cid", "daily", "months"], global: [], hot: ["codes", "market", "type"], mktstats: [], import: [],
  intraday: ["before", "code", "spark", "src", "tf"], kline: ["adj", "before", "code", "months"], macro: [], market: [],
  news: ["code", "q"], oapi: ["code", "earn", "limit", "official", "p", "q", "src", "stock"], quote: ["code", "codes", "src"],
  screen: ["bw"], stockinfo: ["code"], status: ["bench", "key"], sync: ["date", "op"],
  podcast: ["act", "exp", "feed", "n", "name", "q", "tok", "yt", "yts"], poly: [], stocks: [], symbol: ["q"],
  tdcc: ["code", "from", "to"], tpexinsti: [], usearn: [], usinfo: ["code"], usmarket: [], warn: [], yield: ["code", "codes", "hist"],
};
// 有多餘參數就回標準網址，沒有就回 null：只留允許的參數與同一參數的每個值（照 req.query 物件的 key 順序重建；重複 key 已被合併成陣列，不保證和原網址的交錯順序相同，處理程式也只看物件取值，不影響結果）
export function canonUrl(name, query) {
  const ok = GET_PARAMS[name]; if (!ok) return null;
  const keys = Object.keys(query || {}); if (keys.every(k => ok.includes(k))) return null;
  const p = new URLSearchParams();
  for (const k of keys) if (ok.includes(k)) for (const v of [].concat(query[k])) p.append(k, String(v));
  const s = p.toString(); return `/api/${name}${s ? "?" + s : ""}`;
}
// 用戶端版本門檻（CPU 止血 P0-A）：高頻輪詢路由要求 X-KL-Client 標頭（learner/core.js 包 fetch 自動帶）。
// 沒帶或世代太舊的（已開著、換不到新程式的舊分頁）回「不是 JSON 的 404」：舊版 watch.html 的 getJ() 與 index.html 的 liveTick()
// 只有在回應不是 JSON 且 status 404 時才設 W.off／LIVE.off 停止輪詢；回 JSON 只會退避後繼續重試。
// 清單寫死（= SINGLE_FLIGHT_ROUTES 加 flow），低頻路由與 POST 的 AI 路由不擋。
export const CLIENT_GATE_ROUTES = new Set([
  "quote", "futures", "market", "hot", "intraday", "mktstats", "flow", "tpexinsti", "usmarket", "global", "screen",
]);
export const CLIENT_GATE_BODY = "這個分頁是舊版，請重新整理";
// 開關：只有 KL_CLIENT_GATE=0 關閉，沒設或其他值一律開啟。不看 VERCEL：那個系統變數要專案開「自動公開系統環境變數」才有，
// 靠它判斷的話正式站可能靜默不擋（#545 審查 P1）。要關門檻的單元測試自己設 KL_CLIENT_GATE=0。KL_CLIENT_MIN 是最低世代（預設 2）。
export function clientGateOn(env = process.env) {
  return String(env.KL_CLIENT_GATE ?? "").trim() !== "0";
}
// 要擋就回 true（已寫好回應），不擋回 false
export function clientGate(name, req, res, env = process.env) {
  if (!CLIENT_GATE_ROUTES.has(name) || !clientGateOn(env)) return false;
  const min = Number.parseInt(env.KL_CLIENT_MIN, 10), need = Number.isFinite(min) ? min : 2;
  const raw = headerVal(req?.headers, "x-kl-client"), gen = /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (gen >= need) return false;
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Cache-Control", CDN_NO_STORE);
  res.status(404);
  if (typeof res.send === "function") res.send(CLIENT_GATE_BODY); else res.end(CLIENT_GATE_BODY);
  return true;
}
const AI_ROUTES = new Set(["chat", "chart-read", "import", "podcast", "confai"]);
// 只允許無狀態、高頻公開資料的 GET 路由進入 single-flight；個人化、認證或低頻路由一律排除
export const SINGLE_FLIGHT_ROUTES = new Set([
  "quote", "futures", "market", "hot",
  "intraday", "mktstats", "usmarket", "global", "flow", "screen", "tpexinsti",
]);

function headerVal(headers, key) {
  if (!headers) return "";
  if (typeof headers.get === "function") return String(headers.get(key) || "").trim();
  const lk = key.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lk) return Array.isArray(v) ? String(v[0] || "").trim() : String(v ?? "").trim();
  }
  return "";
}

function normCodesParam(raw, upper = false) {
  const parts = [].concat(raw ?? []).flatMap(x => String(x ?? "").split(/[,\s]+/)).map(s => s.trim()).filter(Boolean);
  const out = [], seen = new Set();
  for (const s of parts) {
    const v = upper ? s.toUpperCase() : s;
    if (!seen.has(v)) { seen.add(v); out.push(v); }
  }
  return out.join(",");
}

// 產生 single-flight 用的標準化 key：參數排序、codes 保留原始順序去重（僅 quote 轉大寫），並納入請求來源隔離（Origin / Host）
export function flightKey(name, query, headers = {}) {
  const keys = Object.keys(query || {}).sort();
  const p = new URLSearchParams();
  for (const k of keys) {
    if (k === "codes") p.append(k, normCodesParam(query[k], name === "quote"));
    else for (const v of [].concat(query[k])) p.append(k, String(v));
  }
  const qs = p.toString();
  const origin = headerVal(headers, "origin").toLowerCase();
  const host = headerVal(headers, "host").toLowerCase();
  const scope = [host && `host=${host}`, origin && `origin=${origin}`].filter(Boolean).join("&");
  const base = `${name}${qs ? `?${qs}` : ""}`;
  return scope ? `${base}#${scope}` : base;
}

export function canSingleFlight(name, req) {
  if (req?.method !== "GET") return false;
  if (!SINGLE_FLIGHT_ROUTES.has(name)) return false;
  const h = req?.headers;
  if (headerVal(h, "authorization") || headerVal(h, "cookie") || headerVal(h, "x-api-key")) return false;
  return true;
}

function createCaptureRes() {
  let statusCode = 200, kind = "end", payload, ended = false;
  const headers = new Map();
  const cap = {
    get statusCode() { return statusCode; },
    set statusCode(code) { statusCode = code; },
    get headersSent() { return ended; },
    setHeader(k, v) { headers.set(String(k).toLowerCase(), [String(k), v]); return cap; },
    getHeader(k) { return headers.get(String(k).toLowerCase())?.[1]; },
    removeHeader(k) { headers.delete(String(k).toLowerCase()); return cap; },
    status(code) { statusCode = code; return cap; },
    json(body) { kind = "json"; payload = body; ended = true; return cap; },
    send(body) { kind = "send"; payload = body; ended = true; return cap; },
    end(body) { kind = "end"; payload = body; ended = true; return cap; },
    snapshot() { return { statusCode, headers: [...headers.values()], kind, payload }; },
  };
  return cap;
}

function isErrorSnap(snap) {
  return snap.statusCode >= 400 || (snap.kind === "json" && snap.payload && typeof snap.payload === "object" && snap.payload.ok === false);
}

function replayCaptured(res, snap) {
  const bypass = hasCdnBypassHeader(snap.headers);
  const errResp = isErrorSnap(snap);
  let hasCacheControl = false;
  for (const [k, v] of snap.headers) {
    const lk = k.toLowerCase();
    if (lk === "cache-control") {
      hasCacheControl = true;
      if (errResp) {
        res.setHeader(k, CDN_NO_STORE);
      } else if (snap.statusCode === 200 && !bypass) {
        res.setHeader(k, normalizeCdnCacheHeader(v));
      } else if (bypass) {
        const stripped = stripPublicCacheHeader(v);
        if (stripped) res.setHeader(k, stripped);
      } else {
        res.setHeader(k, v);
      }
    } else {
      res.setHeader(k, v);
    }
  }
  if (errResp && !hasCacheControl) {
    res.setHeader("Cache-Control", CDN_NO_STORE);
  }
  const r = res.status(snap.statusCode);
  if (snap.kind === "json") return r.json(snap.payload);
  if (snap.kind === "send") return r.send(snap.payload);
  return snap.payload !== undefined ? r.end(snap.payload) : r.end();
}

const runInFlight = singleFlightByKey(async (_key, mod, req) => {
  const cap = createCaptureRes();
  await mod.default(req, cap);
  return cap.snapshot();
});

// 問 AI（對話、讀圖）可能要幾十秒；其他服務幾秒內就回應。
// 只有這個入口檔的 config 會生效（api/_lib/ 裡的檔案不是 function，寫 config 沒有作用）；請求內容的上限是平台的 4.5MB，各處理程式自己再檢查大小
export const config = { maxDuration: 60 };
// Vercel 的 Node 執行環境解析網址時用到 url.parse()，每個執行個體都會印一次 DEP0169 警告、被記成錯誤日誌，把真正的錯誤淹沒：只濾掉這一個警告
const emitWarning = process.emitWarning;
process.emitWarning = function (w, ...a) { const code = typeof a[0] === "object" ? a[0]?.code : a[1]; if (code === "DEP0169") return; return emitWarning.call(this, w, ...a); };

export async function dispatch(req, res, { routes = ROUTES } = {}) {
  const name = String(req.query?.route || "").toLowerCase();
  const load = Object.hasOwn(routes, name) ? routes[name] : null;
  if (!load) {
    res.setHeader("Cache-Control", CDN_NO_STORE);
    return res.status(404).json({ ok: false, error: `沒有 /api/${name} 這個服務` });
  }
  // 動態路由的參數（route）不要傳給各處理程式，避免和它們自己的查詢參數混在一起
  if (req.query) { const { route, ...rest } = req.query; req.query = rest; }
  // 舊分頁門檻要在 canonUrl 之前：否則舊分頁帶多餘參數時先拿到 308，跟過去後才被擋，多叫醒一次
  if (clientGate(name, req, res)) return;
  if (req.method === "GET" || req.method === "HEAD") { const to = canonUrl(name, req.query); if (to) { res.setHeader("Location", to); return res.status(308).end(); } }
  // 會花錢的 AI 服務（POST）：先檢查緊急停用開關（不扣限流計數），再檢查次數上限
  if (req.method === "POST" && AI_ROUTES.has(name)) {
    const { aiKilled, aiLimit } = await import("./_lib/_limit.js");
    if (await aiKilled()) {
      res.setHeader("Cache-Control", CDN_NO_STORE);
      return res.status(503).json({ ok: false, error: "AI 功能暫時關閉，請稍後再試" });
    }
    const why = await aiLimit(req, name);
    if (why) {
      res.setHeader("Cache-Control", CDN_NO_STORE);
      return res.status(429).json({ ok: false, error: why });
    }
  }
  const mod = await load();
  if (canSingleFlight(name, req)) {
    const snap = await runInFlight(flightKey(name, req.query, req.headers), mod, req);
    return replayCaptured(res, snap);
  }
  return mod.default(req, res);
}

export default async function handler(req, res) {
  return dispatch(req, res);
}
