// 預測市場小四項單元測試：後端 normEndAt／normEvent、前端台灣時間結算分組（跨日／跨週／跨月／跨年／無日期）與機率白話說明
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { normEndAt, normEvent } from "../api/_lib/poly.js";

// 用 vm 載入實際前端 learner/macrox.js 的純函式，確保測到瀏覽器執行的同一份邏輯
function loadMacrox() {
  const src = readFileSync(new URL("../learner/macrox.js", import.meta.url), "utf8");
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ctx = {
    esc,
    cls: () => "",
    store: { get: (_, d) => d },
    usd: v => `$${v}`,
    pmPct: v => (v == null ? "—" : `${(v * 100).toFixed(v < 0.01 && v > 0 ? 1 : 0)}%`),
    document: { createElement: () => ({ textContent: "" }), head: { appendChild() {} } },
  };
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  return ctx;
}
const MX = loadMacrox();

test("normEndAt：解析完整 ISO、帶時區偏移、純日期與無效輸入", () => {
  assert.equal(normEndAt("2026-12-18T14:30:00Z"), "2026-12-18T14:30:00.000Z");
  assert.equal(normEndAt("2026-12-18T22:30:00+08:00"), "2026-12-18T14:30:00.000Z");
  assert.equal(normEndAt("2026-12-18"), "2026-12-18T00:00:00.000Z");
  assert.equal(normEndAt(""), null);
  assert.equal(normEndAt(null), null);
  assert.equal(normEndAt(undefined), null);
  assert.equal(normEndAt("not-a-date"), null);
});

test("normEvent：新增 endAt 完整 ISO 並保留既有 end 相容", () => {
  const ev = normEvent({
    id: 501,
    title: "Will the Fed cut rates in December?",
    slug: "fed-dec",
    volume: 1e6,
    volume24hr: 5e4,
    endDate: "2026-12-18T19:00:00Z",
    markets: [{ question: "25 bps cut?", groupItemTitle: "25 bps cut", outcomes: '["Yes","No"]', outcomePrices: '["0.7","0.3"]' }],
  });
  assert.equal(ev.end, "2026-12-18");
  assert.equal(ev.endAt, "2026-12-18T19:00:00.000Z");

  const noEnd = normEvent({
    id: 502,
    title: "Will the Fed cut rates?",
    slug: "fed-no-end",
    volume: 1e6,
    volume24hr: 5e4,
    markets: [{ question: "Cut?", outcomes: '["Yes","No"]', outcomePrices: '["0.5","0.5"]' }],
  });
  assert.equal(noEnd.end, null);
  assert.equal(noEnd.endAt, null);
});

test("mxPolyEndGroup：台灣時間（Asia/Taipei）跨日邊界與過期事件", () => {
  // 基準：台北 2026-12-16 10:00（週三）
  const now = "2026-12-16T10:00:00+08:00";
  // UTC 2026-12-16 15:59:59 = 台北 2026-12-16 23:59:59 → 今天
  assert.equal(MX.mxPolyEndGroup({ endAt: "2026-12-16T15:59:59Z", end: "2026-12-16" }, now), "today");
  // UTC 2026-12-15 16:00:00 = 台北 2026-12-16 00:00:00 → 今天
  assert.equal(MX.mxPolyEndGroup({ endAt: "2026-12-15T16:00:00Z", end: "2026-12-15" }, now), "today");
  // UTC 2026-12-16 16:00:00 = 台北 2026-12-17 00:00:00 → 本週（雖 UTC 仍是 12/16）
  assert.equal(MX.mxPolyEndGroup({ endAt: "2026-12-16T16:00:00Z", end: "2026-12-16" }, now), "week");
  // 早於今天（UTC 2026-12-15 15:59:59 = 台北 2026-12-15 23:59:59）→ expired，不得顯示今天結算
  assert.equal(MX.mxPolyEndGroup({ endAt: "2026-12-15T15:59:59Z", end: "2026-12-15" }, now), "expired");
  assert.equal(MX.mxPolyEndGroup({ end: "2026-12-14" }, now), "expired");
});

test("mxPolyEndGroup：台灣時間跨週邊界（週一至週日為一週）", () => {
  // 基準：台北 2026-12-16 10:00（週三），本週日是 2026-12-20
  const nowWed = "2026-12-16T10:00:00+08:00";
  // 台北 2026-12-20 23:59:59（週日）→ 本週
  assert.equal(MX.mxPolyEndGroup({ endAt: "2026-12-20T15:59:59Z" }, nowWed), "week");
  // 台北 2026-12-21 00:00:00（下週一）→ 本月
  assert.equal(MX.mxPolyEndGroup({ endAt: "2026-12-20T16:00:00Z" }, nowWed), "month");

  // 基準本身是週日（2026-12-20 10:00+08:00）：當天為 today，隔天週一為 month
  const nowSun = "2026-12-20T10:00:00+08:00";
  assert.equal(MX.mxPolyEndGroup({ endAt: "2026-12-20T15:59:59Z" }, nowSun), "today");
  assert.equal(MX.mxPolyEndGroup({ endAt: "2026-12-20T16:00:00Z" }, nowSun), "month");
});

test("mxPolyEndGroup：台灣時間跨月與跨年邊界", () => {
  // 基準：台北 2026-12-16 10:00
  const nowMid = "2026-12-16T10:00:00+08:00";
  // 台北 2026-12-31 23:59:59 → 本月
  assert.equal(MX.mxPolyEndGroup({ endAt: "2026-12-31T15:59:59Z" }, nowMid), "month");
  // 台北 2027-01-01 00:00:00 → 更晚
  assert.equal(MX.mxPolyEndGroup({ endAt: "2026-12-31T16:00:00Z" }, nowMid), "later");

  // 基準：台北 2026-12-30 10:00（週三），本週跨年到 2027-01-03（週日）
  const nowEndYr = "2026-12-30T10:00:00+08:00";
  assert.equal(MX.mxPolyEndGroup({ endAt: "2027-01-03T15:59:59Z" }, nowEndYr), "week");
  assert.equal(MX.mxPolyEndGroup({ endAt: "2027-01-03T16:00:00Z" }, nowEndYr), "later");
});

test("mxPolyEndGroup：無結算日、無效日期與舊快取只有 end 相容", () => {
  const now = "2026-12-16T10:00:00+08:00";
  assert.equal(MX.mxPolyEndGroup({ endAt: null, end: null }, now), "later");
  assert.equal(MX.mxPolyEndGroup({}, now), "later");
  assert.equal(MX.mxPolyEndGroup({ endAt: "invalid", end: "" }, now), "later");
  assert.equal(MX.mxPolyEndGroup({ end: "2026-02-30" }, now), "later");
  // 只有 end（舊快取）正常分組
  assert.equal(MX.mxPolyEndGroup({ end: "2026-12-16" }, now), "today");
  assert.equal(MX.mxPolyEndGroup({ end: "2026-12-19" }, now), "week");
  assert.equal(MX.mxPolyEndGroup({ end: "2026-12-28" }, now), "month");
  assert.equal(MX.mxPolyEndGroup({ end: "2027-02-01" }, now), "later");
});

test("mxPolyEndText：台北時間格式與舊欄位退回", () => {
  assert.equal(MX.mxPolyEndText({ endAt: "2026-12-16T16:30:00Z", end: "2026-12-16" }, false), "2026-12-17 00:30（台北）");
  assert.equal(MX.mxPolyEndText({ endAt: "2026-12-16T16:30:00Z", end: "2026-12-16" }, true), "12/17");
  assert.equal(MX.mxPolyEndText({ end: "2027-03-15" }, false), "2027-03-15");
  assert.equal(MX.mxPolyEndText({}, false), "—");
});

test("mxPolyProbExplainHtml：白話機率說明、low 事件提醒與惡意字串轉義", () => {
  const normal = MX.mxPolyProbExplainHtml({
    low: false,
    markets: [{ label: "25 bps cut", q: "25 bps cut?", yes: 0.72 }, { label: "No change", q: "No change?", yes: 0.28 }],
  });
  assert.match(normal, /怎麼讀機率/);
  assert.match(normal, /72%/);
  assert.match(normal, /約 7 成/);
  assert.match(normal, /真錢交易價格/);
  assert.match(normal, /並非結果保證/);
  assert.doesNotMatch(normal, /成交量低/);

  const low = MX.mxPolyProbExplainHtml({
    low: true,
    markets: [{ label: "Yes", q: "Event?", yes: 0.03 }],
  });
  assert.match(low, /不到 1 成/);
  assert.match(low, /成交量低.*參考性有限/);

  const xss = MX.mxPolyProbExplainHtml({
    low: false,
    markets: [{ label: '<img src=x onerror="alert(1)">', q: "", yes: 0.96 }],
  });
  assert.match(xss, /超過 9 成/);
  assert.doesNotMatch(xss, /<img/);
  assert.match(xss, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
});
