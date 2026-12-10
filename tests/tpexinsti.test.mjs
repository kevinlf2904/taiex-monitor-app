// 上櫃三大法人買賣金額彙總、上櫃融資融券合計（api/_lib/tpexinsti.js）：固定假資料，不連櫃買中心
// 假資料的格式照 2026-12-10 probe-live tpexinsti 模式抓到的真實回應（新版網站 insti/summary、OpenAPI tpex_3insti_summary）
import test from "node:test";
import assert from "node:assert/strict";
import { parseTpexInsti, parseTpexInstiOapi, instOfTable, tpexInstLatest, tpexMarginTotal, tpexStats, cacheHeader, INST_URL, INST_OAPI } from "../api/_lib/tpexinsti.js";

const FIELDS = ["單位名稱", "買進金額(元)", "賣出金額(元)", "買賣超(元)"];
// 2026-12-09 真實資料（新版網站；名稱前有全形空白、合計列有星號）
const DATA_1209 = [
  ["外資及陸資合計", "50,208,195,278", "52,016,001,320", "-1,807,806,042"],
  ["　外資及陸資(不含自營商)", "50,208,195,278", "52,016,001,320", "-1,807,806,042"],
  ["　外資自營商", "0", "0", "0"],
  ["投信", "3,980,271,289", "1,736,770,736", "2,243,500,553"],
  ["自營商合計", "2,608,279,726", "2,915,215,979", "-306,936,253"],
  ["　自營商(自行買賣)", "1,215,130,595", "1,286,839,959", "-71,709,364"],
  ["　自營商(避險)", "1,393,149,131", "1,628,376,020", "-235,226,889"],
  ["三大法人合計*", "56,796,746,293", "56,667,988,035", "128,758,258"],
];
const site = (ymd, data, roc) => ({ template: "/template/insti/summary", date: ymd, stat: "ok", tables: [{ title: data.length ? "三大法人買賣金額彙總表" : "", date: roc, fields: FIELDS, totalCount: [], notes: [], summary: [], data }] });
const S1209 = site("20261209", DATA_1209, "115/12/09");
const V1209 = { foreign: -18.08, trust: 22.44, dealer: -3.07, total: 1.29 };
const OAPI_1209 = DATA_1209.map(([n, b, s, v]) => ({ Date: "1151209", Investor: n, PurchaseAmount: b.replace(/,/g, ""), SaleAmount: s.replace(/,/g, ""), Net: v.replace(/,/g, "") }));
// 台北時間（UTC+8）→ 毫秒
const tp = s => Date.parse(s + "+08:00");

test("新版網站：真實格式解析成億元，口徑同上市（外資＝不含自營商＋外資自營商、自營商＝自行買賣＋避險）", () => {
  assert.deepEqual(parseTpexInsti(S1209, "20261209"), { date: "2026-12-09", v: V1209 });
});
test("單位：來源是元，÷1e8 取到小數 2 位；欄位標成千元（或沒標單位）時不收，不會差 1000 倍", () => {
  assert.equal(instOfTable({ fields: FIELDS, data: [["投信", "", "", "123,456,789"]] }).v.trust, 1.23);
  for (const f of ["買賣超(千元)", "買賣超"]) {
    const r = parseTpexInsti({ ...S1209, tables: [{ ...S1209.tables[0], fields: [...FIELDS.slice(0, 3), f] }] }, "20261209");
    assert.equal(r.why, "unit", f); assert.equal(r.v, undefined);
  }
});
test("彙總列優先：有彙總列就用彙總列，不重複加總明細；只有彙總列也一樣；找不到的類別是 null 不是 0", () => {
  const noDetail = DATA_1209.filter(r => !/^　/.test(r[0]));
  assert.deepEqual(parseTpexInsti(site("20261209", noDetail, "115/12/09"), "20261209").v, V1209);
  // 彙總列和明細不一致時以彙總列為準（來源口徑）
  const aggDiff = DATA_1209.map(r => (r[0] === "外資及陸資合計" ? [r[0], "", "", "1,000,000,000"] : r[0] === "自營商合計" ? [r[0], "", "", "300,000,000"] : r));
  const v = parseTpexInsti(site("20261209", aggDiff, "115/12/09"), "20261209").v;
  assert.equal(v.foreign, 10); assert.equal(v.dealer, 3);
  const noTrust = DATA_1209.filter(r => r[0] !== "投信");
  assert.equal(parseTpexInsti(site("20261209", noTrust, "115/12/09"), "20261209").v.trust, null);
  assert.equal(parseTpexInsti(site("20261209", [["其他", "1", "1", "1"]], "115/12/09"), "20261209").why, "format");
});
test("缺一筆明細：有彙總列時用彙總列；沒有彙總列時明細不齊回 null，不靜默低估", () => {
  // 審查重現的情境：外資合計 10 億、只有「不含自營商」8 億（缺外資自營商）；自營商合計 3 億、只有「自行買賣」1 億（缺避險）
  const T = rows => parseTpexInsti(site("20261209", rows, "115/12/09"), "20261209").v;
  const withAgg = [["外資及陸資合計", "", "", "1,000,000,000"], ["　外資及陸資(不含自營商)", "", "", "800,000,000"], ["投信", "", "", "50,000,000"], ["自營商合計", "", "", "300,000,000"], ["　自營商(自行買賣)", "", "", "100,000,000"], ["三大法人合計*", "", "", "1,350,000,000"]];
  assert.deepEqual(T(withAgg), { foreign: 10, trust: 0.5, dealer: 3, total: 13.5 });
  const noAgg = withAgg.filter(r => !/合計/.test(r[0]) || /三大法人/.test(r[0]));
  const r = T(noAgg);
  assert.equal(r.foreign, null, "外資缺外資自營商"); assert.equal(r.dealer, null, "自營商缺避險"); assert.equal(r.trust, 0.5); assert.equal(r.total, 13.5);
  // 沒有彙總列、明細齊全才加總
  const full = DATA_1209.filter(r => !/^(外資及陸資合計|自營商合計)$/.test(r[0]));
  assert.deepEqual(T(full), V1209);
  // 明細的金額不是數字也算不齊
  assert.equal(T(full.map(r => (r[0] === "　自營商(避險)" ? [r[0], "", "", "--"] : r))).dealer, null);
});
test("缺資料：還沒公布或休市（data 空陣列）→ empty，不是 0", () => {
  assert.equal(parseTpexInsti(site("20261210", [], "115/12/10"), "20261210").why, "empty");
  assert.equal(parseTpexInsti({ stat: "ok", tables: [] }, "20261210").why, "empty");
  assert.equal(parseTpexInsti(null, "20261210").why, "format");
  assert.equal(parseTpexInsti({ stat: "很抱歉，沒有符合條件的資料!" }, "20261210").why, "format");
});
test("日期不一致：回應的表格日期和查詢日期不同 → mismatch，不把別天的數字標成查詢那天", () => {
  const r = parseTpexInsti(S1209, "20261210");
  assert.equal(r.why, "mismatch"); assert.equal(r.got, "2026-12-09"); assert.equal(r.v, undefined);
  const noDate = { stat: "ok", tables: [{ ...S1209.tables[0], date: "" }] };
  assert.equal(parseTpexInsti(noDate, "20261209").why, "mismatch", "沒有日期也不收");
});
test("OpenAPI：數字和新版網站一致；各列日期不同或空陣列不收", () => {
  assert.deepEqual(parseTpexInstiOapi(OAPI_1209), { date: "2026-12-09", v: V1209 });
  assert.equal(parseTpexInstiOapi([...OAPI_1209.slice(1), { ...OAPI_1209[0], Date: "1151208" }]).why, "mismatch");
  assert.equal(parseTpexInstiOapi([]).why, "empty");
});

// 假的 fetchJson：依網址回固定資料，記下呼叫過的網址
const fake = map => { const calls = []; const f = async u => { calls.push(u); const v = map(u); if (v instanceof Error) throw v; return v; }; f.calls = calls; return f; };
const byDay = (days, oapi = OAPI_1209) => fake(u => {
  if (u === INST_OAPI) return oapi;
  const m = u.match(/date=(\d{4})\/(\d{2})\/(\d{2})/), d = m.slice(1).join("");
  return days[d] ?? site(d, [], `${+m[1] - 1911}/${m[2]}/${m[3]}`);
});

test("尚未公布：今天（12/10 盤中）還沒資料 → 往前找到 12/09，日期標 12/09", async () => {
  const f = byDay({ 20261209: S1209 });
  const r = await tpexInstLatest({ now: tp("2026-12-10T10:00:00"), fetchJson: f });
  assert.equal(r.date, "2026-12-09"); assert.equal(r.source, "櫃買中心 三大法人買賣金額彙總表"); assert.equal(r.foreign, -18.08);
  assert.ok(f.calls.includes(INST_URL("20261210")) && f.calls.includes(INST_URL("20261209")));
});
test("週末不查：週一早上往前找會跳過六日，直接查上週五", async () => {
  const S1204 = site("20261204", DATA_1209, "115/12/04");
  const f = byDay({ 20261204: S1204 }, []);
  const r = await tpexInstLatest({ now: tp("2026-12-07T09:00:00"), fetchJson: f });
  assert.equal(r.date, "2026-12-04");
  assert.ok(!f.calls.some(u => /2026\/12\/0[56]/.test(u)), "不查 12/05、12/06");
});
test("新版網站回了別天（日期不一致）→ 不採用，改用 OpenAPI 的同一天資料", async () => {
  const f = byDay({ 20261210: S1209 }); // 查 12/10 卻回 12/09 的表
  const r = await tpexInstLatest({ now: tp("2026-12-10T16:00:00"), fetchJson: f });
  assert.equal(r.date, "2026-12-09");
});
test("新版網站連不到 → 不再往前每天等逾時，改用 OpenAPI", async () => {
  const f = fake(u => (u === INST_OAPI ? OAPI_1209 : new Error("HTTP 503")));
  const r = await tpexInstLatest({ now: tp("2026-12-10T16:00:00"), fetchJson: f });
  assert.equal(r.source, "櫃買中心 OpenAPI tpex_3insti_summary"); assert.equal(r.date, "2026-12-09");
  assert.equal(f.calls.filter(u => u !== INST_OAPI).length, 1, "新版網站只試一次");
});
test("兩邊都有：日期新的優先，同一天用新版網站", async () => {
  const S1210 = site("20261210", DATA_1209.map(r => [...r]), "115/12/10");
  const r = await tpexInstLatest({ now: tp("2026-12-10T16:00:00"), fetchJson: byDay({ 20261210: S1210 }) });
  assert.equal(r.date, "2026-12-10"); assert.match(r.source, /彙總表/);
  const r2 = await tpexInstLatest({ now: tp("2026-12-10T16:00:00"), fetchJson: byDay({ 20261209: S1209 }) });
  assert.equal(r2.date, "2026-12-09"); assert.match(r2.source, /彙總表/);
});
test("失敗：兩邊都失敗回 { error }（說明原因），不丟錯", async () => {
  const r = await tpexInstLatest({ now: tp("2026-12-10T16:00:00"), fetchJson: fake(() => new Error("timeout")) });
  assert.match(r.error, /新版網站.*timeout/); assert.match(r.error, /OpenAPI：timeout/);
});

// 上櫃融資融券（tpex_mainboard_margin_balance 的欄位，單位張）
const M = (code, b, pb, s, ps, Date = "1151209") => ({ Date, SecuritiesCompanyCode: code, CompanyName: "x", MarginPurchaseBalance: String(b), MarginPurchaseBalancePreviousDay: String(pb), ShortSaleBalance: String(s), ShortSaleBalancePreviousDay: String(ps) });
const MROWS = [M("3105", 1000, 900, 50, 60), M("8299", 2000, 2050, 10, 10), M("00679B", 5, 5, 0, 0), M("XX", 9999, 0, 9999, 0)];
test("上櫃融資融券合計：沿用 marginPack 上櫃列（張），代號不合法的列不算；日期不一致回 error", () => {
  assert.deepEqual(tpexMarginTotal(MROWS), { date: "2026-12-09", source: "櫃買中心 OpenAPI tpex_mainboard_margin_balance", finBal: 3005, finChg: 50, shortBal: 60, shortChg: -10 });
  assert.match(tpexMarginTotal([...MROWS, M("6488", 1, 1, 1, 1, "1151208")]).error, /日期不一致/);
  assert.match(tpexMarginTotal([]).error, /沒有資料/);
});
test("上櫃融資融券合計：任何一列的資料日期無法解析就回格式錯誤，不只拿其餘的列", () => {
  for (const bad of ["", "abc", null, "11512"]) assert.match(tpexMarginTotal([...MROWS, M("6488", 1, 1, 1, 1, bad)]).error, /格式不認得/, String(bad));
  assert.match(tpexMarginTotal(MROWS.map(r => ({ ...r, Date: "" }))).error, /格式不認得/);
});

const fresh = () => ({ M: new Map(), F: new Map() });
test("回應：成功時兩塊各自標單位（上櫃法人億元、資券張）與日期、資料狀態，盤後 CDN 快取 10 分鐘", async () => {
  const now = tp("2026-12-09T18:00:00");
  const out = await tpexStats({ now, open: false, fetchJson: byDay({ 20261209: S1209 }), marginRows: async () => MROWS, memo: fresh() });
  assert.equal(out.ok, true); assert.equal(out.market, "上櫃"); assert.deepEqual(out.missing, []); assert.equal(out.errors, undefined);
  assert.equal(out.inst.unit, "億元"); assert.equal(out.margin.unit, "張");
  assert.equal(out.inst.dataStatus, "confirmed"); assert.equal(out.inst.dataDate, "2026-12-09"); assert.equal(out.datesMatch, true);
  assert.equal(cacheHeader(out, false), "s-maxage=600, stale-while-revalidate=1800");
  assert.equal(cacheHeader(out, true), "s-maxage=15, stale-while-revalidate=15");
});
test("回應：今天還沒公布 → 顯示前一日、dataStatus pending；法人與資券日期不同時 datesMatch false", async () => {
  const now = tp("2026-12-10T10:00:00");
  const out = await tpexStats({ now, open: true, fetchJson: byDay({ 20261209: S1209 }), marginRows: async () => MROWS.map(r => ({ ...r, Date: "1151208" })), memo: fresh() });
  assert.equal(out.inst.date, "2026-12-09"); assert.equal(out.inst.dataStatus, "pending");
  assert.equal(out.margin.date, "2026-12-08"); assert.equal(out.datesMatch, false);
});
test("回應：一塊失敗時另一塊照常，缺的那塊是 null 並列在 missing／errors；兩塊都失敗 ok: false 且不讓 CDN 快取", async () => {
  const now = tp("2026-12-09T18:00:00"), down = fake(() => new Error("HTTP 500"));
  const a = await tpexStats({ now, fetchJson: down, marginRows: async () => MROWS, memo: fresh() });
  assert.equal(a.ok, true); assert.equal(a.inst, null); assert.deepEqual(a.missing, ["inst"]); assert.match(a.errors.inst, /HTTP 500/); assert.equal(a.margin.finBal, 3005); assert.equal(a.datesMatch, null);
  const b = await tpexStats({ now, fetchJson: byDay({ 20261209: S1209 }), marginRows: async () => { throw new Error("timeout"); }, memo: fresh() });
  assert.equal(b.ok, true); assert.equal(b.margin, null); assert.deepEqual(b.missing, ["margin"]); assert.match(b.errors.margin, /timeout/);
  const c = await tpexStats({ now, fetchJson: down, marginRows: async () => [], memo: fresh() });
  assert.equal(c.ok, false); assert.deepEqual(c.missing, ["inst", "margin"]); assert.ok(c.error);
  assert.equal(cacheHeader(c, false), null);
});
test("盤中：同一執行個體 10 分鐘內共用上一次結果，不每 15 秒都打櫃買中心（比照 /api/mktstats 的 slowPart）", async () => {
  const memo = fresh(), f = byDay({ 20261209: S1209 }), now = tp("2026-12-10T10:00:00");
  await tpexStats({ now, open: true, fetchJson: f, marginRows: async () => MROWS, memo });
  const n = f.calls.length;
  await tpexStats({ now: now + 60e3, open: true, fetchJson: f, marginRows: async () => MROWS, memo });
  assert.equal(f.calls.length, n);
});
test("路由：/api/tpexinsti 已登記，沒有查詢參數", async () => {
  const R = await import("../api/[route].js");
  assert.ok(R.ROUTE_NAMES.includes("tpexinsti")); assert.deepEqual(R.GET_PARAMS.tpexinsti, []);
});
