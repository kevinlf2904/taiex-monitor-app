// 資料過期告警（scripts/data-stale-alert.mjs、.github/workflows/data-stale-alert.yml）。
// 時間、休市日表、資料檔、GitHub API 全部注入固定假資料；不連外、不寫任何真的 Issue。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { makeCal, requiredClose, requiredWeek, RULES, EXCLUDED, checkAll, report, syncIssue, assertWritable, loadHolidays, diskSource, main, MARK, LABEL } from "../scripts/data-stale-alert.mjs";

const tp = s => new Date(`${s}+08:00`); // 台北時間
const row = (date, name, note = "") => ({ date, name, note });
// 2026 休市日（含「最後／開始交易日」這種有開盤的列，和證交所的表一樣）
const H26 = [row("2026-01-01", "開國紀念日"), row("2026-01-02", "國曆新年開始交易日"), row("2026-02-11", "農曆春節前最後交易日"),
  ...["12", "13"].map(d => row(`2026-02-${d}`, "市場無交易，僅辦理結算交割作業")), ...["16", "17", "18", "19", "20"].map(d => row(`2026-02-${d}`, "農曆春節")), row("2026-02-23", "農曆春節後開始交易日"),
  row("2026-02-27", "和平紀念日補假"), row("2026-04-03", "兒童節補假"), row("2026-04-06", "民族掃墓節補假"), row("2026-05-01", "勞動節"), row("2026-06-19", "端午節"), row("2026-09-25", "中秋節"), row("2026-09-28", "教師節"), row("2026-10-09", "國慶日補假"), row("2026-10-26", "臺灣光復節補假"), row("2026-12-25", "行憲紀念日")];
const H27 = [row("2027-01-01", "開國紀念日"), row("2027-01-04", "國曆新年開始交易日"), row("2027-02-05", "農曆春節"), row("2027-02-08", "農曆春節")];
const need = (s, hol = H26) => requiredClose(makeCal(hol), tp(s));

test("收盤類期限：交易日 D 的資料到下一個交易日 09:00 才算到期（08:59 還不算）", () => {
  // 2026-12-22（二）、12-23（三）都是一般平日
  assert.deepEqual(need("2026-12-23T08:59:59"), { date: "2026-12-21", deadline: "2026-12-22" });
  assert.deepEqual(need("2026-12-23T09:00:00"), { date: "2026-12-22", deadline: "2026-12-23" });
});
test("週末：星期五的資料到星期一 09:00 才到期", () => {
  for (const s of ["2026-12-19T09:00:00", "2026-12-20T23:00:00", "2026-12-21T08:59:00"]) assert.equal(need(s).date, "2026-12-17", s);
  assert.deepEqual(need("2026-12-21T09:00:00"), { date: "2026-12-18", deadline: "2026-12-21" });
});
test("連假：農曆春節前最後交易日的資料到開紅盤 09:00 才到期；「最後／開始交易日」照常算交易日", () => {
  for (const s of ["2026-02-12T09:00:00", "2026-02-18T12:00:00", "2026-02-23T08:59:00"]) assert.equal(need(s).date, "2026-02-10", s);
  assert.deepEqual(need("2026-02-23T09:00:00"), { date: "2026-02-11", deadline: "2026-02-23" });
  assert.deepEqual(need("2026-02-24T09:00:00"), { date: "2026-02-23", deadline: "2026-02-24" });
  assert.equal(need("2026-09-29T08:59:00").date, "2026-09-23"); assert.equal(need("2026-09-29T09:00:00").date, "2026-09-24");
});
test("補班日：政府補班的星期六不是交易日，就算休市日表列了這一天也一樣", () => {
  const hol = [...H26, row("2026-03-07", "補行上班日", "僅辦理交割")];
  for (const h of [H26, hol]) { assert.equal(need("2026-03-07T10:00:00", h).date, "2026-03-05"); assert.deepEqual(need("2026-03-09T09:00:00", h), { date: "2026-03-06", deadline: "2026-03-09" }); }
  assert.equal(makeCal(hol).state("2026-03-07"), "closed");
});
test("跨年：1 月只有新年度的表時，去年 12/25 照既有規則補上；12/31 的資料到新年第一個交易日 09:00 才到期", () => {
  assert.equal(need("2027-01-01T12:00:00", H27).date, "2026-12-30");
  assert.deepEqual(need("2027-01-04T09:00:00", H27), { date: "2026-12-31", deadline: "2027-01-04" });
  // 12 月證交所已換成明年的表（#405）：12/25 休市，12/24 的資料 12/28 才到期
  assert.equal(need("2026-12-25T09:00:00", H27).date, "2026-12-23"); assert.equal(need("2026-12-28T09:00:00", H27).date, "2026-12-24");
});
test("時區：用台北日期判斷，UTC 還在前一天也一樣", () => {
  const c = makeCal(H26);
  assert.equal(requiredClose(c, new Date("2026-12-23T00:59:59Z")).date, "2026-12-21"); // 台北 08:59:59
  assert.equal(requiredClose(c, new Date("2026-12-23T01:00:00Z")).date, "2026-12-22"); // 台北 09:00
  assert.equal(requiredClose(c, new Date("2026-12-22T23:30:00Z")).date, "2026-12-21"); // UTC 22 日＝台北 23 日 07:30
});
test("休市日表沒有涵蓋需要的年份：回報不知道，不當成沒有假日", () => {
  assert.equal(need("2026-12-23T09:00:00", []).unknown, "2026-12-23");
  assert.equal(need("2026-11-24T09:00:00", H27).unknown, "2026-11-24", "只有明年的表只能推 12 月");
  assert.equal(need("2028-03-07T09:00:00", H27).unknown, "2028-03-07");
});
test("集保週資料：每週最後交易日的資料到下一個交易日 09:00 到期；整週休市的那一週不要求", () => {
  const w = s => requiredWeek(makeCal(H26), tp(s));
  assert.equal(w("2026-12-21T08:59:00").date, "2026-12-11"); assert.deepEqual(w("2026-12-21T09:00:00"), { date: "2026-12-18", deadline: "2026-12-21" });
  assert.equal(w("2026-02-23T08:59:00").date, "2026-02-06"); assert.equal(w("2026-02-24T10:00:00").date, "2026-02-11");
});

// ---------- 整批檢查：一份全部正常的假資料（NOW＝2026-12-23 三 10:00） ----------
const NOW = tp("2026-12-23T10:00:00"), D = "2026-12-22", UP = "2026-12-22T12:00:00.000Z";
const etf = (c, date) => ({ code: c, name: c, date, rows: [] });
function healthy() {
  const E = { "0050": D, "00878": D, "00679B": "2026-12-21", "00646": "2026-12-21", SPY: "2026-11-30", VOO: "2026-10-31", IWM: "2026-12-18" };
  const rev = { "1101": ["台泥", "水泥", { "2026-10": 1, "2026-11": 2 }] }, revm = [{ ym: "2026-10" }, { ym: "2026-11" }];
  const F = {
    "twse.json": { updated: UP, ix: { cols: [], rows: [["2026-12-21", 1], [D, 2]] }, sec: { rows: [[D, 1]] }, vol: [[D, 1]], revm, snap: {} },
    "tpex.json": { updated: UP, ix: { cols: [], rows: [[D, 2]] }, vol: [[D, 1]], wt: { rows: [[D, 1]] }, gold: [[D, "AU"]], revm, snap: {} },
    "twse-rev.json": rev, "tpex-rev.json": rev,
    "chipx.json": { updated: UP, date: D, pcr: [["2026-12-21", 1, 1]], txo: { date: D } },
    "market/after.json": { updated: UP, date: D, hist: [{ d: D }], frDate: D }, "market/breadth.json": { updated: UP, rows: [[D, 1, 2, 3, 4]] },
    "market/hilo.json": { updated: UP, days: ["20261222", "20261221"], closes: {} }, "market/margin.json": { updated: UP, date: D, markets: { twse: { date: D }, tpex: { date: D } }, chg: {} },
    "fut1m/TXF/index.json": { updated: UP, sessions: [{ k: "2026-12-22-day", s: "day", last: "2026-12-22 13:44" }, { k: "2026-12-22-night", s: "night", last: "2026-12-23 04:59" }, { k: "2026-12-23-day", s: "day", last: "2026-12-23 09:28" }] },
    "fut1m/TXF/2026-12-22-day.json": {}, "fut1m/TXF/2026-12-22-night.json": {}, "fut1m/TXF/2026-12-23-day.json": {},
    "pattern-today.json": { date: D }, "event-study.json": { to: D }, "theme-corr.json": { to: D }, "signal-study.json": { to: D },
    "etf-yield.json": { updated: UP }, "insider.json": { updated: UP, rows: [{ d: "2026-12-21" }, { d: "2026-12-18" }] }, "tw-officials.json": { updated: UP, pxDate: D },
    "earn-hist.json": { updated: UP, streak: { ym: "2026-11" }, pm: { q: "2026Q3" } }, "earn-pm.json": { sii: { "2026Q2": {}, "2026Q3": {} }, otc: { "2026Q3": {} } },
    "etf-hold/index.json": { updated: UP, codes: Object.fromEntries(Object.entries(E).map(([c, date]) => [c, { date }])) },
    ...Object.fromEntries(Object.entries(E).map(([c, d]) => [`etf-hold/${c}.json`, etf(c, d)])),
    "tdcc/meta.json": { updated: UP, date: "2026-12-18" }, "tdcc/rank.json": { date: "2026-12-18", shards: ["11"] }, "tdcc/11.json": {}, "tdcc/bf.json": {},
    "etf-annual.json": { updated: "2026-12-21T17:00:42.269Z" }, "tpex-ic.json": { updated: "2026-12-20T07:02:28.608Z" },
    "etf-divmix.json": { updated: "2026-12-18" }, "confai.json": { updated: UP },
    "congress.json": { updated: UP, cutoff: "2026-12-21" }, "f13.json": { updated: UP, funds: [{ period: "2026-06-30" }, { period: "2026-09-30" }] }, "f13-hist.json": { a: { periods: [{ period: "2026-09-30" }] } },
    "macro.json": { at: UP, series: [{ id: "DGS10", last: ["2026-12-21", 4] }, { id: "VIXCLS", last: ["2026-12-21", 4] }] }, "macro-news.json": { updated: Date.parse(UP), days: [{ date: D }] }, "industry-news.json": { updated: D, items: [] },
    "podcast/index.json": { updated: UP }, "podcast/shows.json": {}, "poly-history.json": { updated: UP }, "poly-zh.json": { updated: UP },
    "us-earn.json": { at: UP }, "us-earn-hist.json": { updated: UP },
    "congress-docs.json": {}, "tw-officials-docs.json": {}, "f13-cusip.json": {}, "poll-policy.json": {}, "congress-arch/index.json": {}, "congress-arch/2025.json": {}, "insider-arch/index.json": {}, "insider-arch/2025.json": {},
  };
  return Object.fromEntries(Object.entries(F).map(([k, v]) => [k, JSON.stringify(v)]));
}
const src = F => ({ list: () => Object.keys(F), read: f => (f in F ? F[f] : null) });
const run = (patch = {}, { now = NOW, hol = H26 } = {}) => { const F = healthy(); for (const [k, v] of Object.entries(patch)) if (v === undefined) delete F[k]; else F[k] = typeof v === "string" ? v : JSON.stringify(v); return checkAll({ ...src(F), now, hol }).problems; };
const kinds = P => P.map(p => `${p.file}:${p.kind}`);

test("全部正常時沒有任何異常", () => assert.deepEqual(run(), []));
test("收盤檔過期：列出檔案、目前日期、應有日期、期限與 workflow；08:59 前不報", () => {
  const old = { "pattern-today.json": { date: "2026-12-21" } };
  assert.deepEqual(run(old, { now: tp("2026-12-23T08:59:00") }), []);
  const P = run(old, { now: tp("2026-12-23T09:00:00") });
  assert.equal(P.length, 1); const { file, kind, got, want, deadline, workflow } = P[0];
  assert.deepEqual({ file, kind, got, want, deadline, workflow }, { file: "pattern-today.json", kind: "stale", got: "2026-12-21", want: D, deadline: "2026-12-23 09:00", workflow: "market-scan" });
});
test("同一個檔裡只有一個區塊過期也要報（指數更新了、量值沒有）", () => {
  const T = JSON.parse(healthy()["twse.json"]); T.vol = [["2026-12-21", 1]];
  const P = run({ "twse.json": T }); assert.deepEqual(kinds(P), ["twse.json:stale"]); assert.match(P[0].field, /量值/);
});
test("缺檔、壞 JSON、日期欄位缺少、格式錯、日期在未來都明確報出", () => {
  assert.deepEqual(kinds(run({ "chipx.json": undefined })), ["chipx.json:missing"]);
  assert.deepEqual(kinds(run({ "chipx.json": "{\"date\":" })), ["chipx.json:bad-json"]);
  assert.deepEqual(kinds(run({ "chipx.json": "null" })).every(k => k === "chipx.json:no-date"), true); assert.ok(run({ "chipx.json": "null" }).length);
  for (const v of [undefined, null, "", "2026-13-40", "2026-02-30", "12/22", 20261222, {}]) assert.deepEqual(kinds(run({ "pattern-today.json": { date: v } })), ["pattern-today.json:no-date"], String(v));
  const P = run({ "pattern-today.json": { date: "2026-12-24" } }); assert.deepEqual(kinds(P), ["pattern-today.json:future"]); assert.equal(P[0].got, "2026-12-24");
  assert.deepEqual(kinds(run({ "etf-yield.json": { updated: "2026-12-23T03:00:00Z" } })), ["etf-yield.json:future"], "時間戳記比現在晚也算未來");
  assert.deepEqual(kinds(run({ "etf-yield.json": { updated: "昨天" } })), ["etf-yield.json:no-date"]);
  assert.deepEqual(kinds(run({ "earn-pm.json": { sii: { "2027Q1": {} } } })), ["earn-pm.json:future"]);
});
test("不檢查日期的檔案缺少或壞掉仍要報；沒登記的新檔案不可默默略過", () => {
  assert.deepEqual(kinds(run({ "f13-cusip.json": "{" })), ["f13-cusip.json:bad-json"]);
  assert.deepEqual(kinds(run({ "podcast/shows.json": undefined })), ["podcast/shows.json:missing"]);
  assert.deepEqual(kinds(run({ "brand-new.json": {} })), ["brand-new.json:unregistered"]);
  assert.deepEqual(kinds(run({ "tdcc/11.json": undefined })), ["tdcc/11.json:missing"], "排行列出的分檔少了");
  assert.deepEqual(kinds(run({ "etf-hold/0050.json": undefined })), ["etf-hold/0050.json:missing"], "索引列出的 ETF 少了");
  assert.deepEqual(kinds(run({ "fut1m/TXF/2026-12-22-day.json": undefined })), ["fut1m/TXF/2026-12-22-day.json:missing"]);
});
test("休市日表沒涵蓋：報出表的問題；可能過期的檔列為無法判斷，明確夠新的檔不受影響", () => {
  const P = run({ "pattern-today.json": { date: "2026-12-21" } }, { hol: [] });
  assert.ok(P.some(p => p.kind === "calendar" && /2026/.test(p.got)));
  assert.ok(P.some(p => p.file === "pattern-today.json" && p.kind === "unknown"));
  assert.ok(!P.some(p => p.file === "event-study.json"));
  assert.ok(run({}, { hol: [] }).some(p => p.kind === "calendar"), "資料都新，表的問題仍要報");
});
test("執行時間當資料日期的檔：收盤（13:30）前跑的只算到前一天", () => {
  assert.deepEqual(kinds(run({ "etf-yield.json": { updated: "2026-12-22T05:29:00Z" } })), ["etf-yield.json:stale"]);
  assert.deepEqual(run({ "etf-yield.json": { updated: "2026-12-22T05:30:00Z" } }), []);
});
test("台指期：盤中存到一半的日盤不算完整", () => {
  const S = JSON.parse(healthy()["fut1m/TXF/index.json"]); S.sessions[0].last = "2026-12-22 09:28";
  const P = run({ "fut1m/TXF/index.json": S }); assert.ok(P.length && P.every(p => p.file === "fut1m/TXF/index.json")); assert.match(P.map(p => p.field).join(), /日盤/);
});
test("ETF 持股：台股 ETF 要到 D、海外與債券 ETF 可晚一個交易日、美股月更；已不追蹤的不檢查", () => {
  const F = healthy(), idx = JSON.parse(F["etf-hold/index.json"]);
  assert.deepEqual(kinds(run({ "etf-hold/0050.json": etf("0050", "2026-12-21") })), ["etf-hold/0050.json:stale"]);
  assert.deepEqual(kinds(run({ "etf-hold/00679B.json": etf("00679B", "2026-12-18") })), ["etf-hold/00679B.json:stale"]);
  assert.deepEqual(kinds(run({ "etf-hold/SPY.json": etf("SPY", "2026-09-30") })), ["etf-hold/SPY.json:stale"]);
  delete idx.codes["0050"]; assert.deepEqual(run({ "etf-hold/index.json": idx, "etf-hold/0050.json": etf("0050", "2026-01-05") }), []);
});
test("每日更新的檔（含週末）：隔天沒更新、再隔天 09:00 才算過期", () => {
  const f = { "industry-news.json": { updated: "2026-12-21" } };
  assert.deepEqual(run(f, { now: tp("2026-12-23T08:59:00") }), []);
  const P = run(f, { now: tp("2026-12-23T09:00:00") }); assert.deepEqual(kinds(P), ["industry-news.json:stale"]); assert.equal(P[0].want, D);
});
test("月營收、季報、13F：法定期限加寬限後才要求新的一期", () => {
  const pm = { "earn-pm.json": { sii: { "2026Q2": {} } } }, rev = { "twse-rev.json": { 1101: ["台泥", "", { "2026-10": 1 }] } };
  const only = (patch, file, s) => run(patch, { now: tp(s) }).filter(p => p.file === file && p.kind === "stale");
  assert.equal(only(pm, "earn-pm.json", "2026-11-21T08:59:00").length, 0); assert.equal(only(pm, "earn-pm.json", "2026-11-21T09:00:00")[0].want, "2026Q3");
  assert.equal(only(rev, "twse-rev.json", "2026-12-16T08:59:00").length, 0); assert.equal(only(rev, "twse-rev.json", "2026-12-16T09:00:00")[0].want, "2026-11");
  const f13 = { "f13-hist.json": { a: { periods: [{ period: "2026-06-30" }] } } };
  assert.equal(only(f13, "f13-hist.json", "2026-11-19T08:59:00").length, 0); assert.equal(only(f13, "f13-hist.json", "2026-11-19T09:00:00")[0].want, "2026-09-30");
  // 跨年：1 月 16 日起才要求去年 12 月的營收；3/31 年報加 7 天
  assert.equal(only({}, "twse-rev.json", "2027-01-16T08:59:00").length, 0); assert.equal(only({}, "twse-rev.json", "2027-01-16T09:00:00")[0].want, "2026-12");
  assert.equal(only({}, "earn-pm.json", "2027-04-07T08:59:00").length, 0); assert.equal(only({}, "earn-pm.json", "2027-04-07T09:00:00")[0].want, "2026Q4");
});

test("真的 learner/data：每個檔案都登記在規則或排除清單，而且只登記一次；排除都有理由", () => {
  const files = diskSource().list(); assert.ok(files.length > 200);
  const hit = f => [...RULES, ...EXCLUDED].filter(r => (typeof r.file === "string" ? r.file === f : r.file.test(f)));
  assert.deepEqual(files.filter(f => hit(f).length !== 1), []);
  for (const e of EXCLUDED) assert.ok(e.why?.length > 8, String(e.file));
  for (const r of RULES) assert.ok(r.why?.length > 4 && r.workflow && r.fields.length, String(r.file));
});

// ---------- Issue：假的 GitHub API ----------
const BOT = { login: "github-actions[bot]" };
function gh(issues = []) {
  const calls = [];
  const api = (m, p, b) => {
    calls.push([m, p, b]);
    if (m === "GET") { const u = new URL("https://x" + p), page = +u.searchParams.get("page"), lab = u.searchParams.get("labels"); assert.equal(u.searchParams.get("state"), "all", "要包含已關閉的");
      return JSON.stringify(issues.filter(i => !lab || (i.labels || []).some(l => l.name === lab)).slice((page - 1) * 100, page * 100)); }
    if (m === "POST" && p.endsWith("/issues")) { const i = { number: 900 + issues.length, state: "open", user: BOT, title: b.title, body: b.body, labels: b.labels.map(name => ({ name })) }; issues.push(i); return JSON.stringify(i); }
    if (m === "PATCH") { Object.assign(issues.find(i => p.endsWith("/" + i.number)), b); return "{}"; }
    if (m === "POST" && p.endsWith("/labels")) throw new Error("HTTP 422");
    throw new Error("沒預期的呼叫 " + m + p);
  };
  return { api, issues, writes: () => calls.filter(c => c[0] !== "GET" && !c[1].endsWith("/labels")), reset: () => { calls.length = 0; } };
}
const BAD = () => run({ "pattern-today.json": { date: "2026-12-21" } }), BAD2 = () => run({ "pattern-today.json": { date: "2026-12-21" }, "chipx.json": undefined });
const sync = (g, problems, now = NOW) => syncIssue({ api: g.api, problems, now });

test("第一次有異常開一則；內容沒變不寫；內容變了更新同一則", () => {
  const g = gh(); assert.equal(sync(g, BAD()), "open"); assert.equal(g.issues.length, 1);
  const i = g.issues[0]; assert.ok(i.body.includes(MARK)); assert.deepEqual(i.labels.map(l => l.name), [LABEL.name]);
  for (const s of ["pattern-today.json", "2026-12-21", D, "2026-12-23 09:00", "market-scan"]) assert.ok(i.body.includes(s), s);
  g.reset(); assert.equal(sync(g, BAD(), tp("2026-12-23T13:00:00")), "none", "只有檢查時間不同不算變動"); assert.equal(g.writes().length, 0);
  i.body = i.body.replace(/\n/g, "\r\n") + "\r\n"; assert.equal(sync(g, BAD()), "none", "GitHub 換行格式不同不算變動");
  assert.equal(sync(g, BAD2()), "update"); assert.equal(g.issues.length, 1); assert.equal(g.writes().length, 1); assert.ok(i.body.includes("chipx.json"));
});
test("沒有異常也沒有舊 Issue 時什麼都不做", () => { const g = gh(); assert.equal(sync(g, []), "none"); assert.equal(g.writes().length, 0); });
test("已關閉：重新開啟同一則，內容相同也要重開，不另開新的", () => {
  const g = gh(); sync(g, BAD()); g.issues[0].state = "closed"; g.reset();
  assert.equal(sync(g, BAD()), "reopen"); assert.equal(g.issues.length, 1); assert.equal(g.issues[0].state, "open"); assert.equal(g.writes().length, 1);
});
test("恢復：同一則改成已恢復、不關閉；之後不重複寫；再次過期沿用同一則", () => {
  const g = gh(); sync(g, BAD()); g.reset();
  assert.equal(sync(g, []), "recover"); assert.equal(g.issues[0].state, "open"); assert.match(g.issues[0].title, /已恢復/); assert.ok(g.issues[0].body.includes(MARK)); assert.ok(!("state" in g.writes()[0][2]));
  g.reset(); assert.equal(sync(g, [], tp("2026-12-24T10:00:00")), "none"); assert.equal(g.writes().length, 0);
  assert.equal(sync(g, BAD()), "update"); assert.equal(g.issues.length, 1); assert.doesNotMatch(g.issues[0].title, /已恢復/);
});
test("人工先關閉、之後才恢復：更新內容但不重新開啟", () => {
  const g = gh(); sync(g, BAD()); g.issues[0].state = "closed"; assert.equal(sync(g, []), "recover"); assert.equal(g.issues[0].state, "closed");
});
test("找舊 Issue：標籤被拿掉、排在 100 則以後也找得到；別人貼同樣標記的 Issue 或 PR 不採用", () => {
  const noise = Array.from({ length: 130 }, (_, k) => ({ number: k + 1, state: "closed", user: BOT, title: "x", body: null, labels: [] }));
  const mine = { number: 500, state: "closed", user: BOT, title: "舊", body: MARK, labels: [] };
  const g = gh([...noise, mine]); assert.equal(sync(g, BAD()), "reopen"); assert.equal(g.issues.length, 131); assert.equal(mine.state, "open");
  const f = gh([{ number: 1, state: "open", user: { login: "someone" }, title: "x", body: MARK, labels: [{ name: LABEL.name }] }, { number: 2, state: "open", user: BOT, pull_request: {}, title: "x", body: MARK, labels: [] }]);
  assert.equal(sync(f, BAD()), "open"); assert.equal(f.issues.length, 3); assert.equal(f.issues[0].title, "x");
});
test("讀 Issue 清單失敗時丟出錯誤，不會誤開新的", () => {
  const calls = []; assert.throws(() => syncIssue({ api: (m, p) => { calls.push(m); throw new Error("HTTP 502"); }, problems: BAD(), now: NOW }), /502/); assert.deepEqual(calls, ["GET"]);
});
test("資料檔裡的文字寫進 Issue 前要去掉表格與提及符號", () => {
  const b = report(run({ "pattern-today.json": { date: "@kevin | `x` <b>\n# 標題" } }), NOW).body;
  assert.ok(!b.includes("@kevin")); assert.ok(!b.includes("<b>")); assert.ok(!b.includes("\n# 標題"));
});

test("只有 main 上的 workflow_run 能寫 Issue；預設是 dry-run，不呼叫 GitHub", async () => {
  const ok = { GITHUB_ACTIONS: "true", GITHUB_REF: "refs/heads/main", GITHUB_EVENT_NAME: "workflow_run", GITHUB_REPOSITORY: "kevinlf2904/taiex-monitor-app" };
  assert.doesNotThrow(() => assertWritable(ok));
  for (const p of [{ GITHUB_ACTIONS: "" }, { GITHUB_REF: "refs/pull/1/merge" }, { GITHUB_REF: "refs/heads/x" }, { GITHUB_EVENT_NAME: "pull_request" }, { GITHUB_REPOSITORY: "fork/x" }]) assert.throws(() => assertWritable({ ...ok, ...p }), /不能寫/);
  const F = healthy(); delete F["chipx.json"]; const out = [], base = { source: src(F), now: NOW, holidays: async () => H26, log: s => out.push(s) };
  const never = () => { throw new Error("dry-run 不該呼叫 API"); };
  assert.equal(await main({ ...base, env: ok, argv: [], api: never }), "dry-run"); assert.match(out.join("\n"), /chipx\.json/);
  await assert.rejects(main({ ...base, env: {}, argv: ["--write"], api: never }), /不能寫/);
  await assert.rejects(main({ ...base, env: ok, argv: ["--wrtie"], api: never }), /不認得/);
  const g = gh(); assert.equal(await main({ ...base, env: ok, argv: ["--write"], api: g.api }), "open"); assert.equal(g.issues.length, 1);
});
test("休市日表：拿不到會重試，最後仍失敗回空表（由檢查報出），不丟例外", async () => {
  let n = 0; assert.deepEqual(await loadHolidays({ call: async () => (++n < 3 ? { hol: [], holOk: false } : { hol: H26, holOk: true }), wait: 0 }), H26); assert.equal(n, 3);
  n = 0; assert.deepEqual(await loadHolidays({ call: async () => { n++; throw new Error("HTTP 403"); }, wait: 0 }), []); assert.equal(n, 3);
});

test("workflow：掛在所有會寫 learner/data 的 workflow 之後、失敗也跑、抓最新 main、最小權限、不加 cron", () => {
  const dir = new URL("../.github/workflows/", import.meta.url), text = f => readFileSync(new URL(f, dir), "utf8").replace(/\r\n/g, "\n"), y = text("data-stale-alert.yml");
  const writers = readdirSync(dir).filter(f => f.endsWith(".yml")).map(text).filter(t => /DATA_PUSH_TOKEN:/.test(t)).map(t => t.match(/^name: (\S+)/m)[1]);
  const listed = y.match(/workflows: \[(.*)\]/)[1].split(/,\s*/);
  assert.deepEqual([...listed].sort(), writers.sort()); assert.ok(RULES.every(r => listed.includes(r.workflow)));
  assert.match(y, /types: \[completed\]/); assert.ok(!/schedule:|cron:|workflow_dispatch|secrets\./.test(y.replace(/^\s*#.*$/gm, "")));
  assert.match(y, /permissions:\n  contents: read\n  issues: write\n(?!  )/);
  assert.match(y, /concurrency:\n\s+group: data-stale-alert\n\s+cancel-in-progress: false/);
  for (const k of ["head_branch == github.event.repository.default_branch", "head_repository.full_name == github.repository", "event != 'pull_request'", "ref: ${{ github.event.repository.default_branch }}", "persist-credentials: false", "scripts/data-stale-alert.mjs --write"]) assert.ok(y.includes(k), k);
  assert.ok(!/conclusion == 'success'|head_sha/.test(y), "上游失敗也要檢查；不能 checkout 觸發當時的 commit");
});
test("台指期夜盤：當天 05:00 才收盤，容許再晚一個交易日；再缺才報", () => {
  const S = JSON.parse(healthy()["fut1m/TXF/index.json"]), night = k => ({ ...S, sessions: [S.sessions[0], { k: `${k}-night`, s: "night", last: "2026-12-22 04:59" }] });
  const files = k => ({ "fut1m/TXF/index.json": night(k), [`fut1m/TXF/${k}-night.json`]: {} });
  assert.deepEqual(run(files("2026-12-21")), []);
  assert.deepEqual(run(files("2026-12-18")).map(p => [p.kind, p.field, p.want]), [["stale", "夜盤", "2026-12-21"]]);
});
