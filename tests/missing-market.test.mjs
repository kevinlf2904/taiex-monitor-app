// 上市（證交所）或上櫃（櫃買）其中一邊來源失敗：回應要用 missingMarkets 標明缺哪個市場，而且只用短快取；兩邊都正常時快取不變。
// 全部用假資料（換掉 fetch），不連外部網站。
import { test, afterEach, mock as nodeMock } from "node:test";
import assert from "node:assert/strict";
import stocks from "../api/_lib/stocks.js";
import warn from "../api/_lib/warn.js";
import screen, { valuation } from "../api/_lib/screen.js";

// 時鐘固定在星期六：休市時 /api/screen 原本的快取是 300 秒，才看得出有沒有改成短快取（盤中原本就是 30 秒）
nodeMock.timers.enable({ apis: ["Date"], now: new Date("2026-12-26T04:00:00Z") });
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const SHORT = "s-maxage=30, stale-while-revalidate=60";
const FAIL = Symbol("HTTP 503"), HTML = Symbol("HTML");
// table：[網址片段, 回應]；沒列到的網址直接丟錯，避免漏假資料卻沒發現
function mock(table) {
  globalThis.fetch = async url => {
    const hit = table.find(([k]) => String(url).includes(k));
    if (!hit) throw new Error(`測試沒有準備這個網址：${url}`);
    const v = hit[1];
    if (v === FAIL) return new Response("", { status: 503 });
    if (v === HTML) return new Response("<html>維護中</html>", { status: 200 });
    return Response.json(v);
  };
}
async function call(h, query = {}, opts) {
  const r = { headers: {}, status() { return r; }, setHeader(k, v) { r.headers[k] = v; return r; }, json(j) { r.body = j; return r; } };
  await h({ method: "GET", query }, r, opts);
  return { body: r.body, cache: r.headers["Cache-Control"] };
}
const using = (base, over = {}) => mock(base.map(([k, v]) => [k, k in over ? over[k] : v]));

// ── /api/stocks ──
const STOCKS = [
  ["STOCK_DAY_ALL", [{ Code: "2330", Name: "台積電" }]],
  ["tpex_mainboard_quotes", [{ SecuritiesCompanyCode: "6488", CompanyName: "環球晶" }]],
  ["t187ap03_L", [{ 公司代號: "2330", 產業別: "24" }]],
  ["mopsfin_t187ap03_O", [{ SecuritiesCompanyCode: "6488", SecuritiesIndustryCode: "24" }]],
];
const STOCKS_LONG = "s-maxage=86400, stale-while-revalidate=604800";
test("stocks：兩邊都正常，missingMarkets 是空陣列、快取一天不變", async () => {
  using(STOCKS); const r = await call(stocks);
  assert.deepEqual([r.body.ok, r.body.count, r.body.missingMarkets, r.cache], [true, 2, [], STOCKS_LONG]);
});
for (const [name, key, bad, miss, left] of [
  ["櫃買 HTTP 503", "tpex_mainboard_quotes", FAIL, "上櫃", "2330"],
  ["證交所 HTTP 503", "STOCK_DAY_ALL", FAIL, "上市", "6488"],
  ["櫃買回網頁", "tpex_mainboard_quotes", HTML, "上櫃", "2330"],
  ["櫃買回空清單（股票清單不可能沒有任何一檔）", "tpex_mainboard_quotes", [], "上櫃", "2330"],
]) test(`stocks：${name} → 標明缺${miss}、短快取、另一邊照給`, async () => {
  using(STOCKS, { [key]: bad }); const r = await call(stocks);
  assert.deepEqual([r.body.ok, r.body.missingMarkets, r.cache, r.body.list.map(x => x[0])], [true, [miss], SHORT, [left]]);
});
test("stocks：兩邊都失敗維持原本的錯誤回應", async () => {
  using(STOCKS, { STOCK_DAY_ALL: FAIL, tpex_mainboard_quotes: FAIL }); const r = await call(stocks);
  assert.deepEqual(r.body, { ok: false, error: "拿不到股票清單（HTTP 503；HTTP 503）" }); assert.equal(r.cache, undefined);
});

// ── /api/warn ──
const WARN = [
  ["announcement/punish", [{ Code: "2330", Name: "台積電", DispositionPeriod: "115/12/01～115/12/14" }]],
  ["announcement/notice", [{ Code: "2317", Name: "鴻海" }]],
  ["tpex_disposal_information", [{ SecuritiesCompanyCode: "6488", CompanyName: "環球晶" }]],
  ["tpex_trading_warning_information", [{ SecuritiesCompanyCode: "3105", CompanyName: "穩懋" }]],
];
const WARN_LONG = "s-maxage=1800, stale-while-revalidate=7200";
test("warn：四個來源都正常，missingMarkets 是空陣列、快取不變", async () => {
  using(WARN); const r = await call(warn);
  assert.deepEqual([r.body.ok, r.body.punish.length, r.body.notice.length, r.body.errors, r.body.missingMarkets, r.cache], [true, 2, 2, [], [], WARN_LONG]);
});
test("warn：當天本來就沒有處置股或注意股（空陣列、代號空白的佔位列）不算缺市場", async () => {
  using(WARN, { "announcement/punish": [{ Number: "0", Code: "", Name: "" }], "announcement/notice": [], tpex_disposal_information: [], tpex_trading_warning_information: [] });
  const r = await call(warn);
  assert.deepEqual([r.body.ok, r.body.punish, r.body.notice, r.body.missingMarkets, r.cache], [true, [], [], [], WARN_LONG]);
});
test("warn：櫃買兩個來源都失敗 → 缺上櫃（只列一次）、短快取、errors 照舊", async () => {
  using(WARN, { tpex_disposal_information: FAIL, tpex_trading_warning_information: FAIL }); const r = await call(warn);
  assert.deepEqual([r.body.ok, r.body.missingMarkets, r.cache, r.body.errors], [true, ["上櫃"], SHORT, ["上櫃處置：HTTP 503", "上櫃注意：HTTP 503"]]);
});
test("warn：證交所只有處置股失敗也算上市不完整", async () => {
  using(WARN, { "announcement/punish": FAIL }); const r = await call(warn);
  assert.deepEqual([r.body.missingMarkets, r.cache, r.body.errors], [["上市"], SHORT, ["上市處置：HTTP 503"]]);
});
test("warn：回應不是清單、或有資料卻找不到代號欄，不能當成「沒有處置股」", async () => {
  using(WARN, { tpex_disposal_information: { message: "error" } }); assert.deepEqual((await call(warn)).body.missingMarkets, ["上櫃"]);
  using(WARN, { "announcement/notice": [{ 新欄位: "2330" }] }); assert.deepEqual((await call(warn)).body.missingMarkets, ["上市"]);
});
test("warn：四個來源都失敗維持原本的錯誤回應", async () => {
  using(WARN.map(([k]) => [k, FAIL])); const r = await call(warn);
  assert.deepEqual(r.body, { ok: false, error: "拿不到處置與注意股（上市處置：HTTP 503）" }); assert.equal(r.cache, undefined);
});

// ── /api/screen?bw=1 ──
const BW = [["BWIBBU_ALL", [{ Code: "2330", PEratio: "20", DividendYield: "2", PBratio: "5" }]], ["tpex_mainboard_peratio_analysis", [{ SecuritiesCompanyCode: "6488", PriceEarningRatio: "18", YieldRatio: "3", PriceBookRatio: "2" }]]];
test("screen?bw=1：兩邊正常快取不變；缺一邊標明並改短快取；兩邊都失敗維持 no-store 錯誤", async () => {
  using(BW); let r = await call(screen, { bw: "1" });
  assert.deepEqual([r.body.ok, r.body.n, r.body.missingMarkets, r.cache], [true, 2, [], "s-maxage=21600, stale-while-revalidate=86400"]);
  using(BW, { tpex_mainboard_peratio_analysis: FAIL }); r = await call(screen, { bw: "1" });
  assert.deepEqual([r.body.ok, r.body.rows, r.body.missingMarkets, r.cache], [true, { 2330: [20, 5, 2] }, ["上櫃"], SHORT]);
  using(BW, { BWIBBU_ALL: [] }); assert.deepEqual((await valuation()).missingMarkets, ["上市"]);
  using(BW, { BWIBBU_ALL: FAIL, tpex_mainboard_peratio_analysis: FAIL }); r = await call(screen, { bw: "1" });
  assert.deepEqual([r.body, r.cache], [{ ok: false, error: "估值資料暫時拿不到，請稍後再試" }, "no-store"]);
});

// ── /api/screen ──
const T86 = { stat: "OK", fields: ["證券代號", "證券名稱", "外陸資買賣超股數(不含外資自營商)", "投信買賣超股數"], data: [["2330", "台積電", "1,000,000", "2,000,000"]] };
const REV = c => [{ 公司代號: c, 資料年月: "11511", "營業收入-當月營收": "100", "營業收入-去年同月增減(%)": "30", "營業收入-上月比較增減(%)": "5" }];
const EPS = c => [{ 公司代號: c, 年度: "115", 季別: "3", "基本每股盈餘(元)": "8" }];
const MG = c => [{ 公司代號: c, "毛利率(%)": "50", "營業利益率(%)": "40", "稅後純益率(%)": "30" }];
const SCREEN = [
  ["fund/T86", T86], ["STOCK_DAY_AVG_ALL", [{ Code: "2330", ClosingPrice: "1000", MonthlyAveragePrice: "900" }]], BW[0],
  ["t187ap05_L", REV("2330")], ["mopsfin_t187ap05_O", REV("6488")], ["t187ap14_L", EPS("2330")], ["mopsfin_t187ap14_O", EPS("6488")], ["t187ap17_L", MG("2330")], ["mopsfin_187ap17_O", MG("6488")],
];
const Q = [["2330", "上市"], ["6488", "上櫃"]].map(([code, market]) => ({ code, name: code, market, price: 1000, chg: 10, chgPct: 1, vol: 5000, value: 50, date: "2026-12-22" }));
const quotes = (rows, live = false) => ({ marketFetcher: async () => ({ rows, live, date: "2026-12-22", source: "假資料" }) });
const ids = r => r.body.lists.map(l => l.id), codes = (r, id) => r.body.lists.find(l => l.id === id)?.rows.map(x => x.code);
test("screen：全部正常，missingMarkets 是空陣列、快取和原本相同", async () => {
  using(SCREEN); const r = await call(screen, {}, quotes(Q));
  assert.deepEqual([r.body.ok, r.body.missingMarkets, r.cache], [true, [], "s-maxage=300, stale-while-revalidate=900"]);
  assert.deepEqual(codes(r, "revYoy").sort(), ["2330", "6488"]);
  assert.ok(["chips", "trust3", "month"].every(id => ids(r).includes(id)));
});
for (const [name, over, miss] of [
  ["櫃買月營收失敗", { mopsfin_t187ap05_O: FAIL }, ["上櫃"]],
  ["證交所 EPS 失敗", { t187ap14_L: FAIL }, ["上市"]],
  ["櫃買利潤率回的不是清單", { mopsfin_187ap17_O: { message: "error" } }, ["上櫃"]],
  ["櫃買月營收欄位讀不懂", { mopsfin_t187ap05_O: [{ 新欄位: "1" }] }, ["上櫃"]],
  ["證交所月均價失敗（只有上市有這份）", { STOCK_DAY_AVG_ALL: FAIL }, ["上市"]],
  ["證交所本益比失敗（只有上市有這份）", { BWIBBU_ALL: FAIL }, ["上市"]],
  ["證交所法人買賣超失敗（只有上市有這份）", { "fund/T86": FAIL }, ["上市"]],
  ["兩個市場各有來源失敗", { t187ap05_L: FAIL, mopsfin_t187ap14_O: FAIL }, ["上市", "上櫃"]],
]) test(`screen：${name} → missingMarkets ${miss.join("、")}、短快取、其他清單照給`, async () => {
  using(SCREEN, over); const r = await call(screen, {}, quotes(Q));
  assert.deepEqual([r.body.ok, r.body.missingMarkets, r.cache], [true, miss, SHORT]);
  assert.ok(ids(r).includes("limit"));
});
test("screen：缺櫃買月營收時，上市的月營收清單照給", async () => {
  using(SCREEN, { mopsfin_t187ap05_O: FAIL }); assert.deepEqual(codes(await call(screen, {}, quotes(Q)), "revYoy"), ["2330"]);
});
test("screen：來源正常但沒有資料（營收空陣列、法人非交易日）不算缺市場", async () => {
  using(SCREEN, { mopsfin_t187ap05_O: [], "fund/T86": { stat: "很抱歉，沒有符合條件的資料!" } }); const r = await call(screen, {}, quotes(Q));
  assert.deepEqual([r.body.missingMarkets, r.cache], [[], "s-maxage=300, stale-while-revalidate=900"]);
});
test("screen：全市場行情只有一個市場 → 標明缺另一個市場", async () => {
  using(SCREEN); let r = await call(screen, {}, quotes([Q[0]])); assert.deepEqual([r.body.missingMarkets, r.cache], [["上櫃"], SHORT]);
  r = await call(screen, {}, quotes([Q[1]], true)); assert.deepEqual([r.body.missingMarkets, r.cache], [["上市"], SHORT]);
});
test("screen：全市場行情拿不到，維持原本的錯誤與 no-store", async () => {
  using(SCREEN); const r = await call(screen, {}, quotes([]));
  assert.deepEqual([r.body, r.cache], [{ ok: false, error: "拿不到選股資料（沒有資料）" }, "no-store"]);
});
