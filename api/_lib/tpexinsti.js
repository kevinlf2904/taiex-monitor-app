// 上櫃籌碼統計（階段 1：只有 API，畫面另案）：給 learner/watch.html「大盤」分頁的上櫃區塊使用。
// GET /api/tpexinsti → { ok, fetchedAt, market: "上櫃", inst, margin, missing, errors?, datesMatch }
//   inst    上櫃三大法人買賣金額彙總（櫃買中心，收盤後公布），單位「億元」（來源是元，÷1e8 取 2 位）
//           { date, dataDate, source, updateMode, dataStatus, unit: "億元", foreign, trust, dealer, total }
//           口徑和上市（/api/market 的 inst，證交所 BFI82U）相同：外資＝外資及陸資合計（＝不含自營商＋外資自營商）、自營商＝自營商合計（＝自行買賣＋避險）、合計照來源；
//           有彙總列用彙總列，沒有才用齊全的明細加總；某一類找不到或明細不齊是 null（不是 0）。
//   margin  上櫃融資融券合計（櫃買中心 OpenAPI tpex_mainboard_margin_balance，沿用 /api/oapi?official=1 的 marginPack().tot 上櫃列），
//           單位「張」：{ date, ..., unit: "張", finBal, finChg, shortBal, shortChg }。上市的融資是「億元」（/api/mktstats），兩邊不能加總或混用。
//   missing 拿不到的區塊名稱（["inst"]、["margin"]…）；errors 是各自的原因。拿不到不丟錯：該區塊回 null，HTTP 仍是 200。
//
// 資料來源（2026-12-10 用 probe-live tpexinsti 模式對過真實資料，見 scripts/probe-live.mjs）：
//   1. 主要：櫃買中心新版網站「三大法人買賣金額彙總表」（可指定日期）
//      https://www.tpex.org.tw/www/zh-tw/insti/summary?type=Daily&date=YYYY/MM/DD&response=json
//      → { date: "YYYYMMDD", stat: "ok", tables: [{ title: "三大法人買賣金額彙總表", date: "115/12/09", fields: ["單位名稱","買進金額(元)","賣出金額(元)","買賣超(元)"], data: [...] }] }
//      列：外資及陸資合計、　外資及陸資(不含自營商)、　外資自營商、投信、自營商合計、　自營商(自行買賣)、　自營商(避險)、三大法人合計*（名稱前有全形空白）。
//      還沒公布或休市：stat 仍是 ok、data 是空陣列、title 是空字串；頂層 date 與表格 date 只是照抄查詢的日期（查 2099/12/31 也回 188/12/31），不能拿來判斷有沒有資料。
//   2. 備援：櫃買中心 OpenAPI tpex_3insti_summary（只有最新一天）
//      https://www.tpex.org.tw/openapi/v1/tpex_3insti_summary → [{ Date: "1151209", Investor, PurchaseAmount, SaleAmount, Net }]（元），數字和 1. 相同。
//   不用舊版 https://www.tpex.org.tw/web/stock/3insti/3insti_summary/3itrdsum_result.php：同一天的數字和 1.、2. 不同
//   （舊版註明含權證等全部上櫃有價證券，自營商避險差很多），口徑不一致，不能拿來補。
import { getJSON, num, rocDate } from "./_tw.js";
import { pickTable } from "./daily.js";
import { marginPack } from "./official.js";
import { rowsOf } from "./oapi.js";
import { slowPart, mktDataStatus } from "./mktstats.js";
import { session } from "./quote.js";
import { holReady } from "./calendar.js";

export const INST_URL = d => `https://www.tpex.org.tw/www/zh-tw/insti/summary?type=Daily&date=${d.slice(0, 4)}/${d.slice(4, 6)}/${d.slice(6)}&response=json`;
export const INST_OAPI = "https://www.tpex.org.tw/openapi/v1/tpex_3insti_summary";
const dashed = d => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`;
const tpDay = ms => new Date(ms + 8 * 3600e3).toISOString().slice(0, 10);

// 單位名稱整個比對（和 market.js 的 parseBfi82u 同一個做法，#262 FIN-08）：去掉空白（含全形）、星號，全形括號轉半形
const name = v => String(v ?? "").replace(/[\s　*＊]/g, "").replace(/（/g, "(").replace(/）/g, ")");
// agg：來源的彙總列（任一個名稱）；parts：沒有彙總列時要加總的明細，每一組（同一列的不同寫法）都要找得到才加總
// 有彙總列優先用彙總列（來源本身的口徑，和上市一樣）；沒有彙總列、明細又缺一筆時回 null，不要只加到一半而靜默低估（#495 ChatGPT、Claude Code 審查 P2）
const ROWS = {
  foreign: { agg: ["外資及陸資合計", "外資及陸資"], parts: [["外資及陸資(不含自營商)", "外資及陸資(不含外資自營商)"], ["外資自營商"]] },
  trust: { parts: [["投信"]] },
  dealer: { agg: ["自營商合計", "自營商"], parts: [["自營商(自行買賣)"], ["自營商(避險)"]] },
  total: { parts: [["三大法人合計", "合計"]] },
};
// 一張「單位名稱、買進、賣出、買賣超」的表 → { foreign, trust, dealer, total }（億元）；認不得回 null
// 金額欄位要標明「(元)」才算：櫃買哪天改成千元、萬元時寧可回 null，也不要差 1000 倍
export function instOfTable(t) {
  if (!t || !Array.isArray(t.fields) || !Array.isArray(t.data) || !t.data.length) return { why: "empty" };
  const iN = t.fields.findIndex(f => /單位名稱|Investor/i.test(String(f))), iV = t.fields.findIndex(f => /買賣超|買賣差額|^Net$/i.test(String(f)));
  if (iN < 0 || iV < 0) return { why: "format" };
  if (!/\(元\)|（元）|^Net$/i.test(String(t.fields[iV]).replace(/\s/g, ""))) return { why: "unit", unitField: String(t.fields[iV]) };
  const val = alts => { const r = t.data.find(r => alts.includes(name(r[iN]))); return r ? num(r[iV]) : null; }; // 找不到或不是數字都是 null
  const yi = v => +(v / 1e8).toFixed(2);
  const pick = ({ agg, parts }) => {
    const a = agg ? val(agg) : null; if (a != null) return yi(a);
    const v = parts.map(val); return v.some(x => x == null) ? null : yi(v.reduce((s, x) => s + x, 0));
  };
  const out = Object.fromEntries(Object.entries(ROWS).map(([k, rule]) => [k, pick(rule)]));
  return Object.values(out).some(v => v != null) ? { v: out } : { why: "format" };
}
// 新版網站某一天（d＝YYYYMMDD）的回應 → { date, v } 或 { why: "empty"（還沒公布、休市）| "mismatch"（回的是別天）| "unit" | "format" }
export function parseTpexInsti(j, d) {
  if (!j || (j.stat && !/ok/i.test(j.stat))) return { why: "format" };
  const t = pickTable(j, /單位名稱/, /買賣超|買賣差額/); if (!t) return { why: Array.isArray(j.tables) ? "empty" : "format" };
  if (!t.data?.length) return { why: "empty" };
  // 表格日期（民國）要等於查詢的日期；沒有日期也不收，免得把別天的數字標成今天
  const got = rocDate(t.date) || rocDate(j.date);
  if (!got) return { why: "mismatch", got: null };
  if (d && got !== dashed(d)) return { why: "mismatch", got };
  const r = instOfTable(t); return r.v ? { date: got, v: r.v } : r;
}
// OpenAPI tpex_3insti_summary → { date, v } 或 { why }；每一列的 Date 都要同一天
export function parseTpexInstiOapi(rows) {
  if (!Array.isArray(rows) || !rows.length) return { why: "empty" };
  const ds = [...new Set(rows.map(r => rocDate(r?.Date)))];
  if (ds.length !== 1 || !ds[0]) return { why: "mismatch", got: ds.filter(Boolean).join(",") || null };
  const r = instOfTable({ fields: ["單位名稱", "買賣超(元)"], data: rows.map(x => [x.Investor, x.Net]) });
  return r.v ? { date: ds[0], v: r.v } : r;
}

const WHY = { empty: "還沒公布或休市", mismatch: "回應日期和查詢日期不同", unit: "金額單位不是元", format: "格式不認得" };
// 最近有資料的一天：新版網站從今天往前找（最多 5 個平日），同時抓 OpenAPI；兩邊都有就用日期新的，同一天用新版網站。
// 新版網站連線失敗（逾時、HTTP 錯誤）就不再往前試，交給 OpenAPI，避免每一天都等到逾時。
// 回 { date, source, foreign, trust, dealer, total } 或 { error }
export async function tpexInstLatest({ now = Date.now(), fetchJson = getJSON } = {}) {
  const today = tpDay(now), notes = [];
  const site = (async () => {
    const t = new Date(now + 8 * 3600e3);
    for (let k = 0, n = 0; k < 8 && n < 5; k++) {
      const day = new Date(t.getTime() - k * 864e5); if (day.getUTCDay() % 6 === 0) continue; n++;
      const d = day.toISOString().slice(0, 10).replace(/-/g, "");
      let j; try { j = await fetchJson(INST_URL(d), 8000); } catch (e) { notes.push(`新版網站 ${dashed(d)}：${String(e?.message || e).slice(0, 60)}`); return null; }
      const r = parseTpexInsti(j, d);
      if (r.v) return { ...r, source: "櫃買中心 三大法人買賣金額彙總表" };
      if (r.why !== "empty") notes.push(`新版網站 ${dashed(d)}：${WHY[r.why]}${r.got ? `（${r.got}）` : ""}`);
    }
    return null;
  })();
  const oapi = (async () => {
    try { const r = parseTpexInstiOapi(await fetchJson(INST_OAPI, 12000)); if (r.v && r.date <= today) return { ...r, source: "櫃買中心 OpenAPI tpex_3insti_summary" }; notes.push(`OpenAPI：${r.v ? `日期 ${r.date} 晚於今天` : WHY[r.why]}`); }
    catch (e) { notes.push(`OpenAPI：${String(e?.message || e).slice(0, 60)}`); }
    return null;
  })();
  const [a, b] = await Promise.all([site, oapi]);
  const best = a && (!b || a.date >= b.date) ? a : b;
  if (!best) return { error: notes.join("；") || "櫃買中心最近幾天都沒有資料" };
  return { date: best.date, source: best.source, ...best.v };
}

// 上櫃融資融券合計（張）：marginPack 的 tot 上櫃列 [市場, 融資餘額, 融資增減, 融券餘額, 融券增減]；資料日期每列要一致
export function tpexMarginTotal(rows) {
  if (!Array.isArray(rows) || !rows.length) return { error: "櫃買中心融資融券沒有資料" };
  const all = rows.map(r => rocDate(r?.Date));
  if (all.some(d => !d)) return { error: "櫃買中心融資融券格式不認得（有列的資料日期無法解析）" }; // 有一列日期讀不出來就整份不收，不能只拿其餘的列（#495 審查 P2／P3）
  const ds = [...new Set(all)];
  if (ds.length !== 1) return { error: `櫃買中心融資融券資料日期不一致（${ds.join(",")}）` };
  const p = marginPack([], rows), tot = p.tot.find(x => x[0] === "上櫃");
  if (!p.up.length || !tot) return { error: "櫃買中心融資融券格式不認得" };
  const [, finBal, finChg, shortBal, shortChg] = tot;
  return { date: ds[0], source: "櫃買中心 OpenAPI tpex_mainboard_margin_balance", finBal, finChg, shortBal, shortChg };
}
const marginLatest = async (getRows = () => rowsOf("tpex", "/tpex_mainboard_margin_balance")) => {
  try { return tpexMarginTotal(await getRows()); } catch (e) { return { error: `櫃買中心融資融券：${String(e?.message || e).slice(0, 60)}` }; }
};

// 組回應（handler 與測試共用）：每一塊各自抓、各自降級；兩塊都拿不到才 ok: false
export async function tpexStats({ now = Date.now(), open = false, fetchJson = getJSON, marginRows, memo } = {}) {
  const fetchedAt = new Date(now).toISOString(), today = tpDay(now);
  const slow = (key, fn) => (memo ? slowPart(key, fn, open, now, memo.M, memo.F) : slowPart(key, fn, open, now));
  const [i, m] = await Promise.all([slow("tpexInst", () => tpexInstLatest({ now, fetchJson })), slow("tpexMargin", () => marginLatest(marginRows))]);
  const tag = (v, unit, updateMode) => (v && !v.error ? { ...v, dataDate: v.date, sourceTime: null, updateMode, unit, fetchedAt, dataStatus: mktDataStatus(v.date, { today, open }) } : null);
  const inst = tag(i, "億元", "after_close"), margin = tag(m, "張", "after_close");
  const missing = [...(inst ? [] : ["inst"]), ...(margin ? [] : ["margin"])];
  const errors = Object.fromEntries([["inst", i], ["margin", m]].filter(([, v]) => !v || v.error).map(([k, v]) => [k, v?.error || "沒有資料"]));
  const base = { fetchedAt, market: "上櫃", inst, margin, missing, ...(missing.length ? { errors } : {}), datesMatch: inst && margin ? inst.date === margin.date : null };
  if (!inst && !margin) return { ok: false, error: "暫時拿不到櫃買中心的三大法人與融資融券資料", ...base };
  return { ok: true, ...base };
}

// 快取比照 /api/mktstats：盤中 15 秒（實際資料盤中由 slowPart 在同一執行個體共用 10 分鐘）、盤後 10 分鐘；全部拿不到不讓 CDN 快取
export const cacheHeader = (out, open) => (out.ok ? (open ? "s-maxage=15, stale-while-revalidate=15" : "s-maxage=600, stale-while-revalidate=1800") : null);
export default async function handler(req, res) {
  await holReady();
  const open = session() === "open";
  const out = await tpexStats({ open });
  const c = cacheHeader(out, open); res.setHeader("Cache-Control", c || "no-store");
  return res.status(200).json(out);
}
