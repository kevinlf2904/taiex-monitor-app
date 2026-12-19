// 正式站資料健檢（.github/workflows/probe-live.yml 的排程 job「health」定時跑，唯讀）：打網站自己的 API，依台北時間判斷「這個時間點應該拿得到哪一天的資料」，
// 不對就印出問題並以非 0 結束，讓 sched-alert 自動開 Issue。
// 為什麼要有：#393 FIN-01 的期貨未平倉 null、FIN-03 的夜盤空檔都是上了正式站、靠人工驗證才發現；這支在固定時段自動檢查。
// 只讀網站 API（不直接打證交所／期交所、不呼叫付費 AI、不寫任何資料）。
// 用法：node scripts/health-check.mjs [--json]；SITE_URL 可換成預覽網址。
import { pathToFileURL } from "node:url";
import { decHol } from "../api/_lib/calendar.js";

const tp = now => new Date(now.getTime() + 8 * 3600e3);
export const tpDate = now => tp(now).toISOString().slice(0, 10);
const tpMin = now => { const t = tp(now); return t.getUTCHours() * 60 + t.getUTCMinutes(); };
const addDays = (iso, k) => new Date(Date.parse(iso + "T00:00:00Z") + k * 864e5).toISOString().slice(0, 10);
export const isTradeDay = (iso, closed) => { const d = new Date(iso + "T00:00:00Z").getUTCDay(); return d !== 0 && d !== 6 && !closed.has(iso); };
// 今天（含）以前最近的交易日
export function lastTradeDay(iso, closed) { for (let k = 0; k < 15; k++) { const d = addDays(iso, -k); if (isTradeDay(d, closed)) return d; } return null; }
// 「這個時間應該已經公布到哪一天」：今天是交易日且已過公布時間 → 今天，否則前一個交易日
export function expectDate(now, closed, publishMin) {
  const today = tpDate(now);
  return isTradeDay(today, closed) && tpMin(now) >= publishMin ? today : lastTradeDay(addDays(today, -1), closed);
}
// 各資料的公布時間（台北，分鐘）：留緩衝，避免公布稍晚就誤報
export const PUBLISH = { market: 14 * 60 + 45, futuresOI: 16 * 60 + 30, margin: 22 * 60 };

// 純判斷（測試用固定假資料）：r = { mktstats, quote, futures, market }（各 API 的 JSON；抓失敗是 { fetchError }）
// closed = 平日休市日集合；holKnown = 有沒有拿到今年的休市日表（沒拿到時跳過「資料日期落後」檢查，避免國定假日誤報）
export function checkHealth({ now, closed = new Set(), holKnown = true, r }) {
  const P = [], today = tpDate(now), m = tpMin(now), trade = isTradeDay(today, closed), open = trade && m >= 9 * 60 + 5 && m <= 13 * 60 + 25;
  const bad = (k, msg) => P.push({ k, msg });
  const late = (k, got, want, what) => { if (holKnown && want && (!got || got < want)) bad(k, `${what}資料日期 ${got || "（無）"}，這個時間應該至少是 ${want}`); };
  for (const [k, v] of Object.entries(r)) if (v?.fetchError) bad(k, `/api/${k} 連不上：${v.fetchError}`); else if (v && v.ok === false) bad(k, `/api/${k} 回 ok:false：${String(v.error || "").slice(0, 120)}`);
  const S = r.mktstats;
  if (S?.ok) {
    const F = S.futures;
    if (!F) bad("mktstats.futures", `期貨三大法人未平倉是 null${S.futuresError ? `（${S.futuresError}）` : ""}`);
    else {
      late("mktstats.futures", F.date, expectDate(now, closed, PUBLISH.futuresOI), "期貨三大法人未平倉");
      if (Array.isArray(F.rows) && F.rows.length && F.rows.every(x => !x.tx && !x.mtx)) bad("mktstats.futures", `期貨三大法人未平倉 ${F.date} 全是 0（疑似期交所還沒公布的佔位資料，#393 FIN-01）`);
    }
    if (!S.margin) bad("mktstats.margin", "融資融券是 null"); else late("mktstats.margin", S.margin.date, expectDate(now, closed, PUBLISH.margin), "融資融券");
    if (open && S.orders && S.orders.date !== today) bad("mktstats.orders", `盤中委買委賣資料日期是 ${S.orders.date}，不是今天 ${today}`);
  }
  const Q = r.quote;
  if (Q?.ok) {
    const q = (Q.quotes || []).find(x => x.code === "2330");
    if (!q || !Number.isFinite(q.price)) bad("quote", "2330 沒有價格");
    else if (open && holKnown && (q.dataDate || q.date) !== today) bad("quote", `盤中 2330 報價日期是 ${q.dataDate || q.date}，不是今天 ${today}`);
  }
  const X = r.futures;
  if (X?.ok) {
    const q = X.quote;
    if (!q || !Number.isFinite(q.price)) bad("futures", `台指期近月沒有有效價格${q && q.chg === 0 ? "，漲跌卻是 0（#393 FIN-03：空的夜盤蓋掉日盤）" : ""}`);
  }
  const M = r.market;
  if (M?.ok) {
    late("market", M.date, open ? today : expectDate(now, closed, PUBLISH.market), "大盤");
    if (Array.isArray(M.failed) && M.failed.length) bad("market", `大盤附帶資料暫缺：${M.failed.join("、")}`);
  }
  return P;
}

// 休市日表能不能用：有今年的資料；或現在是 12 月、證交所已經換成明年的表（2026-12 實測如此）。後者要另外補今年 12/25 行憲紀念日（closedSet）
export function holUsable(hol, now) {
  const y = +tpDate(now).slice(0, 4), m = +tpDate(now).slice(5, 7), years = new Set((hol || []).map(x => +String(x?.date).slice(0, 4)));
  return years.has(y) || (m === 12 && years.has(y + 1));
}
// 平日休市日：表裡的休市日；表裡沒有今年的資料（12 月只拿到明年的表）時，補上今年 12/25 行憲紀念日與補假（和 api/_lib/calendar.js 的 decHol 同一條規則，ChatGPT 審查 #413 P1）
export function closedSet(hol, now) {
  const y = tpDate(now).slice(0, 4), L = (hol || []).filter(x => x?.date && !/開始交易|最後交易/.test(`${x.name || ""}${x.note || ""}`)).map(x => x.date);
  return new Set([...L, ...((hol || []).some(x => String(x?.date).startsWith(y)) ? [] : decHol(y))]);
}
const SITE = (process.env.SITE_URL || "https://kline-school.vercel.app").replace(/\/$/, "");
async function get(path) {
  try { const r = await fetch(SITE + path, { headers: { "Cache-Control": "no-cache", "User-Agent": "kline-health-check", "X-KL-Client": "2" }, signal: AbortSignal.timeout(30000) });
    if (!r.ok) return { fetchError: `HTTP ${r.status}` }; return await r.json(); } catch (e) { return { fetchError: e.message }; }
}
export async function main({ now = new Date(), fetcher = get, log = console.log } = {}) {
  const [cal, mktstats, quote, futures, market] = await Promise.all(["/api/calendar?hol=1", "/api/mktstats", "/api/quote?codes=2330", "/api/futures", "/api/market"].map(p => fetcher(p)));
  const hol = Array.isArray(cal?.hol) ? cal.hol : [], holKnown = holUsable(hol, now);
  // 休市日表本身拿不到也要報（ChatGPT 審查 #404 P1-2）：以前只是跳過日期檢查，健檢仍可能顯示全部正常
  const closed = closedSet(hol, now);
  const P = checkHealth({ now, closed, holKnown, r: { mktstats, quote, futures, market } });
  if (cal?.fetchError || cal?.ok === false) P.unshift({ k: "calendar", msg: `/api/calendar?hol=1 拿不到休市日表：${cal.fetchError || cal.error || "ok:false"}（日期落後檢查已跳過）` });
  else if (!holKnown) P.unshift({ k: "calendar", msg: `休市日表沒有今年的資料（holOk=${cal?.holOk}、${hol.length} 筆；日期落後檢查已跳過）` });
  log(`健檢 ${SITE}｜台北 ${tp(now).toISOString().slice(0, 16).replace("T", " ")}｜休市日表${holKnown ? `已取得（${closed.size} 天）` : `沒拿到（跳過日期落後檢查；${cal?.fetchError || `holOk=${cal?.holOk}、${hol.length} 筆、年份 ${[...new Set(hol.map(x => String(x?.date).slice(0, 4)))].join("/")}`}）`}`);
  log(P.length ? P.map(p => `❌ [${p.k}] ${p.msg}`).join("\n") : "✅ 全部正常");
  return P;
}
if (import.meta.url === pathToFileURL(process.argv[1] || "").href) { const P = await main(); process.exit(P.length ? 1 : 0); }
