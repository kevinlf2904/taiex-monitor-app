// 單一入口：/api/quote、/api/kline… 都由這個 function 依網址分派到 api/_lib/ 裡的處理程式。
// Vercel 免費方案（Hobby）一次部署最多 12 個 serverless function，api/ 底下每個檔案各算一個；
// 收成一個入口後網址不變，之後新增功能也不會超過上限。api/_lib/ 以底線開頭，不會被當成 function。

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
const AI_ROUTES = new Set(["chat", "chart-read", "import", "podcast", "confai"]);
// 問 AI（對話、讀圖）可能要幾十秒；其他服務幾秒內就回應。
// 只有這個入口檔的 config 會生效（api/_lib/ 裡的檔案不是 function，寫 config 沒有作用）；請求內容的上限是平台的 4.5MB，各處理程式自己再檢查大小
export const config = { maxDuration: 60 };
// Vercel 的 Node 執行環境解析網址時用到 url.parse()，每個執行個體都會印一次 DEP0169 警告、被記成錯誤日誌，把真正的錯誤淹沒：只濾掉這一個警告
const emitWarning = process.emitWarning;
process.emitWarning = function (w, ...a) { const code = typeof a[0] === "object" ? a[0]?.code : a[1]; if (code === "DEP0169") return; return emitWarning.call(this, w, ...a); };

export default async function handler(req, res) {
  const name = String(req.query?.route || "").toLowerCase();
  const load = Object.hasOwn(ROUTES, name) ? ROUTES[name] : null;
  if (!load) return res.status(404).json({ ok: false, error: `沒有 /api/${name} 這個服務` });
  // 動態路由的參數（route）不要傳給各處理程式，避免和它們自己的查詢參數混在一起
  if (req.query) { const { route, ...rest } = req.query; req.query = rest; }
  if (req.method === "GET" || req.method === "HEAD") { const to = canonUrl(name, req.query); if (to) { res.setHeader("Location", to); return res.status(308).end(); } }
  // 會花錢的 AI 服務（POST）先檢查次數上限
  if (req.method === "POST" && AI_ROUTES.has(name)) { const { aiLimit } = await import("./_lib/_limit.js"), why = await aiLimit(req, name); if (why) return res.status(429).json({ ok: false, error: why }); }
  const mod = await load();
  return mod.default(req, res);
}
