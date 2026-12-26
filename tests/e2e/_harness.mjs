// 瀏覽器測試共用：本機靜態伺服器＋所有 /api 與排程資料檔的假資料（CI 連不到證交所、Yahoo，也不該依賴外部服務）
import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { afterEach } from "node:test";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json" };
export async function chromium() { const require = createRequire(import.meta.url); return (process.env.PW ? require(process.env.PW) : await import("playwright")).chromium; }
export function serve() {
  return new Promise(res => { const s = http.createServer(async (q, r) => { const f = path.join(ROOT, decodeURIComponent(q.url.split("?")[0])); try { const b = await readFile(f); r.writeHead(200, { "Content-Type": TYPES[path.extname(f)] || "application/octet-stream" }); r.end(b); } catch { r.writeHead(404); r.end("nf"); } }).listen(0, () => res({ url: `http://localhost:${s.address().port}`, close: () => { s.close(); s.closeAllConnections(); } })); });
}
export const days = (from, to) => { const out = [], d = new Date(from + "T00:00:00Z"); let p = 500; while (d.toISOString().slice(0, 10) < to) { if (d.getUTCDay() % 6) { const o = p, c = +(o * (1 + Math.sin(out.length / 11) * 0.01)).toFixed(1); out.push({ d: d.toISOString().slice(0, 10), o, h: +(Math.max(o, c) * 1.004).toFixed(1), l: +(Math.min(o, c) * 0.996).toFixed(1), c, v: 15000 }); p = c; } d.setUTCDate(d.getUTCDate() + 1); } return out; };
const J = (r, o) => r.fulfill({ contentType: "application/json", body: JSON.stringify(o) });
// 所有假資料掛在 context 上（後註冊的路由優先）
// covered：呼叫端已自己收集 console 錯誤（open() 會收進 errs），不另外登記
export async function mock(ctx, covered = false) {
  if (!covered) { const errs = []; collectConsoleErrors(ctx, errs, ""); OWN_CTX_ERRS.push(errs); }
  await ctx.route("https://**/*", r => r.abort()); // 測試一律離線；字型、連結或意外請求都不可連到外部服務
  const K = days("2024-06-05", "2026-10-05");
  await ctx.route("**/api/**", r => J(r, { ok: false, error: "mock" }));
  await ctx.route("**/api/quote**", r => { const codes = (new URL(r.request().url()).searchParams.get("codes") || "").split(",").filter(Boolean); J(r, { ok: true, source: "t", session: "open", today: "2026-10-05", quotes: codes.map((c, i) => c === "T00" ? { code: c, name: "加權指數", price: 23450, prev: 23692, open: 23690, high: 23710, low: 23401, vol: 2000, chg: -242, chgPct: -1.02, date: "2026-10-05", time: "10:30:05", market: "上市", bids: [], asks: [] } // 加權用真實的 5 位數，頂列寬度才測得到（#457 B-19）
    : ({ code: c, name: "股" + c, price: 100 + i, prev: 99, open: 99, high: 101, low: 98, vol: 2000, chg: (i % 3) - 1, chgPct: (i % 5) - 2, date: "2026-10-05", time: "10:30:05", market: "上市", bids: [], asks: [] })) }); });
  await ctx.route("**/api/kline**", r => { const c = new URL(r.request().url()).searchParams.get("code") || "x", seed = [...c].reduce((a, x) => a + x.charCodeAt(0), 0);
    J(r, { ok: true, code: c, name: c, market: "上市", source: "t", data: K.map((x, i) => { const cc = +(x.c * (1 + Math.sin(i / (7 + (seed % 5))) * 0.08)).toFixed(1); return { ...x, c: cc, h: +(Math.max(x.o, cc) * 1.01).toFixed(1), l: +(Math.min(x.o, cc) * 0.99).toFixed(1), v: 15000 + (i % 17 === 0 ? 60000 : 0) }; }) }); });
  await ctx.route("**/api/chat", r => J(r, { ok: true, text: "測試回覆" }));
  await ctx.route("**/api/etf**", r => { const c = new URL(r.request().url()).searchParams.get("code");
    J(r, { ok: true, code: c, source: "MoneyDJ 理財網", link: "https://example.com/etf", info: { name: "測試ETF" + c, issuer: "測試投信", index: "測試指數", aum: 2.4e12, cur: "台幣", fee: 0.15, ter: 0.22, freq: "半年配", yield: 1.5, prem: 0.3, sd: 20, n: 3, kind: "股票型", region: "台灣", strategy: "完全複製", kv: [["ETF名稱", "測試ETF"], ["經理費(%)", "0.15"]] },
      hold: { date: "2026-10-16", rows: [{ name: "台積電", code: "2330", pct: 56.6, sh: 5.8e8 }, { name: "聯發科", code: "2454", pct: 6, sh: 3.5e7 }, { name: "台達電", code: "2308", pct: 3, sh: 4.5e7 }] },
      month: { date: "2026-09-30", rows: [{ name: "台積電", code: "2330", sh: 5.6e8, pct: 56.45, chg: -0.9 }, { name: "聯發科", code: "2454", sh: 3.4e7, pct: 6.74, chg: 1.1 }] }, ind: { date: "2026-10-09", rows: [{ name: "半導體", pct: 68.9 }, { name: "金融保險", pct: 8 }] } }); });
  await ctx.route("**/data/etf-hold/**", r => J(r, { code: "0050", name: "元大台灣50", date: "2026-10-16", since: "2026-06-01", rows: [], ev: [{ d: "2026-09-19", t: "in", code: "3017", name: "奇鋐", pct: 0.5 }, { d: "2026-09-19", t: "out", code: "1101", name: "台泥", pct: 0.3 }] }));

  await ctx.route("**/api/usinfo**", r => J(r, { ok: true, code: "AAPL", source: "Finnhub、SEC EDGAR", errors: [], cik: "0000320193", profile: { name: "Apple Inc", exchange: "NASDAQ", industry: "Technology", country: "US", ipo: "1980-12-12", web: "https://www.apple.com/", cap: 3.5e12, shares: 1.5e10, currency: "USD" },
    metric: { pe: 33.2, eps: 6.5, div: 0.45, revG: 6.1, beta: 1.2, hi52: 260, lo52: 170, ret52: 12.3, gm: 46.5, om: 31.2, nm: 24.3, roe: 150.2, roa: 28.1, epsG: 9.8, pb: 50.1, ps: 8.7, de: 1.5, cr: 0.9 },
    rec: [{ period: "2026-10", sb: 12, b: 22, h: 8, s: 1, ss: 0 }, { period: "2026-09", sb: 11, b: 22, h: 9, s: 1, ss: 0 }], earn: [{ period: "2026-03-31", q: 2, y: 2026, actual: 1.6, est: 1.5, surp: 6.67 }, { period: "2026-06-30", q: 3, y: 2026, actual: 1.45, est: 1.43, surp: 1.4 }],
    fin: { q: [{ p: "2026Q1", rev: 9.5e10, ni: 2.4e10, gp: 4.4e10, op: 2.9e10 }, { p: "2026Q2", rev: 9.4e10, ni: 2.3e10, gp: 4.3e10, op: 2.8e10 }], y: [{ p: "2025", rev: 4.1e11, ni: 1.0e11, gp: 1.9e11, op: 1.3e11 }] } }));
  await ctx.route(/\/api\/intraday\?.*spark=1/, r => J(r, { ok: true, source: "t", prev: 100, spark: [["09:00", 100], ["10:00", 101], ["11:30", 102]], session: { open: "09:00", close: "13:30" } }));
  await ctx.route(/\/api\/futures\?.*bars=spark/, r => J(r, { ok: true, quote: { price: 101, chg: 1, chgPct: 1, prev: 100, session: "day" }, spark: [["08:45", 100], ["10:00", 99], ["11:00", 101]] }));
  const IC = ["2330", "2454", "2303", "3711", "2317", "2382", "2308", "2881", "2882", "3037", "3189", "8046", "2412", "1301", "2603", "2002", "1216", "2912"];
  await ctx.route("**/data/tpex-ic.json", r => J(r, { updated: "2026-10-18T00:00:00Z", source: "測試", industries: ["D000:半導體", "L000:印刷電路板", "U000:金融"].map((x, i) => { const [id, name] = x.split(":");
    return { id, name, segs: Array.from({ length: 6 }, (_, j) => ({ id: `${id[0]}${j}00`, name: `${name}細分${j + 1}`, stage: ["上游", "中游", "下游"][j % 3], codes: IC.slice((i * 5 + j) % 12, (i * 5 + j) % 12 + 4).map(c => [c, "股" + c]) })) }; }) }));
  await ctx.route(/\/api\/hot\?.*type=rows/, r => { const q = new URL(r.request().url()).searchParams.get("codes") || "", cs = q === "all" ? IC : q.split(",").filter(Boolean);
    J(r, { ok: true, live: true, date: "2026-10-16", source: "測試行情", rows: cs.map((c, i) => [c, 100 + i, +(((i * 37) % 11) - 5).toFixed(2), 1 + (i % 7)]) }); });
  // 休市日表：給一筆今年的假日，平日就是「確定開盤」（和加休市日判斷之前的行為一樣，測試不會因為執行的時間不同而不同）
  const Y = new Date(Date.now() + 8 * 3600e3).getUTCFullYear(), HOL = [{ date: `${Y}-01-01`, name: "開國紀念日", note: "" }];
  await ctx.route("**/api/calendar**", r => J(r, new URL(r.request().url()).searchParams.get("hol") ? { ok: true, hol: HOL, holOk: true } : { ok: true, rows: [{ date: "2026-10-20", code: "2330", name: "台積電", kind: "除息", cash: 4.5 }], conf: [], hol: HOL, holOk: true }));
  await ctx.route("**/api/yield**", r => { const cs = (new URL(r.request().url()).searchParams.get("codes") || "").split(","); J(r, { ok: true, rows: cs.map(c => ({ code: c, cash12: 5, n: 1, price: 100, yield: 5, divs: [["2025-07-10", 2.5], ["2026-01-10", 3]] })) }); });
  const axis = K.map(x => x.d).slice(-130);
  await ctx.route("**/api/allk**", r => { const s = new URL(r.request().url()).searchParams.get("s"), o = { d: axis, date: axis.at(-1), n: {}, m: {}, k: {} };
    for (let i = 0; i < 20; i++) { const c = s + String(100 + i * 7).padStart(3, "0"), cl = axis.map((_, j) => +(100 * (1 + Math.sin((j + i) / (6 + (i % 5))) * 0.1)).toFixed(2)); o.n[c] = "測試" + c; o.m[c] = 0; o.k[c] = [cl, cl.map(x => x * 1.01), cl.map(x => x * 0.99), cl, cl.map(() => 800)]; }
    J(r, o); });
  const mser = (id, name, group, unit, base) => ({ id, name, group, unit, how: "lvl", note: "說明", freq: "月", last: ["2026-09-01", base], prev: ["2026-08-01", base - 0.1], y1: ["2025-09-01", base - 0.5], data: Array.from({ length: 60 }, (_, i) => [`${2021 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}-01`, +(base + Math.sin(i / 6)).toFixed(2)]) });
  await ctx.route(/\/(api\/macro|data\/macro\.json)/, r => J(r, { ok: true, at: "2026-10-15T00:00:00Z", source: "FRED", series: [{ ...mser("DEXJPUS", "美元兌日圓", "世界", "日圓", 150), dir: -1, impact: "日圓急升 → 套利交易平倉風險", up: "日圓貶值", down: "日圓急升 → 套利交易平倉風險" }, mser("CPIAUCSL", "CPI 年增率", "通膨", "%", 2.9), mser("T10Y2Y", "殖利率曲線", "利率", "百分點", 0.4), mser("UNRATE", "失業率", "就業", "%", 4.4), mser("ICSA", "初領失業金人數", "就業", "人", 230000)], signals: [{ k: "殖利率曲線", v: "0.40", lv: 0, t: "正常" }, { k: "薩姆規則", v: "0.32", lv: 1, t: "接近門檻" }], notes: [] }));
  await ctx.route("**/api/poly", r => J(r, { ok: true, at: "2026-10-15T00:00:00Z", source: "Polymarket", events: [{ id: "1", title: "Fed Decision in October?", url: "https://polymarket.com/event/x", cat: "聯準會與利率", vol: 4e7, vol24: 2e6, end: "2026-10-29", markets: [{ q: "25 bps", label: "25 bps decrease", yes: 0.82, d1: 0.03 }, { q: "No change", label: "No change", yes: 0.15, d1: -0.02 }] }, { id: "2", title: "China invades Taiwan in 2026?", url: "https://polymarket.com/event/y", cat: "台海與地緣政治", vol: 9e6, vol24: 1e5, end: "2026-12-31", markets: [{ q: "China invades Taiwan in 2026?", label: "", yes: 0.04, d1: 0 }] }] }));
  await ctx.route("**/data/poly-zh.json", r => J(r, { updated: null, items: {} }));
  await ctx.route("**/data/poll-policy.json", r => J(r, {})); // CPU 止血 P0-C 遠端停詢政策：預設空物件（不限制）；要測政策的自己覆寫
  await ctx.route("**/api/global", r => J(r, { ok: true, source: "Yahoo", at: "2026-10-15T00:00:00Z", groups: [{ id: "energy", name: "能源", rows: [{ code: "CL=F", name: "西德州原油 WTI", price: 96.2, chg: 2.3, chgPct: 2.4, spark: [94, 95, 96] }] }, { id: "fx", name: "外匯", rows: [{ code: "TWD=X", name: "台幣", price: 31.2, chg: -0.1, chgPct: -0.3 }, { code: "DX-Y.NYB", name: "美元指數", price: 99, chg: 0.1, chgPct: 0.1 }] }] }));
  const KV = new Map();
  await ctx.route("**/api/sync**", r => { const q = r.request(); if (q.method() === "GET") return J(r, { ok: true, kv: true, tg: true, bot: "testbot" }); const b = JSON.parse(q.postData() || "{}");
    if (b.op === "push") { KV.set(b.id, { at: Date.now(), data: b.data }); return J(r, { ok: true, at: KV.get(b.id).at }); } if (b.op === "pull") return J(r, KV.has(b.id) ? { ok: true, ...KV.get(b.id) } : { ok: false, error: "無" }); J(r, { ok: true }); });
  await ctx.route("**/data/f13.json", r => J(r, { funds: [{ cik: "1", who: "測試機構", name: "TEST", period: "2026-06-30", filed: "2026-08-14", total: 1e9, n: 2, doc: "x", rows: [{ name: "NVIDIA", cusip: "2", ticker: "NVDA", value: 1e8, sh: 1e6, psh: 0, pct: 10, chg: "new" }], sold: [] }], notes: [] }));
  await ctx.route("**/data/insider.json", r => J(r, { rows: [{ d: new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10) /* 固定在「約兩個月前」：寫死日期會在 90 天後掉出「近 90 天」而讓測試失效（2026-12-01 起 congx 失敗） */, code: "2330", name: "台積電", who: "董事", role: "董事本人", how: "一般交易", sh: 500000, hold: 2e6, market: "上市" }] }));
  await ctx.route("**/data/chipx.json", r => J(r, { date: "2026-10-13", lend: { "2330": [120, 5000] }, dt: { "2330": 25.5 }, pcr: [["2026-10-13", 88.76, 68.95]], notes: [] }));
  await ctx.route("**/data/tdcc/*.json", r => J(r, {}));
  await ctx.route("**/data/tw-officials.json", r => J(r, { updated: "2026-10-14T00:00:00Z", issues: [{ no: 321, date: "2026-09-22" }, { no: 300, date: "2026-03-20" }], decl: [
    { pid: "王小明", name: "王小明", org: "立法院", title: "立法委員", date: "2025-11-01", kind: "定期申報", issue: 300, stocks: [{ name: "台積電", code: "2330", owner: "王小明", sh: 1000 }, { name: "鴻海", code: "2317", owner: "配偶", sh: 2000 }] },
    { pid: "王小明", name: "王小明", org: "立法院", title: "立法委員", date: "2026-06-29", kind: "就到職申報", issue: 321, stocks: [{ name: "台積電", code: "2330", owner: "王小明", sh: 3000 }, { name: "廣達", code: "2382", owner: "王小明", sh: 1000 }] },
    { pid: "李大華", name: "李大華", org: "新北市政府", title: "局長", date: "2026-05-01", kind: "就到職申報", issue: 321, stocks: [{ name: "台積電", code: "2330", owner: "李大華", sh: 500 }, { name: "MeganHoldingsLtd", code: "", owner: "李大華", sh: 10, cur: "美元" }] }] }));
  return { KV };
}
// 程式自己的 console.error 也算錯誤（pageerror 只抓沒被 catch 的例外；被 catch 後只寫 console.error 的會漏掉，例如 renderPollViews）
// 只放行瀏覽器自己產生的網路載入訊息，三個條件要同時成立：
//  1. 整句符合固定格式「Failed to load resource: net::ERR_*」或「…the server responded with a status of 4xx／5xx (…)」（多一個字都不放行）
//  2. 訊息來源行號為 0（瀏覽器網路訊息沒有程式行號）
//  3. 訊息來源網址正是這個頁面實際失敗（requestfailed）或回 4xx／5xx 的請求網址
// 程式碼寫的 console.error，來源是它自己的 script 網址（那個 script 沒有載入失敗），即使文字一模一樣也不會被放行
// 測試自己 newContext＋mock(ctx) 建的頁面（不經 open()）：console 錯誤收在這裡，每個測試結束時（afterEach）判定，有就讓那個測試失敗
const OWN_CTX_ERRS = [];
export const drainOwnConsoleErrors = () => OWN_CTX_ERRS.flatMap(e => e.splice(0));
afterEach(() => { const all = drainOwnConsoleErrors(); if (all.length) throw new Error(`程式的 console.error（${all.length} 筆）：\n${[...new Set(all)].join("\n")}`); });
export const NETWORK_MSG = /^Failed to load resource: (net::ERR_[A-Z_]+|the server responded with a status of [45]\d\d( \([^()]*\))?)$/;
export const isBrowserNetworkNoise = (text, locUrl, line, failedUrls) => NETWORK_MSG.test(text) && line === 0 && !!locUrl && failedUrls.has(locUrl);
// p 可以是 page 或 context（context 會涵蓋它底下所有頁面、彈出視窗）
export function collectConsoleErrors(p, errs, tag = "") {
  const failed = new Set();
  p.on("requestfailed", r => failed.add(r.url())); p.on("response", r => { if (r.status() >= 400) failed.add(r.url()); });
  p.on("console", m => { if (m.type() !== "error") return; const t = m.text(), l = m.location() || {}; if (!isBrowserNetworkNoise(t, l.url || "", l.lineNumber, failed)) errs.push(`${tag}console.error: ${t} @${l.url || ""}:${l.lineNumber ?? "?"}`); });
}
// 開一個頁面，收集頁面錯誤（pageerror＋程式的 console.error）
// sw：允許離線快取（sw.js）；預設擋掉，假資料（route）才不會被 service worker 繞過
// 首頁裡的看盤 iframe：等它的程式都載入（setLt、select 定義好）才回傳；CI 機器慢時 iframe 出現了但程式還沒跑完，直接呼叫會 ReferenceError
export async function watchFrame(p) { for (let i = 0; i < 150; i++) { const f = p.frames().find(f => /watch\.html/.test(f.url())); if (f && await f.evaluate(() => typeof setLt === "function" && typeof select === "function" && typeof W !== "undefined").catch(() => false)) { await f.evaluate(() => Promise.all(Object.keys(LAZY).map(lazy))).catch(() => {}); return f; } await p.waitForTimeout(100); } throw new Error("看盤頁沒有載入"); }
// onboard：顯示新手指引條（預設關掉，其他測試的版面不受影響；要測指引條時傳 true）
// time：固定頁面時鐘（Date.now 不會前進）；time＋tick：只把時鐘設到那個時間、之後照常往前走（用 Date.now() 比較經過幾秒的功能，例如失敗後 3 秒自動重試，不能用固定時鐘）
export async function open(browser, base, file, { width = 1180, touch = false, sw = false, lazy = true, onboard = false, time = null, tick = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 1000 }, hasTouch: touch, isMobile: touch, serviceWorkers: sw ? "allow" : "block" }), errs = [];
  if (!onboard) await ctx.addInitScript(() => { try { localStorage.setItem("kline:watch:onbOff", "true"); } catch {} });
  // 情報局預設打開「今日重點」（會順便抓財報、行事曆）：其他測試照舊從資金雷達開始，避免在測試設好假資料前就先抓過；要測今日重點的自己切過去
  await ctx.addInitScript(() => { try { if (!localStorage.getItem("kline:watch:lt:intel")) localStorage.setItem("kline:watch:lt:intel", '"money"'); } catch {} });
  const m = await mock(ctx, true), p = await ctx.newPage(); p.on("pageerror", e => errs.push(`${width} ${e.message}`)); collectConsoleErrors(ctx, errs, `${width} `); p.on("dialog", d => d.accept());
  // 必須在首次導覽前固定頁面時鐘，否則應用程式已先用 CI 當下日期初始化行情狀態。
  if (time) await (tick ? p.clock.setSystemTime(time) : p.clock.setFixedTime(time));
  await p.goto(`${base}/learner/${file}`); await p.waitForTimeout(600);
  if (lazy) await p.evaluate(() => typeof LAZY === "object" && Promise.all(Object.keys(LAZY).map(lazy))).catch(() => {}); // 分頁用到才載的程式（watch.html 的 lazy）先載好，測試直接呼叫裡面的函式也不會找不到
  return { ctx, p, errs, ...m };
}
// 頁面水平溢出多少 px：和設定的螢幕寬度比，不能用 innerWidth。手機模擬（isMobile）時內容一撐寬，layout viewport 跟著變寬，innerWidth 也變大，舊寫法永遠不會失敗（#249）
// t 可以是 page 或 frame；frame 另外取 iframe 本身寬度（innerWidth）和螢幕寬度較小者
export async function hOverflow(t) { const pg = typeof t.page === "function" ? t.page() : t, w = pg.viewportSize().width; return t.evaluate(w => document.documentElement.scrollWidth - Math.min(innerWidth, w), w); }
export const noHOverflow = async t => (await hOverflow(t)) <= 1;
// 庫存分頁導覽（一排主分頁 #hvSeg；「持股」「配置與風險」另有子分頁 #hsubSeg）。page：home｜pnl｜ana｜perf｜alloc｜risk｜macro｜margin｜div｜thesis｜tx
const HOLD_GROUP = { pnl: "stock", ana: "stock", alloc: "allocrisk", risk: "allocrisk", macro: "allocrisk", margin: "allocrisk" };
export async function holdGo(p, page) {
  const g = HOLD_GROUP[page] || page;
  await p.click(`#hvSeg [data-nav="${g}"]`);
  if (HOLD_GROUP[page]) await p.click(`#hsubSeg [data-nav="${page}"]`);
  await p.waitForFunction(([g, page, sub]) => document.querySelector(`#hvSeg [data-nav="${g}"]`)?.getAttribute("aria-pressed") === "true" && (!sub || document.querySelector(`#hsubSeg [data-nav="${page}"]`)?.getAttribute("aria-pressed") === "true"), [g, page, !!HOLD_GROUP[page]]);
}
