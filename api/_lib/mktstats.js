// 大盤籌碼統計：給 learner/watch.html「大盤」分頁使用。
// GET /api/mktstats → { ok, orders, margin, futures }
//   orders   上市委買委賣（證交所 MI_5MINS：每 5 秒累積委託、成交統計，取最新一筆）
//            { date, time, bidCnt, bidVol, askCnt, askVol, dealCnt, dealVol, dealAmt（億） }
//   margin   上市融資融券（證交所 MI_MARGN 信用交易統計，收盤後公布）
//            { date, finBal（億）, finChg（億）, shortBal（張）, shortChg（張） }
//   futures  期貨三大法人淨未平倉（期交所，收盤後公布）＋散戶（＝法人反向，用小台估）
//            { date, rows: [{ who, tx, txChg, mtx, mtxChg }], retail: { mtx, mtxChg } }
// 每一塊各自抓，失敗的那塊回 null，不影響其他。
import { getJSON, num, UA } from "./_tw.js";
import { pickTable } from "./daily.js";
import { session } from "./quote.js";
import { holReady } from "./calendar.js";

const ymd = d => d.toISOString().slice(0, 10).replace(/-/g, "");
const tpNow = () => new Date(Date.now() + 8 * 3600e3);
const keyIdx = (fields, re) => fields.findIndex(f => re.test(String(f).replace(/\s|<[^>]+>/g, "")));
const dashed = d => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`;
// 往前找最近有資料的一天（今天還沒公布、假日）
async function recent(fn, days = 6) {
  const t = tpNow();
  for (let k = 0; k < days; k++) { const d = new Date(t.getTime() - k * 864e5); if (d.getUTCDay() % 6 === 0) continue; try { const v = await fn(ymd(d)); if (v) return v; } catch {} }
  return null;
}

// ---------- 委買委賣 ----------
export function parseMi5(j, d) {
  const t = pickTable(j, /委託買進筆數/, /成交金額/); if (!t?.data?.length) return null;
  const f = t.fields, r = t.data[t.data.length - 1], g = re => num(r[keyIdx(f, re)]);
  const date = dashed(d), time = String(r[keyIdx(f, /時間/)] ?? "").trim();
  return {
    date, time,
    dataDate: date,
    sourceTime: time || null,
    source: "證交所 MI_5MINS",
    updateMode: "scheduled",
    bidCnt: g(/委託買進筆數/), bidVol: g(/委託買進數量/), askCnt: g(/委託賣出筆數/), askVol: g(/委託賣出數量/),
    dealCnt: g(/成交筆數/), dealVol: g(/成交數量/), dealAmt: g(/成交金額/) != null ? +(g(/成交金額/) / 100).toFixed(2) : null, // 成交金額單位：百萬元 → 億
  };
}
const orders = () => recent(async d => parseMi5(await getJSON(`https://www.twse.com.tw/rwd/zh/afterTrading/MI_5MINS?date=${d}&response=json`, 12000), d));

// ---------- 融資融券 ----------
export function parseMargin(j, d) {
  const t = pickTable(j, /項目/, /今日餘額/); if (!t?.data?.length) return null;
  const f = t.fields, iP = keyIdx(f, /前日餘額/), iT = keyIdx(f, /今日餘額/), row = re => t.data.find(r => re.test(String(r[0]).replace(/\s/g, "")));
  const fin = row(/融資金額/), sh = row(/^融券/); if (!fin || !sh) return null;
  const fb = num(fin[iT]), fp = num(fin[iP]), sb = num(sh[iT]), sp = num(sh[iP]);
  if (fb == null || sb == null) return null;
  const date = dashed(d);
  return {
    date,
    dataDate: date,
    sourceTime: null,
    source: "證交所 MI_MARGN",
    updateMode: "after_close",
    finBal: +(fb / 1e5).toFixed(2), finChg: fp != null ? +((fb - fp) / 1e5).toFixed(2) : null, shortBal: sb, shortChg: sp != null ? sb - sp : null, // 仟元 → 億
  };
}
const margin = () => recent(async d => parseMargin(await getJSON(`https://www.twse.com.tw/rwd/zh/marginTrading/MI_MARGN?date=${d}&selectType=MS&response=json`, 12000), d));

// ---------- 期貨三大法人 ----------
// 期交所資料（OpenAPI JSON 或 CSV）每列：日期、商品名稱、身份別、…、多空未平倉口數淨額
export function parseFutRows(rows) {
  if (!Array.isArray(rows) || !rows.length) return null;
  const keys = Object.keys(rows[0]), k = re => keys.find(x => re.test(x.replace(/\s/g, "")));
  // 期交所 OpenAPI 實際欄位（2026-12-01 probe-live futoi 擷取）：Date、ContractCode（值是中文商品名）、Item、OpenInterest(Net)、ContractValueofOpenInterest(Net)(Thousands)…
  // 以前只認 ContractName／…Net…Volume，OpenAPI 永遠解析失敗；淨額欄要排除「契約金額」那欄
  const kD = k(/日期|Date/i), kP = k(/商品名稱|ContractName|ContractCode|Product/i), kW = k(/身份別|Identity|Item/i), kN = keys.find(x => { const y = x.replace(/\s/g, ""); return /未平倉口數淨額|NetOpenInterest|OpenInterest.*Net/i.test(y) && !/金額|Amount|Value/i.test(y); });
  if (!kP || !kW || !kN) return null;
  // 期交所盤後還沒結算完成時，當天的列會先出現、未平倉欄位全部是 0（佔位）。這種日子不是有效資料：
  // 以前會被當成最新一天，算出「外資 0、增減 +10 萬口」的假訊號，還被標成收盤確認（#393 FIN-01）。
  // 判斷：某一天三大法人 × 台指、小台 6 種組合都到齊，而且所有「未平倉」欄位（多方、空方、淨額，有哪些看哪些）全部是 0 → 當作還沒公布，整天略過。
  // 組合沒到齊（只收到部分列）是資料不完整，不能宣稱有效，也不能說成「確認是佔位 0」：同樣略過，另外標 incomplete（Codex 審查 #395 P1）。
  // 只有單一欄位或單一法人是 0 是合法的，不會被排除。
  const kOI = keys.filter(x => /未平倉|OpenInterest/i.test(x.replace(/\s/g, "")) && !/金額|Amount|Value/i.test(x));
  const by = new Map(), oi = new Map(); let date = null;
  for (const r of rows) {
    const p = String(r[kP] ?? ""), w = String(r[kW] ?? "").trim(), n = num(r[kN]), d = String(r[kD] ?? "").replace(/\D/g, "");
    const prod = /小型臺指|小型台指|Mini-TAIEX/i.test(p) ? "mtx" : /^臺股期貨$|^台股期貨$|TAIEX Futures/i.test(p.trim()) ? "tx" : null;
    const who = /外資|Foreign/i.test(w) ? "外資" : /投信|Investment Trust/i.test(w) ? "投信" : /自營|Dealer/i.test(w) ? "自營商" : null;
    if (!prod || !who || n == null || !/^\d{8}$/.test(d)) continue;
    if (!by.has(d)) by.set(d, {}); const D = by.get(d); (D[who] ||= {})[prod] = n;
    const z = oi.get(d) || { n: 0, nz: 0, miss: 0, combos: new Set() }; z.combos.add(`${who}|${prod}`); for (const c of kOI) { const v = num(r[c]); if (v != null) { z.n++; if (v !== 0) z.nz++; } else z.miss++; } oi.set(d, z);
  }
  // 「全 0 佔位」要 6 種組合都在、每一列的每個未平倉欄位都讀得到數值而且都是 0；有欄位是空的就是資料不完整，不能把缺值當成 0（Codex 重審 #395 P2）
  const full = d => oi.get(d)?.combos.size === 6;
  const allZero = d => { const z = oi.get(d); return z.n > 0 && z.nz === 0; };
  const pending = [...by.keys()].filter(d => full(d) && allZero(d) && oi.get(d).miss === 0).sort();
  const incomplete = [...by.keys()].filter(d => !full(d) || (allZero(d) && oi.get(d).miss > 0)).sort();
  for (const d of [...pending, ...incomplete]) by.delete(d);
  const dates = [...by.keys()].sort(); date = dates[dates.length - 1] || null;
  if (!date) return null;
  const prev = by.get(dates[dates.length - 2]), cur = by.get(date);
  const rowsOut = ["外資", "投信", "自營商"].map(who => ({ who, tx: cur[who]?.tx ?? null, mtx: cur[who]?.mtx ?? null, txChg: prev?.[who]?.tx != null && cur[who]?.tx != null ? cur[who].tx - prev[who].tx : null, mtxChg: prev?.[who]?.mtx != null && cur[who]?.mtx != null ? cur[who].mtx - prev[who].mtx : null }));
  const sum = (o, p) => ["外資", "投信", "自營商"].reduce((s, w) => s + (o?.[w]?.[p] ?? 0), 0);
  const retail = { mtx: -sum(cur, "mtx"), mtxChg: prev ? -(sum(cur, "mtx") - sum(prev, "mtx")) : null };
  const isoDate = dashed(date);
  return {
    date: isoDate,
    dataDate: isoDate,
    sourceTime: null,
    source: "期交所三大法人",
    updateMode: "after_close",
    rows: rowsOut,
    retail,
    ...(pending.length && pending[pending.length - 1] > date ? { unpublished: dashed(pending[pending.length - 1]) } : {}), // 比這筆還新、但期交所還沒公布完成的日期（畫面可以註明）
    ...(incomplete.length && incomplete[incomplete.length - 1] > date ? { incomplete: dashed(incomplete[incomplete.length - 1]) } : {}), // 比這筆還新、但資料不完整（法人／商品沒到齊）的日期
  };
}
export function csvRows(text) {
  const lines = String(text).replace(/\r/g, "").split("\n").filter(l => l.trim()); if (lines.length < 2) return [];
  const head = lines[0].split(",").map(s => s.trim());
  return lines.slice(1).map(l => Object.fromEntries(l.split(",").map((v, i) => [head[i], v.trim()])));
}
// 兩個來源各自抓、互不牽連：以前 OpenAPI 一失敗（逾時、被擋）就直接回 null，連 CSV 都不試，
// 大盤頁整塊「期貨淨未平倉」消失（#393 FIN-01 正式站驗證，2026-12-01 盤中 futures: null）。
// CSV 有近幾天、能算增減，同一天以上時優先用 CSV；兩邊都沒有效資料才回 null，並把各自的原因放進 errors 方便除錯。
// 同一個 OpenAPI 網址有時回 JSON（英文欄位）、有時回 CSV（中文欄位，2026-12-01 probe-live futoi 實測），兩種都要能讀
export function oapiRows(text) {
  const t = String(text).replace(/^\uFEFF/, "").trim();
  if (t.startsWith("[") || t.startsWith("{")) { const j = JSON.parse(t); return Array.isArray(j) ? j : []; }
  return csvRows(t);
}
export const FUT_OAPI = "https://openapi.taifex.com.tw/v1/MarketDataOfMajorInstitutionalTradersDetailsOfFuturesContractsBytheDate";
export const FUT_CSV = "https://www.taifex.com.tw/cht/3/futContractsDateDown";
export async function futures(now = tpNow()) {
  const fmt = d => d.toISOString().slice(0, 10).replace(/-/g, "/"), start = fmt(new Date(now.getTime() - 10 * 864e5));
  const [oa, cv] = await Promise.allSettled([
    fetch(FUT_OAPI, { headers: UA, signal: AbortSignal.timeout(12000) }).then(async r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return parseFutRows(oapiRows(await r.text())); }), // 1. 期交所 OpenAPI（只有最新一天，沒有增減）
    (async () => { // 2. CSV 下載近幾天，補上「增減」
      // 結束日超過期交所已公布的最後一天（例：盤中查今天）會回 HTML「DateTime error」而不是 CSV（2026-12-01 probe-live 實測），
      // 所以結束日從今天開始、拿到的不是 CSV 就往前退一天，最多試 3 次
      for (let k = 0; k < 3; k++) {
        const end = fmt(new Date(now.getTime() - k * 864e5));
        const r = await fetch(FUT_CSV, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "Mozilla/5.0" }, body: `queryStartDate=${encodeURIComponent(start)}&queryEndDate=${encodeURIComponent(end)}`, signal: AbortSignal.timeout(12000) });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const t = new TextDecoder("big5").decode(await r.arrayBuffer());
        if (/^\s*</.test(t)) continue; // HTML 錯誤頁
        return parseFutRows(csvRows(t));
      }
      throw new Error("期交所回錯誤頁（日期）");
    })(),
  ]);
  const a = oa.value || null, b = cv.value || null;
  if (b && (!a || b.date >= a.date)) return b;
  if (a) return a;
  const why = s => s.status === "rejected" ? String(s.reason?.message || s.reason).slice(0, 80) : "沒有有效資料";
  return { error: `期交所 OpenAPI：${why(oa)}；CSV：${why(cv)}` };
}

// 融資融券、期貨未平倉是盤後才公布的日資料：盤中同一個函式執行個體 10 分鐘內共用上一次結果，
// 這樣委買委賣的快取才能縮短到 15 秒，又不會每 15 秒也去打證交所 MI_MARGN 和期交所。拿不到（null 或 error）只留 60 秒。
// - 只在同一個台北日期內共用：跨日（即使不到 10 分鐘）一律重抓
// - 非盤中不共用：先清掉盤中留的再抓，這次抓失敗（丟錯）也不會留下舊資料給之後用（ChatGPT 審查 #490 P1）
// - 盤中同一個 key 同時進來的請求共用同一次抓取（single-flight），不各自打一次來源（ChatGPT 審查 #490 P2）
export const SLOW_MS = { ok: 600000, fail: 60000 };
const slowMemo = new Map(), slowFlight = new Map();
const tpDay = ms => new Date(ms + 8 * 3600e3).toISOString().slice(0, 10);
export function slowPart(key, fn, open, now = Date.now(), M = slowMemo, F = slowFlight) {
  if (!open) { M.delete(key); return fn(); }
  const c = M.get(key), day = tpDay(now), bad = v => !v || v.error;
  if (c && c.day === day && now - c.at < (bad(c.v) ? SLOW_MS.fail : SLOW_MS.ok)) return Promise.resolve(c.v);
  if (c) M.delete(key); // 過期或跨日：先刪，這次抓失敗也不會沿用舊的
  const cur = F.get(key); if (cur) return cur;
  const p = (async () => { try { const v = await fn(); M.set(key, { at: now, day, v }); return v; } finally { F.delete(key); } })();
  F.set(key, p);
  return p;
}

// 資料狀態：委買委賣（isOrd）盤中是今天＝live、不是今天＝delayed；其他（融資融券、期貨未平倉）是今天＝confirmed、不是今天＝pending（盤後才公布）
export const mktDataStatus = (date, { today, open, isOrd = false }) => (date === today ? (isOrd && open ? "live" : "confirmed") : (isOrd && open ? "delayed" : "pending"));
export default async function handler(req, res) {
  const fetchedAt = new Date().toISOString();
  const today = tpNow().toISOString().slice(0, 10);
  await holReady(); // 休市日表（冷啟動最多等 1.5 秒）：盤中判斷和 /api/quote 的 session() 共用，平日國定假日不算盤中（以前只看星期與時間）
  const open = session() === "open";
  const [o, m, f] = await Promise.allSettled([orders(), slowPart("margin", margin, open), slowPart("futures", futures, open)]);
  const tag = (v, isOrd = false) => (v ? { ...v, fetchedAt, dataStatus: mktDataStatus(v.date, { today, open, isOrd }) } : null);
  const fut = f.value?.error ? null : f.value;
  const out = { ok: true, fetchedAt, orders: tag(o.value, true), margin: tag(m.value, false), futures: tag(fut, false), ...(f.value?.error ? { futuresError: f.value.error } : {}) };
  if (!out.orders && !out.margin && !out.futures) { res.setHeader("Cache-Control", "no-store"); return res.status(200).json({ ok: false, error: "暫時拿不到證交所、期交所的統計資料" }); }
  res.setHeader("Cache-Control", open ? "s-maxage=15, stale-while-revalidate=15" : "s-maxage=600, stale-while-revalidate=1800");
  return res.status(200).json(out);
}
