// 每日歷史存檔：把全市場「當天」的資料永久留下來，給以後的選股、籌碼策略回測用（網站不讀這些檔）。
// 網站用的檔案只留最近一段（日 K 130 天、法人排行 1 天、台指期 1 分 K 120 盤、新聞 400 則），過了就被覆寫；這裡每個交易日存一份。
// 放在 GitHub Release「history-<年>」，不進 git（#386）：
//   day-YYYY-MM-DD.json.gz   { v, d, sec: { 段落: { at, n, rows } } }；at＝最早拿到的時間（回測時用它判斷當時看不看得到；補歷史的有 bf: true，at 不是公布時間）
//     px.twse／px.tpex       代號 → [名稱, 開, 高, 低, 收, 成交股數, 成交金額]（原始價，沒有還原）
//     inst.twse／inst.tpex   代號 → [外資, 投信, 自營]（張）
//     margin.twse／.tpex     代號 → [融資餘額, 融資增減, 融券餘額, 融券增減]（張）
//     fr.twse                代號 → 外資持股比率 %
//     val.twse／val.tpex     代號 → [本益比, 淨值比, 殖利率 %]
//     rev                    代號 → [資料年月, 月營收（千元）, 年增 %]；公開資料當時的最新一份，只有每日模式有
//     news                   [{ date, title, summary, themes, source }]；只有每日模式有
//   fut1m-YYYY-MM.json.gz    { v, month, s: { 盤別: 1 分 K 檔的內容 } }
// 每一段都要「來源自己寫的日期」等於那一天、而且檔數夠才收；拿不到就空著，下次執行再補（回頭看 7 天），不會用別天的資料頂替。
//   node scripts/history.mjs                         每日模式（market-after.yml 在 main 上執行）
//   node scripts/history.mjs --from=D --to=D [--minutes=300]   補歷史（history-backfill.yml 手動執行）：由新到舊，已經齊全的跳過
//   --dry  只抓、只印統計，不讀寫 Release
import { readFile, readdir, writeFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { gzipSync, gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getJSON, num } from "../api/_lib/_tw.js";
import { parseInst, pickTable, extractTwseRwdDate, extractTpexDate, isValidIsoDate } from "../api/_lib/daily.js";
import { parseRevenue } from "../api/_lib/screen.js";
import { marginSide, parseQfiis } from "./market-after.mjs";

const L = f => fileURLToPath(new URL(`../learner/data/${f}`, import.meta.url)), run = promisify(execFile);
const sleep = ms => new Promise(r => setTimeout(r, ms));
export const MIN = 200; // 全市場一段少於這個檔數，多半是來源還沒公布完整
export const NEED = ["px.twse", "px.tpex", "inst.twse", "inst.tpex", "margin.twse", "margin.tpex", "fr.twse"]; // 這些都有才算齊全；估值、營收、新聞是附加的
const clean = s => String(s ?? "").replace(/\s|<[^>]+>/g, ""), isCode = c => /^(\d{4}|00\d{2,4}[A-Z]?)$/.test(c);
export const isoTw = ms => new Date(ms + 8 * 3600e3).toISOString().slice(0, 10);
const addDay = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10), wkend = d => new Date(d).getUTCDay() % 6 === 0;
const ymd = d => d.replace(/-/g, ""), slash = d => d.replace(/-/g, "/"), roc = d => `${+d.slice(0, 4) - 1911}/${d.slice(5, 7)}/${d.slice(8)}`;

// ---------- 解析 ----------
const col = (f, ...res) => { for (const re of res) { const i = f.findIndex(x => re.test(x)); if (i >= 0) return i; } return -1; };
export function parsePx(j) { // 收盤行情（含開高低）：代號 → [名稱, 開, 高, 低, 收, 股數, 金額]；當天沒成交（收盤「--」）的不收
  const t = pickTable(j, /代號/, /收盤/, /開盤/); if (!t) return new Map();
  const f = t.fields.map(clean), I = [col(f, /名稱/), col(f, /^開盤/), col(f, /^最高/), col(f, /^最低/), col(f, /^收盤/), col(f, /成交股數/), col(f, /成交金額/)], c0 = col(f, /代號/), out = new Map();
  if (I.slice(1, 6).some(i => i < 0)) return out; // 欄位名稱變了：整段不收，不要錯位
  for (const r of t.data) { const c = clean(r[c0]); if (!isCode(c)) continue; const v = I.map((i, k) => (i < 0 ? null : k ? num(r[i]) : clean(r[i]))); if (v[4] > 0) out.set(c, v); }
  return out;
}
export function parseVal(j) { // 本益比、淨值比、殖利率
  const t = pickTable(j, /代號/, /本益比/, /淨值比/); if (!t) return new Map();
  const f = t.fields.map(clean), c0 = col(f, /代號/), I = [col(f, /本益比/), col(f, /淨值比/), col(f, /殖利率/)], out = new Map();
  for (const r of t.data) { const c = clean(r[c0]); if (isCode(c)) out.set(c, I.map(i => (i < 0 ? null : num(r[i])))); }
  return out;
}
// 櫃買個股法人：欄位名稱可能是重複的「買進股數、賣出股數、買賣超股數」，名稱裡沒有「投信」，parseInst 認不出來。
// 這時依位置取：代號、名稱、外資(不含自營)、外資自營商、外資合計、投信、自營(自行)、自營(避險)、自營合計各三欄（買、賣、買賣超），最後是三大法人合計，共 24 欄。
// 位置是假設，所以每一列都用加總關係驗算（買−賣＝買賣超、小計、合計），有一列對不上就整段不收，不會存錯欄。外資取「不含自營商」，和上市同口徑
export function parseInstTpex(j) {
  const a = parseInst(j); if (a.size) return a;
  const t = pickTable(j, /代號/), out = new Map(); if (!t || t.fields.length !== 24) return out;
  for (const r of t.data) {
    const c = clean(r[0]); if (!isCode(c)) continue; const v = r.map((x, i) => (i < 2 ? null : num(x)));
    if (v.slice(2).some(x => x == null)) continue;
    const ok = [2, 5, 8, 11, 14, 17, 20].every(i => v[i] - v[i + 1] === v[i + 2]) && v[4] + v[7] === v[10] && v[16] + v[19] === v[22] && v[10] + v[13] + v[22] === v[23];
    if (!ok) return new Map();
    out.set(c, [v[4], v[13], v[22]].map(x => Math.round(x / 1000)));
  }
  return out;
}
const marginRows = (j, d, k) => { const m = marginSide(j, d, k); return new Map([...m.rows].map(([c, x]) => [c, [x.m, x.mChg, x.s, x.sChg]])); };
// 段落 → [網址（依序試）, 解析, 市場]
export const SOURCES = {
  "px.twse": [d => [`https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date=${ymd(d)}&type=ALLBUT0999&response=json`], parsePx, "twse"],
  "px.tpex": [d => [`https://www.tpex.org.tw/www/zh-tw/afterTrading/otc?date=${slash(d)}&type=EW&response=json`, `https://www.tpex.org.tw/www/zh-tw/afterTrading/dailyQuotes?date=${slash(d)}&response=json`], parsePx, "tpex"],
  "inst.twse": [d => [`https://www.twse.com.tw/rwd/zh/fund/T86?date=${ymd(d)}&selectType=ALLBUT0999&response=json`], parseInst, "twse"],
  "inst.tpex": [d => [`https://www.tpex.org.tw/www/zh-tw/insti/dailyTrade?type=Daily&sect=EW&date=${slash(d)}&response=json`, `https://www.tpex.org.tw/web/stock/3insti/daily_trade/3itrade_hedge_result.php?l=zh-tw&t=D&se=EW&d=${roc(d)}&o=json`], parseInstTpex, "tpex"],
  "margin.twse": [d => [`https://www.twse.com.tw/rwd/zh/marginTrading/MI_MARGN?date=${ymd(d)}&selectType=ALL&response=json`], (j, d) => marginRows(j, d, "twse"), "twse"],
  "margin.tpex": [d => [`https://www.tpex.org.tw/www/zh-tw/margin/balance?date=${slash(d)}&response=json`, `https://www.tpex.org.tw/web/stock/margin_trading/margin_balance/margin_bal_result.php?l=zh-tw&o=json&d=${roc(d)}`], (j, d) => marginRows(j, d, "tpex"), "tpex"],
  "fr.twse": [d => [`https://www.twse.com.tw/rwd/zh/fund/MI_QFIIS?date=${ymd(d)}&selectType=ALLBUT0999&response=json`], parseQfiis, "twse"],
  "val.twse": [d => [`https://www.twse.com.tw/rwd/zh/afterTrading/BWIBBU_d?date=${ymd(d)}&selectType=ALL&response=json`], parseVal, "twse"],
  "val.tpex": [d => [`https://www.tpex.org.tw/www/zh-tw/afterTrading/peQryDate?date=${slash(d)}&response=json`], parseVal, "tpex"],
};
// 一段：{ rows } 或 { why }；err＝連線錯誤（不是「沒有資料」），補歷史時連續太多次就停
export async function section(k, d, fetchJson = getJSON, wait = 3000) {
  const [urls, parse, mk] = SOURCES[k], notes = []; let err = false;
  for (const u of urls(d)) {
    let j = null, bad = ""; for (let i = 0; i < 2 && !j; i++) try { if (i) await sleep(wait); j = await fetchJson(u, 20000); } catch (e) { bad = String(e.message || e).slice(0, 80); } // 逾時、5xx 再試一次
    if (!j) { notes.push(bad || "空的回應"); err = true; continue; }
    err = false; const src = mk === "tpex" ? extractTpexDate(j) : extractTwseRwdDate(j);
    if (src !== d) { notes.push(src ? `來源日期是 ${src}` : "來源沒有日期"); continue; }
    const m = parse(j, d); if (m.size < MIN) { notes.push(`只有 ${m.size} 檔`); continue; }
    return { rows: Object.fromEntries(m) };
  }
  return { why: notes.join(" → "), err };
}

// ---------- 合併 ----------
export const missing = f => NEED.filter(k => !f?.sec?.[k]);
// 舊檔已經有的段落不動（at 才會是最早拿到的時間）；這次有、舊檔沒有的才加進去
export function merge(old, d, got, { now = Date.now(), bf = false } = {}) {
  const sec = { ...(old?.sec || {}) }, added = [];
  for (const [k, rows] of Object.entries(got)) { const n = Array.isArray(rows) ? rows.length : Object.keys(rows || {}).length; if (!n || sec[k]) continue; sec[k] = { at: new Date(now).toISOString(), ...(bf ? { bf: true } : {}), n, rows }; added.push(k); }
  return { file: { v: 1, d, sec }, added };
}
export function mergeFut(old, month, sessions) { // 同一盤留根數多的那一份
  const s = { ...(old?.s || {}) }; let added = 0;
  for (const [k, x] of Object.entries(sessions)) if (k.startsWith(month) && x?.bars?.length > (s[k]?.bars?.length || 0)) { s[k] = x; added++; }
  return { file: { v: 1, month, s }, added };
}

// ---------- Release 讀寫（gh CLI） ----------
export function ghStore(gh = args => run("gh", args, { maxBuffer: 1e8 })) {
  const names = new Map(); // 年 → 檔名集合
  const list = async y => { if (names.has(y)) return names.get(y); let S;
    try { const { stdout } = await gh(["release", "view", `history-${y}`, "--json", "assets", "--jq", ".assets[].name"]); S = new Set(stdout.split("\n").filter(Boolean)); }
    catch (e) { if (!/release not found/i.test(`${e.stderr || ""}${e.message}`)) throw e; // 網路或權限錯誤不能當成「沒有」，不然會用不完整的檔蓋掉舊的
      await gh(["release", "create", `history-${y}`, "--title", `每日歷史存檔 ${y}（自動產生）`, "--notes", "由 scripts/history.mjs 每個交易日更新，給回測用；格式見該檔開頭。請勿手動修改或刪除。", "--latest=false"]); S = new Set(); }
    names.set(y, S); return S; };
  const tmp = async fn => { const dir = await mkdtemp(join(tmpdir(), "hist-")); try { return await fn(dir); } finally { await rm(dir, { recursive: true, force: true }); } };
  return {
    get: async (y, name) => ((await list(y)).has(name) ? tmp(async dir => { await gh(["release", "download", `history-${y}`, "-p", name, "-D", dir]); return JSON.parse(gunzipSync(await readFile(join(dir, name)))); }) : null),
    put: async (y, name, obj) => { const S = await list(y); await tmp(async dir => { const p = join(dir, name); await writeFile(p, gzipSync(JSON.stringify(obj), { level: 9 }));
      for (let i = 0; ; i++) try { await gh(["release", "upload", `history-${y}`, p, "--clobber"]); break; } catch (e) { if (i >= 2) throw e; await sleep(3000); } }); S.add(name); },
  };
}
const dayName = d => `day-${d}.json.gz`, year = d => d.slice(0, 4);

// ---------- 主程式 ----------
// 一天：缺哪幾段抓哪幾段。上市、上櫃行情都沒有＝休市（或還沒收盤），其他段不用再抓
export async function doDay(d, { store, gap = 3000, now = Date.now, bf = false, extra = null, fetchJson = getJSON, log = console.log }) {
  const old = store ? await store.get(year(d), dayName(d)) : null, got = {}, why = []; let errs = 0;
  if (old && !missing(old).length) return { d, state: "已齊全", errs };
  for (const k of Object.keys(SOURCES)) {
    if (old?.sec?.[k]) continue;
    if (k === "inst.twse" && !old?.sec?.["px.twse"] && !old?.sec?.["px.tpex"] && !got["px.twse"] && !got["px.tpex"]) { log(d, "沒有行情，跳過：" + why.join("；")); return { d, state: errs ? "連線失敗" : "休市", errs }; }
    const r = await section(k, d, fetchJson, gap); if (r.rows) got[k] = r.rows; else why.push(`${k} ${r.why}`); if (r.err) errs++; await sleep(gap);
  }
  if (extra) Object.assign(got, await extra(d));
  const { file, added } = merge(old, d, got, { now: now(), bf }), miss = missing(file);
  if (added.length && store) await store.put(year(d), dayName(d), file);
  log(d, "新增", added.map(k => `${k}:${file.sec[k].n}`).join(" ") || "無", why.length ? "｜缺 " + why.join("；") : "");
  return { d, state: miss.length ? "不齊" : "完成", miss, errs, added };
}
async function dailyExtra(d) { // 營收（公開資料當時最新一份）、新聞（repo 裡的檔案，只取最近 4 天）；抓不到就不放
  const out = {}, [a, b, n] = await Promise.allSettled([getJSON("https://openapi.twse.com.tw/v1/opendata/t187ap05_L", 20000), getJSON("https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap05_O", 20000), readFile(L("industry-news.json"), "utf8").then(JSON.parse)]);
  if (a.status === "fulfilled" && b.status === "fulfilled") out.rev = Object.fromEntries([...parseRevenue(a.value), ...parseRevenue(b.value)].map(r => [r.code, [r.ym, r.rev, r.yoy]]));
  if (n.status === "fulfilled") out.news = (n.value.items || []).filter(x => x.date > addDay(d, -4)).map(({ date, title, summary, themes, source }) => ({ date, title, summary, themes, source }));
  return out;
}
export async function futMonths(store, today, dir = L("fut1m/TXF/")) { // 這個月和上個月（原始檔只留 120 盤，約 60 個交易日，兩個月都還在）
  const files = (await readdir(dir)).filter(f => /^\d{4}-\d\d-\d\d-(day|night)\.json$/.test(f)), prev = addDay(today.slice(0, 7) + "-01", -1).slice(0, 7);
  for (const m of [prev, today.slice(0, 7)]) {
    const S = {}; for (const f of files) if (f.startsWith(m)) S[f.replace(".json", "")] = JSON.parse(await readFile(join(dir, f), "utf8")); if (!Object.keys(S).length) continue;
    const name = `fut1m-${m}.json.gz`, { file, added } = mergeFut(await store.get(year(m), name), m, S); if (added) await store.put(year(m), name, file); console.log(name, "新增", added, "盤，共", Object.keys(file.s).length);
  }
}
export async function daily({ store, now = Date.now, back = 7, ...o }) {
  const today = isoTw(now()), R = []; // 由舊到新
  for (let k = back; k >= 0; k--) { const d = addDay(today, -k); if (!wkend(d)) R.push(await doDay(d, { store, now, ...o, extra: k <= 1 ? o.extra : null })); }
  // 過了 3 天還不齊＝來源改版或被擋，讓排程失敗、由 sched-alert 提醒；當天還沒公布的不算
  return { R, bad: R.filter(r => /不齊|連線失敗/.test(r.state) && r.d <= addDay(today, -3)) };
}
export async function backfill({ store, from, to, minutes = 300, now = Date.now, ...o }) {
  const t0 = now(), R = []; let streak = 0, d = to;
  for (; d >= from; d = addDay(d, -1)) { if (wkend(d)) continue; if (now() - t0 > minutes * 6e4) break; const r = await doDay(d, { store, now, bf: true, ...o }); R.push(r); streak = r.errs ? streak + 1 : 0; if (streak >= 3) { d = null; break; } } // 連續 3 天連線錯誤：多半被限流，停下來
  return { R, blocked: d === null, next: d && d >= from ? d : null };
}
// 日期檢查：YYYY-MM-DD，from ≤ to，to 不能碰到每日模式負責的最近 7 天
export function range(from, to, today) { const max = addDay(today, -8); if (![from, to].every(x => isValidIsoDate(x))) throw new Error("日期要是 YYYY-MM-DD"); if (from < "2012-05-02") throw new Error("最早只補到 2012-05-02"); const t = to > max ? max : to; if (from > t) throw new Error("起日比迄日晚"); return [from, t]; }

async function main() {
  const arg = k => process.argv.find(a => a.startsWith(`--${k}=`))?.split("=")[1], dry = process.argv.includes("--dry"), store = dry ? null : ghStore(), today = isoTw(Date.now());
  if (arg("from")) {
    const [from, to] = range(arg("from"), arg("to") || today, today), r = await backfill({ store, from, to, minutes: Math.min(330, Math.max(1, +arg("minutes") || 300)) });
    const c = s => r.R.filter(x => x.state === s).length; console.log(`補歷史 ${from}～${to}：完成 ${c("完成")}、不齊 ${c("不齊")}、已齊全 ${c("已齊全")}、休市 ${c("休市")}、連線失敗 ${c("連線失敗")}${r.next ? `；時間到，還沒補的從 ${r.next} 往前` : ""}`);
    if (r.blocked) throw new Error("連續 3 天連線錯誤，可能被來源限流，先停；晚一點用同樣的日期再跑會接著補"); return;
  }
  const { R, bad } = await daily({ store, extra: dailyExtra }); if (store) await futMonths(store, today);
  console.log(R.map(r => `${r.d} ${r.state}`).join("、")); if (bad.length) throw new Error("超過 3 天還不齊：" + bad.map(r => `${r.d}（${(r.miss || []).join("、") || r.state}）`).join("、"));
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch(e => { console.error("::error::" + e.message); process.exit(1); });
