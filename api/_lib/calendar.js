// 理財行事曆（除權息）：給 learner/watch.html「大盤」的除權息行事曆使用。
// GET /api/calendar → { ok, rows: [{ date, code, name, kind, cash, stock, market }] }，依日期排序
// 來源：證交所「除權除息預告表」TWT48U（上市）、櫃買中心除權息預告（上櫃）；欄位名稱用關鍵字找，抓不到的市場就略過。
// 法說會：公開資訊觀測站「法人說明會一覽表」（本月與下個月，上市＋上櫃），回在 conf：[{ date, time, code, name, place, note, market }]
// 休市日：證交所「有價證券集中交易市場開（休）市日期」，回在 hol：[{ date, name, note }]

import { errText } from "./_err.js";
import { getJSON, num } from "./_tw.js";

const keyOf = (r, re) => Object.keys(r).find(k => re.test(String(k).replace(/\s/g, "")));
// 115年10月06日、115/10/06、1151006、20261006 → 2026-10-06
export function toIso(s) {
  const t = String(s ?? "").trim(); let m;
  if ((m = t.match(/^(\d{2,4})\D+(\d{1,2})\D+(\d{1,2})/))) { const y = +m[1] < 1911 ? +m[1] + 1911 : +m[1]; return `${y}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`; }
  if ((m = t.match(/^(\d{3})(\d{2})(\d{2})$/))) return `${+m[1] + 1911}-${m[2]}-${m[3]}`;
  if ((m = t.match(/^(\d{4})(\d{2})(\d{2})$/))) return `${m[1]}-${m[2]}-${m[3]}`;
  return null;
}
const kindOf = v => { const t = String(v ?? ""); return /權息/.test(t) ? "權息" : /權/.test(t) ? "除權" : /息/.test(t) ? "除息" : t.trim() || "除權息"; };
// { fields: [...], data: [[...]] } 或物件陣列，都轉成同一種格式
export function parseCalendar(j, market) {
  let rows = [];
  if (Array.isArray(j?.data) && Array.isArray(j?.fields)) { const f = j.fields.map(x => String(x).replace(/\s/g, "")); rows = j.data.map(r => Object.fromEntries(f.map((k, i) => [k, r[i]]))); }
  else if (Array.isArray(j?.tables)) { const t = j.tables.find(x => Array.isArray(x?.fields) && Array.isArray(x?.data)); if (t) return parseCalendar(t, market); }
  else if (Array.isArray(j)) rows = j;
  if (!rows.length) return [];
  const r0 = rows[0];
  const kD = keyOf(r0, /除權除?息日期|除權息日期|^Date$|ExDividendDate|ExRightsDate/i), kC = keyOf(r0, /股票代號|證券代號|^代號$|^Code$|SecuritiesCompanyCode/i), kN = keyOf(r0, /^名稱$|股票名稱|證券名稱|公司名稱|^Name$|CompanyName/i);
  const kK = keyOf(r0, /^除權息$|權息|^Exdividend$|ExRightType|類別/i), kCash = keyOf(r0, /現金股利|CashDividend/i), kStock = keyOf(r0, /無償配股率|盈餘轉增資|股票股利|StockDividend/i);
  if (!kD || !kC) return [];
  return rows.map(r => ({ date: toIso(r[kD]), code: String(r[kC] ?? "").trim(), name: String(r[kN] ?? "").trim(), kind: kindOf(kK ? r[kK] : ""), cash: kCash ? num(r[kCash]) : null, stock: kStock ? num(r[kStock]) : null, market }))
    .filter(x => x.date && /^\d{4,6}[A-Z]?$/.test(x.code));
}

// 公開資訊觀測站回傳 HTML 表格：用表頭文字找欄位
const strip = h => String(h).replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
export function parseConf(html, market) {
  const rows = [...String(html || "").matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map(m => [...m[1].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)].map(c => strip(c[1])));
  const hi = rows.findIndex(r => r.some(c => /公司代號/.test(c)) && r.some(c => /日期/.test(c))); if (hi < 0) return [];
  const H = rows[hi], at = re => H.findIndex(c => re.test(c)), iC = at(/公司代號/), iN = at(/公司名稱/), iD = at(/日期/), iT = at(/時間/), iP = at(/地點/), iM = at(/擇要|訊息/);
  return rows.slice(hi + 1).filter(r => r.length >= H.length - 1).map(r => ({ date: toIso(String(r[iD] ?? "").split(/[至~ ]/)[0]), time: iT >= 0 ? r[iT] : "", code: String(r[iC] ?? "").trim(), name: iN >= 0 ? r[iN] : "", place: iP >= 0 ? String(r[iP]).slice(0, 60) : "", note: iM >= 0 ? String(r[iM]).slice(0, 160) : "", market }))
    .filter(x => x.date && /^\d{4,6}[A-Z]?$/.test(x.code));
}
export const parseHoliday = j => (Array.isArray(j) ? j : []).map(r => ({ date: toIso(r.Date), name: String(r.Name ?? "").trim(), note: String(r.Description ?? "").trim() })).filter(x => x.date);
// 證交所的休市日表也列了「開始交易日」「最後交易日」這種**有開盤**的日子，判斷休市要排除（learner/core.js 的 twHolSet 同一條規則）
export const closedHol = hol => (hol || []).filter(x => x?.date && !/開始交易|最後交易/.test(`${x.name || ""}${x.note || ""}`));
// 表裡有今年的日期才算拿到（抓失敗、格式變了都會是空的，不能當成「今年沒有假日」）。
// 例外：證交所 12 月就把表換成明年的（2026-12 實測，#405），所以 12 月時「只有明年的表」也算拿到，
// 但今年 12 月的假日要自己補：12/25 行憲紀念日（2025 年起恢復放假，2026-12-25 證交所休市；ChatGPT 審查 #413 P1），見 decHol。
// month 不給就只看今年（舊行為）。和 learner/core.js 的 twHolSet 同一條規則
export const holOk = (hol, year, month = 0) => { const ys = new Set((Array.isArray(hol) ? hol : []).filter(x => typeof x?.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x.date)).map(x => x.date.slice(0, 4)));
  return ys.has(String(year)) || (+month === 12 && ys.has(String(+year + 1))); };
// 12 月只拿到明年的表時，補上今年 12 月的國定假日：12/25 行憲紀念日；逢週六在前一個上班日（12/24）補假、逢週日在後一個上班日（12/26）補假
// （紀念日及節日實施條例的補假規則）。和 learner/core.js 的 twDecHol 同一條規則
export const decHol = year => { const wd = new Date(Date.UTC(+year, 11, 25)).getUTCDay(); return [`${year}-12-25`, ...(wd === 6 ? [`${year}-12-24`] : wd === 0 ? [`${year}-12-26`] : [])]; };
const tpYm = (now = Date.now()) => { const t = new Date(+now + 8 * 3600e3); return [String(t.getUTCFullYear()), t.getUTCMonth() + 1]; };
// 回給前端的 hol 也要補（看盤頁的「休市（行憲紀念日）」、今日市場的盤別都直接讀 W.cal.hol，只補伺服器的 HOL 不夠；Antigravity 驗證 #413）。
// 表裡有今年的日期就照表、不補
export const holFill = (hol, now = Date.now()) => { const [year, month] = tpYm(now), L = Array.isArray(hol) ? hol : [];
  if (!holOk(L, year, month) || L.some(x => String(x?.date || "").startsWith(year))) return L;
  return [...decHol(year).map(date => ({ date, name: date.endsWith("-25") ? "行憲紀念日" : "行憲紀念日補假", note: "證交所已換成明年的表，依紀念日補假規則補上" })), ...L]; };
const HOL_URL = "https://openapi.twse.com.tw/v1/holidaySchedule/holidaySchedule";
// 伺服器端的休市日快取（給 quote.js 的 session() 用）：12 小時更新一次，失敗 10 分鐘後再試；沒拿到就是「不知道」，session() 維持原本只看週末與時間的判斷
const HOL = { set: null, year: "", at: 0, failAt: 0, p: null };
export function holLoad(hol, now = Date.now()) {
  const [year, month] = tpYm(now);
  if (!holOk(hol, year, month)) return false;
  Object.assign(HOL, { set: new Set(closedHol(holFill(hol, now)).map(x => x.date)), year, at: now }); return true; // 12 月只拿到明年的表：holFill 補今年 12 月的假日
}
export function holWarm(now = Date.now()) {
  if (HOL.p || (HOL.set && now - HOL.at < 12 * 3600e3 && HOL.year === new Date(now + 8 * 3600e3).toISOString().slice(0, 4)) || now - HOL.failAt < 600e3) return HOL.p;
  return (HOL.p = getJSON(HOL_URL, 8000).then(parseHoliday).then(h => { if (!holLoad(h, now)) HOL.failAt = Date.now(); }).catch(() => { HOL.failAt = Date.now(); }).finally(() => { HOL.p = null; }));
}
// 判斷盤別前先等休市日表（最多 ms 毫秒）：只呼叫 holWarm() 不等的話，冷啟動第一次請求時表還沒回來，
// 平日國定假日會被當成開盤（ChatGPT 審查 #406 P1）。逾時就照舊只看星期與時間，不讓 API 卡住。
export async function holReady(ms = 1500, now = Date.now()) {
  const p = holWarm(now); if (!p) return;
  let t; await Promise.race([p, new Promise(r => { t = setTimeout(r, ms); })]); clearTimeout(t);
}
// "closed"：證交所公布休市；"trade"：清單裡沒有今天；"unknown"：還沒拿到清單（週末另外判斷）
export const holState = iso => (!HOL.set || !String(iso).startsWith(HOL.year) ? "unknown" : HOL.set.has(iso) ? "closed" : "trade");
async function confList() {
  const t = new Date(Date.now() + 8 * 3600e3), months = [[t.getUTCFullYear(), t.getUTCMonth() + 1]]; months.push(months[0][1] === 12 ? [months[0][0] + 1, 1] : [months[0][0], months[0][1] + 1]);
  const jobs = months.flatMap(([y, m]) => [["sii", "上市"], ["otc", "上櫃"]].map(([k, mk]) => fetch("https://mopsov.twse.com.tw/mops/web/ajax_t100sb02_1", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "Mozilla/5.0 (compatible; kline-school-learner)" },
    body: `encodeURIComponent=1&step=1&firstin=1&off=1&TYPEK=${k}&year=${y - 1911}&month=${String(m).padStart(2, "0")}`, signal: AbortSignal.timeout(12000) }).then(r => (r.ok ? r.text() : "")).then(h => parseConf(h, mk))));
  const r = await Promise.allSettled(jobs), seen = new Set();
  return r.flatMap(x => (x.status === "fulfilled" ? x.value : [])).filter(x => { const k = x.date + x.code; if (seen.has(k)) return false; seen.add(k); return true; }).sort((a, b) => a.date.localeCompare(b.date));
}

export default async function handler(req, res) {
  // ?hol=1：只要休市日（網頁一打開就要判斷今天有沒有開盤，不必等除權息、法說會）
  if (req.query?.hol) {
    const [year, month] = tpYm(), raw = await getJSON(HOL_URL, 12000).then(parseHoliday).catch(() => []), ok = holOk(raw, year, month), hol = holFill(raw);
    if (ok) holLoad(raw);
    res.setHeader("Cache-Control", ok ? "s-maxage=43200, stale-while-revalidate=86400" : "s-maxage=300, stale-while-revalidate=600");
    return res.status(200).json({ ok: true, hol, holOk: ok, source: "證交所" });
  }
  const tries = [
    ["上市", "https://www.twse.com.tw/rwd/zh/exRight/TWT48U?response=json"],
    ["上市", "https://openapi.twse.com.tw/v1/exchangeReport/TWT48U_ALL"],
    ["上櫃", "https://www.tpex.org.tw/openapi/v1/tpex_exright_prepost"],
  ];
  const [got, cf, hol] = await Promise.all([Promise.allSettled(tries.map(([m, u]) => getJSON(u, 12000).then(j => parseCalendar(j, m)))), confList().catch(() => []),
    getJSON(HOL_URL, 12000).then(parseHoliday).catch(() => [])]);
  const seen = new Set(), rows = [], errors = [];
  got.forEach((g, i) => { if (g.status !== "fulfilled") { errors.push(`${tries[i][0]}：${errText(g.reason)}`); return; }
    for (const r of g.value) { const k = r.date + r.code; if (!seen.has(k)) { seen.add(k); rows.push(r); } } });
  if (!rows.length && !cf.length) { res.setHeader("Cache-Control", "no-store"); return res.status(200).json({ ok: false, error: `拿不到除權息預告（${errors.join("；") || "沒有資料"}）` }); }
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.code.localeCompare(b.code));
  res.setHeader("Cache-Control", "s-maxage=3600, stale-while-revalidate=21600");
  const [year, month] = tpYm(), hOk = holOk(hol, year, month); if (hOk) holLoad(hol);
  return res.status(200).json({ ok: true, source: "證交所、櫃買中心除權除息預告；法說會：公開資訊觀測站；休市日：證交所", rows, conf: cf, hol: holFill(hol), holOk: hOk, errors });
}
