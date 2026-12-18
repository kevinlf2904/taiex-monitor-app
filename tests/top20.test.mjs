import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import "../learner/top20.js";

const KLTop20 = globalThis.KLTop20;

test("top20: buildTwTop20 取前 20 大、依產業分組並套用即時報價與資料日期", () => {
  const rows = Array.from({ length: 25 }, (_, i) => ({
    c: i === 0 ? "2330" : i === 1 ? "2881" : String(1000 + i),
    n: i === 0 ? "台積電" : i === 1 ? "富邦金" : `測試股${i}`,
    m: "市",
    p: 100 + i,
    pct: i % 2 === 0 ? 1.5 : -0.8,
    cap: 50000 - i * 1000,
  }));
  const after = { date: "2026-12-17", ranks: [{ id: "mcap", tabs: [{ id: "cap", rows }] }] };
  const stocks = [["2330", "台積電", "上市", "半導體業"], ["2881", "富邦金", "上市", "金融保險業（金控）"]];
  const quotes = new Map([["2330", { price: 2100, chgPct: 3.95 }]]);

  const res = KLTop20.buildTwTop20({ after, stocks, quotes });
  assert.equal(res.date, "2026-12-17");
  assert.equal(res.items.length, 20);
  assert.equal(res.items[0].code, "2330");
  assert.equal(res.items[0].industry, "半導體");
  assert.equal(res.items[0].price, 2100);
  assert.equal(res.items[0].pct, 3.95);
  assert.equal(res.items[0].capText, "5.00 兆");
  assert.equal(res.items[1].industry, "金融保險");
  assert.ok(res.groups.length >= 2);
});

test("top20: buildUsTop20 回傳美股前 20 大並套用 usm 與 quotes", () => {
  const usm = { date: "2026-12-16", megas: [{ code: "NVDA", price: 150.25, chgPct: 2.1 }] };
  const quotes = new Map([["AAPL", { price: 245.5, chgPct: -0.45 }]]);
  const res = KLTop20.buildUsTop20({ usm, quotes });

  assert.equal(res.items.length, 20);
  assert.equal(res.date, KLTop20.US_TOP20_DATE);
  assert.equal(res.quoteDate, "2026-12-16");
  const nvda = res.items.find(x => x.code === "NVDA");
  const aapl = res.items.find(x => x.code === "AAPL");
  assert.equal(nvda.price, 150.25);
  assert.equal(nvda.pct, 2.1);
  assert.equal(aapl.price, 245.5);
  assert.equal(aapl.pct, -0.45);
  assert.ok(res.groups.some(g => g.industry === "半導體"));
});

test("top20: renderTop20Html 顯示資料日期、產業篩選、描述性措辭與跳轉按鈕", () => {
  const data = KLTop20.buildUsTop20({ usm: { date: "2026-12-16", megas: [{ code: "NVDA", price: 150, chgPct: 1.2 }] } });
  const htmlAll = KLTop20.renderTop20Html({ market: "us", industry: "all" }, data);
  assert.match(htmlAll, /靜態參考名單與約略市值，非即時市值/);
  assert.match(htmlAll, /參考日期：2026\/12\/17/);
  assert.match(htmlAll, /不構成買賣建議/);
  assert.match(htmlAll, /data-t20-sel="NVDA"/);
  assert.match(htmlAll, /data-t20-ind="半導體"/);

  const htmlSemi = KLTop20.renderTop20Html({ market: "us", industry: "半導體" }, data);
  assert.match(htmlSemi, /data-t20-sel="NVDA"/);
  assert.doesNotMatch(htmlSemi, /data-t20-sel="JPM"/);

  // date 空值防護
  const htmlNoDate = KLTop20.renderTop20Html({ market: "us", industry: "all" }, { ...data, date: null, quoteDate: null });
  assert.match(htmlNoDate, /參考日期：—/);
});

test("top20: 嚴格數值檢查、分別 fallback、台股排序去重與無效代號過濾", () => {
  const after = {
    date: "2026-12-17",
    ranks: [{
      id: "mcap",
      tabs: [{
        id: "cap",
        rows: [
          { c: "", n: "無效", p: 10, pct: 1, cap: 99999 },
          { c: "BAD!CODE", n: "無效2", p: 10, pct: 1, cap: 99999 },
          { c: "2881", n: "富邦金", p: 90, pct: 1.2, cap: 12000 },
          { c: "2330", n: "台積電", p: 1000, pct: 2.5, cap: 260000 },
          { c: "2330", n: "台積電重複", p: 999, pct: 0, cap: 100 },
          { c: "2317", n: "鴻海", p: "", pct: null, cap: "" },
          { c: "2454", n: "零市值", p: 100, pct: 0, cap: 0 },
          { c: "2308", n: "負市值", p: 100, pct: 0, cap: -50 },
        ],
      }],
    }],
  };
  // quotes 有 price 但 chgPct 為 ""，應分別 fallback 到 after 的 pct
  const quotes = new Map([["2330", { price: 1050, chgPct: "" }], ["2881", { price: null, chgPct: 3.1 }]]);
  const tw = KLTop20.buildTwTop20({ after, quotes });
  assert.equal(tw.items.length, 2, "缺有效正市值（空、0、負值）不得入選前 20");
  assert.equal(tw.items[0].code, "2330");
  assert.equal(tw.items[0].price, 1050);
  assert.equal(tw.items[0].pct, 2.5);
  assert.equal(tw.items[1].code, "2881");
  assert.equal(tw.items[1].price, 90);
  assert.equal(tw.items[1].pct, 3.1);

  // 美股價格與漲跌幅分別 fallback
  const us = KLTop20.buildUsTop20({
    usm: { date: "2026-12-16", megas: [{ code: "NVDA", price: 140, chgPct: 1.8 }] },
    quotes: new Map([["NVDA", { price: 145, chgPct: null }]]),
  });
  const nvda = us.items.find(x => x.code === "NVDA");
  assert.equal(nvda.price, 145);
  assert.equal(nvda.pct, 1.8);
});

test("top20: watch.html 已掛載 top20.js、快速入口、IA_B 入口與 BRK-B 支援", () => {
  const html = readFileSync(new URL("../learner/watch.html", import.meta.url), "utf8");
  assert.match(html, /<script src="top20\.js"><\/script>/);
  assert.match(html, /data-top20/);
  assert.match(html, /t20-iab-row/);
  assert.match(html, /id="top20Sheet"/);
  assert.match(html, /isUSStk = c => .*\[.-]\[A-Z]/);
  assert.match(html, /usRetryAfter/);
  assert.match(html, /usFailCount/);
});

test("top20: 美股靜態名單超過 30 天顯示過期警示，30 天內不顯示", () => {
  const data = KLTop20.buildUsTop20({});
  const baseMs = Date.UTC(2026, 11, 17); // 2026-12-17
  assert.equal(KLTop20.isUsListStale("2026-12-17", baseMs + 30 * 86400000), false);
  assert.equal(KLTop20.isUsListStale("2026-12-17", baseMs + 31 * 86400000), true);

  const htmlFresh = KLTop20.renderTop20Html({ market: "us", nowMs: baseMs + 10 * 86400000 }, data);
  assert.doesNotMatch(htmlFresh, /t20-stale/);

  const htmlStale = KLTop20.renderTop20Html({ market: "us", nowMs: baseMs + 35 * 86400000 }, data);
  assert.match(htmlStale, /t20-stale/);
  assert.match(htmlStale, /超過 30 天/);
});
