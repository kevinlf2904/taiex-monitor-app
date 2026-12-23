// 資料過期告警（.github/workflows/data-stale-alert.yml 用）：每支資料 workflow 在 main 跑完（成功或失敗）後執行一次，
// 直接讀 repo 內 learner/data/ 各檔「檔案裡寫的資料日期」，過期、缺檔、壞檔就更新同一則 Issue；恢復後改成「已恢復」，不自動關閉。
// 和 sched-alert 的差別：sched-alert 看 workflow 成敗；這支看資料本身（排程顯示成功、但來源沒給新資料時，只有這支會發現）。
// 不看 git commit 時間、不抓線上網站的資料檔。唯一連外的是休市日表：沿用 api/_lib/calendar.js（證交所開休市日期），不另外存一份。
// 每個檔案的規則與不檢查的理由：下面的 RULES、EXCLUDED；說明見 docs/data-stale-alert.md。
// 用法：node scripts/data-stale-alert.mjs [--now=2026-12-23T10:00:00+08:00]   只印結果（預設，不呼叫 GitHub）
//       node scripts/data-stale-alert.mjs --write                             寫 Issue（只有 main 上的 workflow_run 可以，其他環境直接失敗）
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { closedHol, decHol, holFill } from "../api/_lib/calendar.js";
import { isTradeDay, tpDate } from "./health-check.mjs";

const REPO = "kevinlf2904/taiex-monitor-app";
export const MARK = "<!-- data-stale-alert -->"; // 辨識同一則 Issue 的固定標記
const OK_MARK = "<!-- data-stale-alert:recovered -->";
export const LABEL = { name: "data-stale", color: "d93f0b", description: "learner/data 資料過期（data-stale-alert 自動更新同一則）" };
const TITLE = "資料過期告警", TITLE_OK = "資料過期告警（已恢復）";
const OPEN_MIN = 9 * 60, CLOSE_MIN = 13 * 60 + 30; // 期限 09:00；現貨收盤 13:30

// ---------- 日期 ----------
const addDays = (iso, k) => new Date(Date.parse(iso + "T00:00:00Z") + k * 864e5).toISOString().slice(0, 10);
const tpMin = d => { const t = new Date(+d + 8 * 3600e3); return t.getUTCHours() * 60 + t.getUTCMinutes(); };
// 最近一個已經過了的台北 09:00 是哪一天
const lastNine = now => (tpMin(now) >= OPEN_MIN ? tpDate(now) : addDays(tpDate(now), -1));
const validIso = s => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00Z")) && new Date(s + "T00:00:00Z").toISOString().slice(0, 10) === s;
const weekOf = iso => Math.floor((Date.parse(iso + "T00:00:00Z") / 864e5 + 3) / 7); // 週一開始的一週

// 休市日曆：state(日期) → "trade"／"closed"／"unknown"。交易日判斷沿用 health-check 的 isTradeDay（星期六日一律不是交易日，補班日也一樣）、
// closedHol（「最後／開始交易日」不算休市）、holFill（12 月已換成明年的表時補今年 12/25，#405、#413）。
// 表裡沒有那一年就是「不知道」，不能當成沒有假日；只有明年的表時，沿用既有規則只能推出今年 12 月。
export function makeCal(hol) {
  let L = (Array.isArray(hol) ? hol : []).filter(x => validIso(x?.date));
  const has = y => L.some(x => x.date.startsWith(y) && !decHol(y).includes(x.date)), years = [...new Set(L.map(x => x.date.slice(0, 4)))].filter(has); // 只有補上的 12/25 不算有那一年
  for (const y of years) { const p = String(y - 1); if (!years.includes(p)) L = holFill(L, Date.parse(`${p}-12-31T12:00:00+08:00`)); }
  const closed = new Set(closedHol(L).map(x => x.date)), known = iso => { const y = iso.slice(0, 4); return years.includes(y) || (iso.slice(5, 7) === "12" && years.includes(String(+y + 1))); };
  return { state: iso => (!isTradeDay(iso, closed) ? "closed" : known(iso) ? "trade" : "unknown") };
}
const WEEKDAYS = { state: iso => (isTradeDay(iso, new Set()) ? "trade" : "closed") }; // 假設平日都開盤：只用來算「最晚可能要到哪一天」
// iso（含）以前最近的交易日；遇到不知道的日子回 { unknown }
function tradeOnOrBefore(cal, iso) {
  for (let k = 0; k < 30; k++) { const d = addDays(iso, -k), s = cal.state(d); if (s === "unknown") return { unknown: d }; if (s === "trade") return { date: d }; }
  return { unknown: iso };
}
const before = (cal, iso) => tradeOnOrBefore(cal, addDays(iso, -1));
// 收盤類：最近一個已過 09:00 的交易日 T，它的前一個交易日 D 的資料必須到了。lag＝來源固定晚幾個交易日
export function requiredClose(cal, now, lag = 0) {
  const T = tradeOnOrBefore(cal, lastNine(now)); if (T.unknown) return T;
  let D = before(cal, T.date); for (let k = 0; k < lag && D.date; k++) D = before(cal, D.date);
  return D.unknown ? D : { date: D.date, deadline: T.date };
}
// 週資料：某一週最後一個交易日 D 的資料，到下一個交易日 T 09:00 必須到
export function requiredWeek(cal, now) {
  let T = tradeOnOrBefore(cal, lastNine(now));
  for (let k = 0; k < 15 && T.date; k++) { const D = before(cal, T.date); if (D.unknown) return D; if (weekOf(D.date) !== weekOf(T.date)) return { date: D.date, deadline: T.date }; T = D; }
  return { unknown: T.unknown || tpDate(now) };
}
// 定期公布（和交易日無關）：從最近的期別往回找第一個期限已過的。list(k)＝往回第 k 期 { date, deadline }
const requiredPeriod = (now, list) => { const n = lastNine(now); for (let k = 0; k < 12; k++) { const p = list(k); if (p.deadline <= n) return p; } };
const ymAdd = (ym, k) => { const n = +ym.slice(0, 4) * 12 + +ym.slice(5, 7) - 1 + k; return `${Math.floor(n / 12)}-${String(n % 12 + 1).padStart(2, "0")}`; };
const qOf = iso => `${iso.slice(0, 4)}Q${Math.ceil(+iso.slice(5, 7) / 3)}`, qAdd = (q, k) => { const n = +q.slice(0, 4) * 4 + +q[5] - 1 + k; return `${Math.floor(n / 4)}Q${n % 4 + 1}`; };
const qFiled = q => { const y = +q.slice(0, 4); return [`${y}-05-15`, `${y}-08-14`, `${y}-11-14`, `${y + 1}-03-31`][q[5] - 1]; };
const qEnd = q => addDays(ymAdd(`${q.slice(0, 4)}-${String(q[5] * 3).padStart(2, "0")}`, 1) + "-01", -1);

// ---------- 規則的種類：parse(原始值) → { d 比較用的值, at 時間點 } 或 null；need(cal, now, 欄位) → { date, deadline } 或 { unknown } ----------
const asDate = v => (validIso(v) ? { d: v } : null);
const asTime = v => { // 執行時間：ISO 字串或毫秒；也接受只有日期
  if (validIso(v)) return { d: v };
  const t = typeof v === "number" && v > 1e12 ? v : typeof v === "string" && /^\d{4}-\d{2}-\d{2}T/.test(v) ? Date.parse(v) : NaN;
  return Number.isNaN(t) ? null : { d: tpDate(new Date(t)), at: t };
};
const TYPES = {
  close: { parse: asDate, need: (cal, now, f) => requiredClose(cal, now, f.lag) },
  // 檔案沒有資料日期、只有產生時間：收盤（13:30）以後跑的才算有當天的收盤資料
  run: { parse: v => { const t = asTime(v); return t?.at && tpMin(t.at) < CLOSE_MIN ? { ...t, d: addDays(t.d, -1) } : t; }, need: (cal, now) => requiredClose(cal, now) },
  week: { parse: asDate, need: requiredWeek },
  // 日曆天：日期 X 的資料用到 X＋days 天的 09:00
  age: { parse: asTime, need: (cal, now, f) => ({ date: addDays(lastNine(now), 1 - f.days), deadline: lastNine(now) }) },
  // 月營收：次月 10 日前公告（遇假日順延），寬限到 16 日 09:00（最長的農曆春節順延也夠）
  ym: { parse: v => (typeof v === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(v) ? { d: v } : null), cur: iso => iso.slice(0, 7), need: (cal, now) => requiredPeriod(now, k => { const ym = ymAdd(tpDate(now).slice(0, 7), -k); return { date: ym, deadline: ymAdd(ym, 1) + "-16" }; }) },
  // 季報：法定期限 5/15、8/14、11/14、次年 3/31，寬限 7 天
  q: { parse: v => (typeof v === "string" && /^\d{4}Q[1-4]$/.test(v) ? { d: v } : null), cur: qOf, need: (cal, now) => requiredPeriod(now, k => { const q = qAdd(qOf(tpDate(now)), -k); return { date: q, deadline: addDays(qFiled(q), 7) }; }) },
  // 13F：季底後 45 天內申報，寬限 5 天（假日順延）
  f13: { parse: asDate, need: (cal, now) => requiredPeriod(now, k => { const e = qEnd(qAdd(qOf(tpDate(now)), -k)); return { date: e, deadline: addDays(e, 50) }; }) },
};

// ---------- 每個檔案的規則 ----------
// file：檔名或樣式；workflow：產生它的 workflow；fields：要檢查的日期；why：依據；refs：這個檔列出、必須存在的其他檔；skip：不檢查的情況
const F = (label, type, get, opt = {}) => ({ label, type, get, ...opt });
const max = L => (L || []).filter(x => typeof x === "string").sort().at(-1);
const R = (file, workflow, why, fields, opt = {}) => ({ file, workflow, why, fields, ...opt });
const DAILY = { days: 2 }, WEEKLY = { days: 9 };
const revMax = j => max(Object.values(j).flatMap(v => Object.keys(v?.[2] || {})));
const revm = F("月營收", "ym", j => j.revm.at(-1).ym);
// 完整的一盤才算（盤中存到一半的不算）：日盤要到 13:30 以後、夜盤要到 04:30 以後
const session = (s, end) => j => max(j.sessions.filter(x => x.s === s && String(x.last).slice(11) >= end).map(x => x.k.slice(0, 10)));
const ETF_LATE = "(?:00646|00662|00757|00830|009828|00\\d+B)", ETF_US_DAILY = "(?:IWM|XLK)", untracked = (code, idx) => !!idx?.codes && !(code in idx.codes);
const etfRule = (re, why, opt, type = "close") => R(new RegExp(`^etf-hold/${re}\\.json$`), "etf-holdings", why, [F("持股日期", type, j => j.date, opt)], { skip: (file, json) => untracked(file.slice(9, -5), json("etf-hold/index.json")) });

export const RULES = [
  // 每日收盤類：交易日 D 的資料，下一個交易日 09:00 前要到
  R("twse.json", "twse-daily", "每個交易日 17:35、21:55 更新；snap 是各來源最新一份清單，日期不一，不檢查", [F("指數", "close", j => j.ix.rows.at(-1)[0]), F("類股", "close", j => j.sec.rows.at(-1)[0]), F("量值", "close", j => j.vol.at(-1)[0]), revm]),
  R("tpex.json", "tpex-daily", "每個交易日 17:25、21:45 更新；snap 同上不檢查", [F("指數", "close", j => j.ix.rows.at(-1)[0]), F("量值", "close", j => j.vol.at(-1)[0]), F("權證", "close", j => j.wt.rows.at(-1)[0]), F("黃金", "close", j => j.gold.at(-1)[0]), revm]),
  R("market/after.json", "market-after", "每個交易日 17:40、21:30 更新", [F("排行", "close", j => j.date), F("法人資券歷史", "close", j => j.hist.at(-1).d), F("外資持股", "close", j => j.frDate)]),
  R("market/margin.json", "market-after", "每個交易日 17:40、21:30 更新", [F("融資增減", "close", j => j.date), F("上市", "close", j => j.markets.twse.date), F("上櫃", "close", j => j.markets.tpex.date)]),
  R("market/breadth.json", "market-breadth", "每個交易日 14:55、20:20 更新", [F("漲跌家數", "close", j => j.rows.at(-1)[0])]),
  R("market/hilo.json", "market-hilo", "每個交易日 14:45、20:10 更新", [F("收盤價", "close", j => String(j.days[0]).replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3"))]),
  R("chipx.json", "chipx", "每個交易日 19:50 更新；Put/Call 比的來源固定較慢，容許再晚 2 個交易日", [F("借券當沖", "close", j => j.date), F("選擇權未平倉", "close", j => j.txo.date), F("Put/Call 比", "close", j => j.pcr.at(-1)[0], { lag: 2 })]),
  R("fut1m/TXF/index.json", "fut-1m", "日盤 14:05、夜盤隔天 05:20 存檔；只算存完整的盤，夜盤當天 05:00 才收，容許再晚 1 個交易日", [F("日盤", "close", session("day", "13:30")), F("夜盤", "close", session("night", "04:30"), { lag: 1 })], { refs: j => j.sessions.map(x => `fut1m/TXF/${x.k}.json`) }),
  R("pattern-today.json", "market-scan", "每個交易日 16:10、21:40 更新", [F("型態", "close", j => j.date)]),
  R("event-study.json", "market-scan", "每個交易日 16:10、21:40 更新", [F("事件回測", "close", j => j.to)]),
  R("theme-corr.json", "market-scan", "每個交易日 16:10、21:40 更新", [F("題材連動", "close", j => j.to)]),
  R("signal-study.json", "market-scan", "每個交易日 16:10、21:40 更新", [F("訊號回測", "close", j => j.to)]),
  R("tw-officials.json", "tw-officials", "收盤價每個交易日 16:45 更新；廉政專刊出刊日不固定，不檢查", [F("持股收盤價", "close", j => j.pxDate)]),
  // 每個交易日更新、但檔案裡沒有逐日的資料日期：用檔案裡的產生時間
  R("etf-yield.json", "etf-yield", "每個交易日 16:20 重算；檔案只有產生時間", [F("產生時間", "run", j => j.updated)]),
  R("insider.json", "insider", "每個交易日 18:45 更新；申報日依公司申報，容許再晚 2 個交易日", [F("產生時間", "run", j => j.updated), F("最新申報日", "close", j => max(j.rows.map(r => r.d)), { lag: 2 })]),
  R("earn-hist.json", "earn-hist", "跟在 twse-daily、tpex-daily 之後重算；月營收、季報依法定公告期限", [F("產生時間", "run", j => j.updated), F("月營收", "ym", j => j.streak.ym), F("三率", "q", j => j.pm.q)]),
  R("earn-pm.json", "earn-hist", "季報：法定公告期限後寬限 7 天", [F("最新一季", "q", j => max([...Object.keys(j.sii || {}), ...Object.keys(j.otc || {})]))]),
  R("twse-rev.json", "twse-daily", "月營收：次月 10 日前公告，寬限到 16 日", [F("最新月份", "ym", revMax)]),
  R("tpex-rev.json", "tpex-daily", "月營收：次月 10 日前公告，寬限到 16 日", [F("最新月份", "ym", revMax)]),
  // ETF 持股：依實際公布頻率分組（用 2026-11～12 每天 09:00 的 git 紀錄核對）
  R("etf-hold/index.json", "etf-holdings", "每個交易日 19:20 更新", [F("產生時間", "run", j => j.updated)], { refs: j => Object.keys(j.codes).map(c => `etf-hold/${c}.json`) }),
  etfRule(ETF_LATE, "海外與債券 ETF：投信晚一個交易日公布", { lag: 1 }),
  etfRule(`(?!${ETF_LATE}\\.)00\\w+`, "台股 ETF：每個交易日公布"),
  etfRule(ETF_US_DAILY, "美股 ETF（來源每日更新）：容許 10 天，含美股假日", { days: 10 }, "age"),
  etfRule(`(?!${ETF_US_DAILY}\\.)[A-Z]+`, "美股 ETF（來源只給月底持股，Vanguard 約再晚一個月）：容許 75 天", { days: 75 }, "age"),
  // 每週
  R("tdcc/meta.json", "tdcc", "集保每週公布週底資料，週六 10:20 更新", [F("資料週", "week", j => j.date)]),
  R("tdcc/rank.json", "tdcc", "和 meta.json 同一次產生", [F("資料週", "week", j => j.date)], { refs: j => j.shards.map(s => `tdcc/${s}.json`) }),
  R("etf-annual.json", "etf-annual", "每週一重算；檔案只有產生時間，容許 9 天", [F("產生時間", "age", j => j.updated, WEEKLY)]),
  R("tpex-ic.json", "tpex-ic", "每週日更新；檔案只有產生時間，容許 9 天", [F("產生時間", "age", j => j.updated, WEEKLY)]),
  // 每天（含週末）或一天多次：漏一整天，第二天 09:00 算過期
  R("congress.json", "congress", "每天 07:37 更新；議員申報日不固定，用產生時間", [F("產生時間", "age", j => j.updated, DAILY)]),
  R("f13.json", "sec13f", "每天 08:17 檢查；13F 季底後 45 天內申報，寬限 5 天", [F("產生時間", "age", j => j.updated, DAILY), F("最新一季", "f13", j => max(j.funds.map(x => x.period)))]),
  R("f13-hist.json", "sec13f", "13F 季底後 45 天內申報，寬限 5 天", [F("最新一季", "f13", j => max(Object.values(j).flatMap(x => x.periods.map(p => p.period))))]),
  R("macro.json", "macro", "每 6 小時更新；另看兩個每日數列（FRED 晚 1～4 天，容許 10 天），月／季數列與已停更的數列不逐一檢查", [F("產生時間", "age", j => j.at, DAILY), ...["DGS10", "VIXCLS"].map(id => F(id, "age", j => j.series.find(x => x.id === id).last[0], { days: 10 }))]),
  R("macro-news.json", "macro-news", "平日每小時、週末每 6 小時更新", [F("產生時間", "age", j => j.updated, DAILY), F("最新一天", "age", j => max(j.days.map(x => x.date)), DAILY)]),
  R("industry-news.json", "industry-news", "每天 07:20 更新", [F("更新日", "age", j => j.updated, DAILY)]),
  R("podcast/index.json", "podcast-sync", "每 3 小時更新；節目出刊日不固定，用產生時間", [F("產生時間", "age", j => j.updated, DAILY)]),
  R("poly-history.json", "poly-history", "每天 07:37 更新", [F("產生時間", "age", j => j.updated, DAILY)]),
  R("poly-zh.json", "poly-translate", "每天 07:23 更新", [F("產生時間", "age", j => j.updated, DAILY)]),
  R("us-earn.json", "us-earn", "每天 06:23、21:23 更新", [F("產生時間", "age", j => j.at, DAILY)]),
  R("us-earn-hist.json", "us-earn", "每天 06:23、21:23 更新", [F("產生時間", "age", j => j.updated, DAILY)]),
  // 有新內容才寫檔：分不出「沒有新公告」和「抓不到」，只能放寬
  R("etf-divmix.json", "etf-divmix", "有新的配息公告才寫檔（實際間隔 1～4 天），容許 14 天", [F("更新日", "age", j => j.updated, { days: 14 })]),
  R("confai.json", "confai-sync", "有新的法說會簡報才寫檔，法說會有淡季，容許 45 天", [F("產生時間", "age", j => j.updated, { days: 45 })]),
];
// 不檢查資料日期的檔案（仍檢查存在與 JSON 是否完整）
export const EXCLUDED = [
  { file: /^fut1m\/TXF\/\d{4}-\d{2}-\d{2}-(day|night)\.json$/, why: "單一盤的歷史檔，存完不再變；最新一盤由 fut1m/TXF/index.json 檢查" },
  { file: /^tdcc\/\d{2}\.json$/, why: "和 tdcc/meta.json、rank.json 同一次產生，由那兩個檔代表；下市商品的最後日期本來就停住" },
  { file: "tdcc/bf.json", why: "補歷史的進度紀錄，只有手動補歷史時才變" },
  { file: "congress-docs.json", why: "已讀過的申報編號，沒有日期；和 congress.json 同一次產生" },
  { file: "tw-officials-docs.json", why: "已讀過的期別編號，沒有資料日期；和 tw-officials.json 同一次產生" },
  { file: "f13-cusip.json", why: "CUSIP 對股票代號的對照表，沒有日期；和 f13.json 同一次產生" },
  { file: /^congress-arch\/(index|\d{4})\.json$/, why: "手動補的往年資料，補完就不再更新" },
  { file: /^insider-arch\/(index|\d{4})\.json$/, why: "手動補的往年資料，補完就不再更新" },
  { file: "podcast/shows.json", why: "人工維護的節目清單，不是排程產物" },
  { file: "poll-policy.json", why: "人工維護的輪詢設定，不是排程產物" },
];

// ---------- 檢查 ----------
const show = v => (v === undefined ? "（沒有）" : typeof v === "string" ? v || "（空字串）" : JSON.stringify(v) ?? String(v));
// source：{ list() → learner/data 底下的檔名, read(檔名) → 內容或 null }。回傳 { problems, checked }
export function checkAll({ list, read, now, hol }) {
  const files = list(), have = new Set(files), cal = makeCal(hol), P = [], cache = new Map();
  const load = f => { if (!cache.has(f)) { let e; const t = have.has(f) ? read(f) : null; if (t == null) e = { kind: "missing" }; else try { e = { json: JSON.parse(t) }; } catch { e = { kind: "bad-json" }; } cache.set(f, e); } return cache.get(f); };
  const json = f => load(f).json, today = tpDate(now);
  const base = requiredClose(cal, now); let checked = 0;
  if (base.unknown) P.push({ file: "休市日表（證交所）", kind: "calendar", field: "", got: `沒有涵蓋 ${base.unknown.slice(0, 4)} 年（需要判斷 ${base.unknown}）`, want: "", deadline: "", workflow: "" });
  const all = [...RULES, ...EXCLUDED], ruleOf = f => all.find(r => (typeof r.file === "string" ? r.file === f : r.file.test(f)));
  const need = new Set(all.filter(r => typeof r.file === "string").map(r => r.file));
  for (const r of RULES) if (r.refs) try { for (const f of r.refs(json(r.file))) need.add(f); } catch { /* 索引本身壞掉：下面檢查它的欄位時會報 */ }
  for (const file of [...new Set([...need, ...files])].sort()) {
    const r = ruleOf(file), e = load(file), row = x => { const same = P.find(p => p.file === file && p.kind === x.kind && p.got === x.got && p.want === x.want); if (same) same.field += `、${x.field}`; else P.push({ file, field: "", got: "", want: "", deadline: "", workflow: r?.workflow || "", ...x }); };
    if (!r) { row({ kind: "unregistered" }); continue; }
    if (e.kind) { row({ kind: e.kind }); continue; }
    if (!r.fields || r.skip?.(file, json)) continue;
    checked++;
    for (const f of r.fields) {
      const T = TYPES[f.type]; let raw; try { raw = f.get(e.json); } catch { raw = undefined; }
      const v = T.parse(raw), got = show(raw);
      if (!v) { row({ kind: "no-date", field: f.label, got }); continue; }
      if (v.at ? v.at > +now + 5 * 60e3 : v.d > (T.cur ? T.cur(today) : today)) { row({ kind: "future", field: f.label, got, want: `不晚於 ${T.cur ? T.cur(today) : today}` }); continue; }
      const N = T.need(cal, now, f);
      if (N.unknown) { const upper = T.need(WEEKDAYS, now, f); if (v.d < upper.date) row({ kind: "unknown", field: f.label, got: v.d, want: `最晚 ${upper.date}，休市日不明` }); continue; } // 假設平日都開盤也夠新，就不受休市日表影響
      if (v.d < N.date) row({ kind: "stale", field: f.label, got: v.d, want: N.date, deadline: `${N.deadline} 09:00` });
    }
  }
  return { problems: P, checked, files: files.length };
}
const ROOT = fileURLToPath(new URL("../learner/data/", import.meta.url));
export const diskSource = (root = ROOT) => ({
  list: () => readdirSync(root, { recursive: true, withFileTypes: true }).filter(e => e.isFile()).map(e => relative(root, join(e.parentPath, e.name)).replace(/\\/g, "/")).sort(),
  read: f => { try { return readFileSync(root + "/" + f, "utf8"); } catch { return null; } },
});

// 休市日表：直接呼叫網站同一支 API 的程式（和 scripts/monitor.mjs 一樣），拿不到重試，最後仍沒有就回空表，由 checkAll 報「沒有涵蓋」
async function callCalendar() {
  let out = null; const res = { setHeader() {}, status() { return res; }, json(o) { out = o; return res; } };
  await (await import("../api/_lib/calendar.js")).default({ method: "GET", query: { hol: "1" }, headers: {} }, res); return out;
}
export async function loadHolidays({ call = callCalendar, tries = 3, wait = 5000, log = () => {} } = {}) {
  for (let k = 1; k <= tries; k++) {
    try { const j = await call(); if (j?.holOk && Array.isArray(j.hol)) return j.hol; log(`休市日表第 ${k} 次沒有拿到`); } catch (e) { log(`休市日表第 ${k} 次失敗：${e.message}`); }
    if (k < tries) await new Promise(r => setTimeout(r, wait));
  }
  return [];
}

// ---------- Issue ----------
const KIND = { stale: "過期", missing: "檔案缺少", "bad-json": "JSON 壞掉", "no-date": "日期欄位缺少或格式錯", future: "日期在未來", calendar: "休市日表未涵蓋", unknown: "無法判斷（休市日表未涵蓋）", unregistered: "沒有登記規則" };
// 資料檔的內容不可信：去掉會破壞表格、變成提及或 HTML 的字元
const safe = s => String(s ?? "").replace(/[\r\n\t]+/g, " ").replace(/`/g, "'").replace(/\|/g, "／").replace(/@/g, "＠").replace(/</g, "＜").replace(/>/g, "＞").slice(0, 100);
const code = s => (s ? `\`${safe(s)}\`` : "—");
const FOOT = "\n---\n_data-stale-alert 自動產生（.github/workflows/data-stale-alert.yml、規則見 docs/data-stale-alert.md）；同一則原地更新，不會自動關閉。所有資料 workflow 都沒有執行時，這個檢查也不會執行。_";
const MAX_ROWS = 200;
// 內容只由異常決定，不寫檢查時間：內容沒變就不必重寫
export function report(problems, now) {
  if (!problems.length) return { title: TITLE_OK, body: [MARK, OK_MARK, `✅ 已恢復：台北 ${tpDate(now)} ${String(Math.floor(tpMin(now) / 60)).padStart(2, "0")}:${String(tpMin(now) % 60).padStart(2, "0")} 檢查時，learner/data 的資料都在期限內。之前的異常內容可看這則的編輯紀錄。`, FOOT].join("\n") };
  const rows = problems.slice(0, MAX_ROWS).map(p => `| ${code(p.file)} | ${safe(p.field) || "—"} | ${KIND[p.kind]} | ${code(p.got)} | ${safe(p.want) || "—"} | ${safe(p.deadline) || "—"} | ${code(p.workflow)} |`);
  return { title: TITLE, body: [MARK, `learner/data 有 ${problems.length} 項資料異常（日期取自檔案內容；期限是台北時間）：`, "", "| 檔案 | 區塊 | 狀態 | 目前資料日期 | 應有日期 | 期限 | 相關 workflow |", "|---|---|---|---|---|---|---|", ...rows,
    ...(problems.length > MAX_ROWS ? ["", `另有 ${problems.length - MAX_ROWS} 項未列出。`] : []), "", "臨時休市（颱風假）不在休市日表裡，隔天可能誤報，資料補上後會自動改成已恢復。", FOOT].join("\n") };
}
function ghCli(method, path, body) {
  return execFileSync("gh", ["api", "-X", method, path, ...(body ? ["--input", "-"] : [])], { encoding: "utf8", input: body ? JSON.stringify(body) : undefined, stdio: ["pipe", "pipe", "pipe"], maxBuffer: 64 << 20 });
}
// 找同一則（含已關閉）：先用標籤找，標籤被拿掉時再翻全部；只認 github-actions 自己開的，別人貼同樣標記不採用
function findIssue(api) {
  for (const q of [`&labels=${LABEL.name}`, ""]) for (let page = 1; ; page++) {
    const L = JSON.parse(api("GET", `/repos/${REPO}/issues?state=all&sort=created&direction=asc${q}&per_page=100&page=${page}`));
    const hit = L.find(i => !i.pull_request && i.user?.login === "github-actions[bot]" && String(i.body || "").includes(MARK)); if (hit) return hit;
    if (L.length < 100) break;
  }
  return null;
}
const norm = s => String(s || "").replace(/\r\n/g, "\n").trim();
export function syncIssue({ api, problems, now }) {
  const issue = findIssue(api), { title, body } = report(problems, now), patch = b => api("PATCH", `/repos/${REPO}/issues/${issue.number}`, b);
  if (!problems.length) { if (!issue || norm(issue.body).includes(OK_MARK)) return "none"; patch({ title, body }); return "recover"; }
  if (!issue) {
    try { api("POST", `/repos/${REPO}/labels`, LABEL); } catch { /* 已經有這個標籤（422）就沿用 */ }
    api("POST", `/repos/${REPO}/issues`, { title, body, labels: [LABEL.name] }); return "open";
  }
  if (issue.state === "closed") { patch({ title, body, state: "open" }); return "reopen"; }
  if (issue.title === title && norm(issue.body) === norm(body)) return "none";
  patch({ title, body }); return "update";
}
// 只有正式 repo 的 main、由 workflow_run 觸發的 Actions 執行可以寫；本機與 PR CI 一律只能 dry-run
export function assertWritable(env) {
  if (!(env.GITHUB_ACTIONS === "true" && env.GITHUB_REF === "refs/heads/main" && env.GITHUB_EVENT_NAME === "workflow_run" && env.GITHUB_REPOSITORY === REPO)) throw new Error("這個環境不能寫 Issue：--write 只給 main 上的 data-stale-alert workflow 用");
}

export async function main({ env = process.env, argv = process.argv.slice(2), source = diskSource(), now, holidays, api = ghCli, log = console.log } = {}) {
  const bad = argv.filter(a => a !== "--write" && !a.startsWith("--now=")), write = argv.includes("--write"), at = argv.find(a => a.startsWith("--now="));
  if (bad.length || (write && at)) throw new Error(`不認得的參數：${argv.join(" ")}`);
  if (write) assertWritable(env);
  now ??= at ? new Date(at.slice(6)) : new Date(); if (Number.isNaN(+now)) throw new Error("--now 的時間格式不對");
  const hol = await (holidays ? holidays() : loadHolidays({ log })), r = checkAll({ ...source, now, hol });
  const n = new Date(+now + 8 * 3600e3).toISOString().slice(0, 16).replace("T", " "), years = [...new Set(hol.map(x => x.date.slice(0, 4)))].join("、") || "沒有拿到";
  log(`資料過期檢查｜台北 ${n}｜休市日表 ${years}（${hol.length} 筆）｜${r.files} 個檔，${r.checked} 個檢查日期｜異常 ${r.problems.length} 項`);
  for (const p of r.problems) log(`❌ ${p.file}${p.field ? `〔${p.field}〕` : ""} ${KIND[p.kind]}｜目前 ${p.got || "—"}｜應有 ${p.want || "—"}｜期限 ${p.deadline || "—"}｜${p.workflow || "—"}`);
  if (!r.problems.length) log("✅ 全部在期限內");
  if (!write) { log("（dry-run：沒有呼叫 GitHub）"); return "dry-run"; }
  const act = syncIssue({ api, problems: r.problems, now }); log(`Issue：${act}`); return act;
}
if (import.meta.url === pathToFileURL(process.argv[1] || "").href) main().catch(e => { console.error(e.message); process.exit(1); });
