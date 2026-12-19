import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import "../learner/gs-core.js";

const GS = globalThis.KLGsCore;

test("gs-core: normalizeQuery 處理空白、大小寫與全形字元", () => {
  assert.deepEqual(GS.normalizeQuery("  2330 "), { q: "2330", Q: "2330" });
  assert.deepEqual(GS.normalizeQuery("nvda"), { q: "nvda", Q: "NVDA" });
  assert.deepEqual(GS.normalizeQuery("　２３３０　"), { q: "2330", Q: "2330" });
  assert.deepEqual(GS.normalizeQuery("Ｎｖｄａ"), { q: "Nvda", Q: "NVDA" });
  assert.deepEqual(GS.normalizeQuery("　台積電 "), { q: "台積電", Q: "台積電" });
  assert.deepEqual(GS.normalizeQuery(null), { q: "", Q: "" });
  assert.deepEqual(GS.normalizeQuery(""), { q: "", Q: "" });
});

test("gs-core: 代號判斷（台股、指數、美股、日韓股）", () => {
  assert.equal(GS.isTW("2330"), true);
  assert.equal(GS.isTW("00631L"), true);
  assert.equal(GS.isTW("NVDA"), false);
  assert.equal(GS.isIdx("T00"), true);
  assert.equal(GS.isIdx("O00"), true);
  assert.equal(GS.isIdx("TXF"), true);
  assert.equal(GS.isUS("NVDA"), true);
  assert.equal(GS.isUS("BRK-B"), true);
  assert.equal(GS.isUS("005930.KS"), true);
  assert.equal(GS.isUS("T00"), false);
  assert.equal(GS.okCode("2330"), true);
  assert.equal(GS.okCode("NVDA"), true);
  assert.equal(GS.okCode("T00"), true);
  assert.equal(GS.okCode("台積電"), false);
});

test("gs-core: gsHits 排序規則（代號前綴優先 → 較短優先 → 字典序）與未知有效代號補列", () => {
  const stocks = [
    ["2330", "台積電", "上市"],
    ["23301", "台積測試", "上市"],
    ["2331", "精英", "上市"],
    ["233", "無效短碼", "上市"],
    ["9923", "模擬台積供應", "上櫃"],
    ["0050", "元大台灣50", "上市"],
  ];

  // 代號前綴：較短的 2330 排在 23301 之前；9923 不符合 2330
  const byCode = GS.gsHits("2330", { stocks });
  assert.deepEqual(byCode.map(x => x[0]), ["2330", "23301"]);

  // 中文名稱比對：名稱含「台積」含台股與 US_HINT 的 TSM（台積電 ADR）
  const byName = GS.gsHits("台積", { stocks });
  assert.ok(byName.some(x => x[0] === "2330"));
  assert.ok(byName.some(x => x[0] === "TSM" && x[2] === "美股"));
  assert.ok(byName.some(x => x[0] === "9923"));

  // 美股代號與全形查詢
  const us = GS.gsHits("ｎｖｄａ", { stocks });
  assert.equal(us[0][0], "NVDA");
  assert.equal(us[0][2], "美股");

  // 加權／櫃買指數
  const idx = GS.gsHits("加權", { stocks });
  assert.equal(idx[0][0], "T00");
  assert.equal(idx[0][2], "指數");

  // 不在清單但為合法美股代號：補列於第 1 筆
  const unknownUs = GS.gsHits("pltr", { stocks });
  assert.deepEqual(unknownUs[0], ["PLTR", "（美股代號）", "美股"]);

  // 不在清單但為合法台股代號且 names 有名稱
  const unknownTw = GS.gsHits("8888", { stocks, names: { "8888": "自訂名稱" } });
  assert.deepEqual(unknownTw[0], ["8888", "自訂名稱", ""]);

  // stocks 未載入時退回 names 裡的台股代號
  const fallback = GS.gsHits("2330", { stocks: null, names: { "2330": "台積電", NVDA: "輝達" } });
  assert.equal(fallback[0][0], "2330");
  assert.equal(fallback[0][1], "台積電");

  // 空白查詢與 limit 上限
  assert.deepEqual(GS.gsHits("   ", { stocks }), []);
  const many = Array.from({ length: 40 }, (_, i) => [String(2000 + i), `股${i}`, "上市"]);
  assert.equal(GS.gsHits("20", { stocks: many }).length, 30);
  assert.equal(GS.gsHits("20", { stocks: many, limit: 5 }).length, 5);
});

test("gs-core: gsNavHits 依標題前綴／標題包含／別名排序，並分別限制功能 6 筆、課程 5 筆", () => {
  const items = [
    { t: "別名命中", p: "市場", k: "別名命中 法人 籌碼", r: "market/flow" },
    { t: "三大法人", p: "市場", k: "三大法人 外資", r: "market/flow/inst" },
    { t: "法人動向", p: "市場", k: "法人動向", r: "market/flow/trend" },
    ...Array.from({ length: 8 }, (_, i) => ({ t: `額外功能${i}`, p: "研究", k: "法人", r: `research/f${i}` })),
    ...Array.from({ length: 7 }, (_, i) => ({ t: `法人課程${i}`, p: "課程", k: "法人 教學", l: `les-${i}` })),
  ];

  const hits = GS.gsNavHits("法人", items);
  const fns = hits.filter(x => !x.l);
  const lessons = hits.filter(x => x.l);
  assert.equal(fns.length, 6, "功能最多回傳 6 筆");
  assert.equal(lessons.length, 5, "課程最多回傳 5 筆");
  assert.equal(fns[0].r, "market/flow/trend", "標題前綴優先");
  assert.equal(fns[1].r, "market/flow/inst", "標題包含次之");
  assert.equal(fns[2].r, "market/flow", "僅別名命中排後");

  // 大小寫與全形不分
  const ci = GS.gsNavHits("１３ｆ", [{ t: "機構與大戶申報", p: "研究", k: "13F 機構", r: "research/congress" }]);
  assert.equal(ci.length, 1);
  assert.equal(ci[0].r, "research/congress");

  // enabled=false 或空查詢
  assert.deepEqual(GS.gsNavHits("法人", items, { enabled: false }), []);
  assert.deepEqual(GS.gsNavHits("", items), []);
});

test("gs-core: stockName 依指數 → names → stocks → US_HINT → 代號順序回傳", () => {
  assert.equal(GS.stockName("T00"), "加權指數");
  assert.equal(GS.stockName("O00"), "櫃買指數");
  assert.equal(GS.stockName("2330", { names: { "2330": "台積電" } }), "台積電");
  assert.equal(GS.stockName("2317", { stocks: [["2317", "鴻海", "上市"]] }), "鴻海");
  assert.equal(GS.stockName("NVDA"), "輝達");
  assert.equal(GS.stockName("UNKNOWN"), "UNKNOWN");
});

test("gs-core: index.html 與 watch.html 均載入並共用 KLGsCore，且 index.html 已移除 GS_PENDING 與 &gs=1", () => {
  const idxHtml = readFileSync(new URL("../learner/index.html", import.meta.url), "utf8");
  const watchHtml = readFileSync(new URL("../learner/watch.html", import.meta.url), "utf8");

  assert.match(idxHtml, /<script src="gs-core\.js"><\/script>/, "index.html 必須載入 gs-core.js");
  assert.match(watchHtml, /<script src="gs-core\.js"><\/script>/, "watch.html 必須載入 gs-core.js");
  assert.match(idxHtml, /KLGsCore\.gsHits\(/, "index.html 必須呼叫 KLGsCore.gsHits");
  assert.match(idxHtml, /KLGsCore\.gsNavHits\(/, "index.html 必須呼叫 KLGsCore.gsNavHits");
  assert.match(watchHtml, /KLGsCore\.gsHits\(/, "watch.html 必須呼叫 KLGsCore.gsHits");
  assert.match(watchHtml, /KLGsCore\.gsNavHits\(/, "watch.html 必須呼叫 KLGsCore.gsNavHits");
  assert.doesNotMatch(idxHtml, /\bGS_PENDING\b/, "index.html 不應殘留 GS_PENDING");
  assert.doesNotMatch(idxHtml, /&gs=1/, "index.html 不應殘留 &gs=1 參數流");
});
