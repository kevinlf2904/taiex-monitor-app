// 大盤 → 預測市場 P2 E2E（390／1280）：機率走勢小圖（分選項／領先翻轉不混線／累積中）、已結算回顧（多選項領先名）、追蹤清單與 24 小時異動提醒、404 降級與 XSS 防護
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

const POLY_DATA = {
  ok: true,
  at: "2026-12-17T00:00:00.000Z",
  source: "Polymarket",
  events: [
    {
      id: "ev-trend",
      title: "Fed Decision in January 2027?",
      url: "https://polymarket.com/event/fed-jan",
      cat: "聯準會與利率",
      by: { src: "title", kw: "Fed" },
      vol: 3e7,
      vol24: 5e6,
      low: false,
      end: "2027-01-31",
      endAt: "2027-01-31T16:00:00.000Z",
      markets: [
        { id: "m-cut", q: "25 bps decrease?", label: "25 bps decrease", yes: 0.68, d1: 0.13, vol: 3e6 },
        { id: "m-hold", q: "No change?", label: "No change", yes: 0.32, d1: -0.13, vol: 2e6 },
      ],
    },
    {
      id: "ev-nohist",
      title: "Nvidia market cap above $5T in 2027?",
      url: "https://polymarket.com/event/nvda-5t",
      cat: "美股與企業",
      by: { src: "title", kw: "Nvidia" },
      vol: 8e6,
      vol24: 1e6,
      low: false,
      end: "2027-02-28",
      endAt: "2027-02-28T16:00:00.000Z",
      markets: [{ id: "m-nvda", q: "Above $5T?", label: "Yes", yes: 0.45, d1: 0.03, vol: 1e6 }],
    },
  ],
};

const HIST_DATA = {
  version: 2,
  updated: "2026-12-17T00:00:00.000Z",
  keepDays: 180,
  events: {
    "ev-trend": {
      title: "Fed Decision in January 2027?",
      cat: "聯準會與利率",
      url: "https://polymarket.com/event/fed-jan",
      end: "2027-01-31",
      options: {
        "m-cut": {
          opt: "25 bps decrease",
          pts: [
            ["2026-12-12", 0.42],
            ["2026-12-14", 0.48],
            ["2026-12-16", 0.55],
            ["2026-12-17", 0.68],
          ],
        },
        "m-hold": {
          opt: "No change",
          pts: [
            ["2026-12-12", 0.58],
            ["2026-12-14", 0.52],
            ["2026-12-16", 0.45],
            ["2026-12-17", 0.32],
          ],
        },
      },
    },
  },
  resolved: [
    {
      id: "res-hit",
      title: "Fed Decision in December 2026?",
      cat: "聯準會與利率",
      url: "https://polymarket.com/event/fed-dec",
      end: "2026-12-15",
      resolvedAt: "2026-12-15",
      isSingleBinary: false,
      outcome: "25 bps decrease",
      outcomeId: "m-dec-cut",
      outcomeYes: true,
      preProb: 0.82,
      preDate: "2026-12-14",
      preOpt: "25 bps decrease",
      preOptId: "m-dec-cut",
      hit: true,
    },
    {
      id: "res-miss",
      title: 'Oil <img src=x onerror="window.__xss=1"> above $90?',
      cat: "原物料與加密貨幣",
      url: "https://polymarket.com/event/oil-90",
      end: "2026-12-14",
      resolvedAt: "2026-12-14",
      isSingleBinary: true,
      outcome: "否",
      outcomeYes: false,
      preProb: 0.66,
      preDate: "2026-12-13",
      preOpt: "是",
      hit: false,
    },
    {
      id: "res-na",
      title: "No snapshot resolved event?",
      cat: "美股與企業",
      url: "https://polymarket.com/event/no-snap",
      end: "2026-12-13",
      resolvedAt: "2026-12-13",
      isSingleBinary: true,
      outcome: "是",
      outcomeYes: true,
      preProb: null,
      preDate: null,
      preOpt: null,
      hit: null,
    },
  ],
};

for (const width of [1280, 390]) test(`預測市場 P2 ${width}px：分選項走勢圖、已結算回顧、追蹤提醒與 XSS 防護`, async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width, touch: width < 500 });
  await ctx.route("**/api/poly", r => r.fulfill({ contentType: "application/json", body: JSON.stringify(POLY_DATA) }));
  await ctx.route("**/data/poly-zh.json", r => r.fulfill({ status: 404, body: "not found" }));
  await ctx.route("**/data/poly-history.json", r => r.fulfill({ contentType: "application/json", body: JSON.stringify(HIST_DATA) }));

  // 預設先在 localStorage 放一個既有使用者鍵，確認追蹤功能不會清除或動到它
  await p.evaluate(() => { localStorage.setItem("user_keep_key", "preserve_me"); setLt("mkt"); });
  await p.waitForTimeout(300);
  await p.click('#lx [data-mk="mkReg"][data-v="poly"]');
  await p.waitForSelector('#lx .mk.pm[data-pmk="c:ev-trend"]');

  // 1. 展開有歷史快照的事件 → 顯示領先選項原生 SVG 走勢圖
  await p.click('#lx .mk.pm[data-pmk="c:ev-trend"] .pmtog');
  await p.waitForSelector('#lx .mk.pm[data-pmk="c:ev-trend"] .pm-trend-svg polyline');
  const trendTxt = await p.textContent('#lx .mk.pm[data-pmk="c:ev-trend"] .pm-trend');
  assert.match(trendTxt, /機率走勢（4 天）/);
  assert.match(trendTxt, /25 bps decrease/);
  assert.match(trendTxt, /12\/12/);
  assert.match(trendTxt, /12\/17/);

  // 點另一個選項（No change）→ 走勢圖切換為該選項走勢（負變動）
  await p.click('#lx .mk.pm[data-pmk="c:ev-trend"] [data-pmopt="1"]');
  const trendHoldTxt = await p.textContent('#lx .mk.pm[data-pmk="c:ev-trend"] .pm-trend');
  assert.match(trendHoldTxt, /No change/);
  assert.match(trendHoldTxt, /▼26\.0 個百分點/);

  // 展開無歷史快照的事件 → 顯示「機率走勢累積中」
  await p.click('#lx .mk.pm[data-pmk="c:ev-nohist"] .pmtog');
  const emptyTrendTxt = await p.textContent('#lx .mk.pm[data-pmk="c:ev-nohist"] .pm-trend');
  assert.match(emptyTrendTxt, /機率走勢累積中/);
  assert.equal(await p.$('#lx .mk.pm[data-pmk="c:ev-nohist"] .pm-trend-svg'), null);

  // 2. 已結算回顧：猜對／猜錯／資料不足、多選項顯示領先選項名，且惡意標籤未注入
  const resTxt = await p.textContent('#lx [data-fold="mx-pm-resolved"]');
  assert.match(resTxt, /已結算回顧/);
  assert.match(resTxt, /市場猜對/);
  assert.match(resTxt, /領先「25 bps decrease」/);
  assert.match(resTxt, /市場猜錯/);
  assert.match(resTxt, /結算前機率資料不足/);
  assert.match(resTxt, /資料不足/);
  assert.equal(await p.evaluate(() => window.__xss), undefined);
  assert.equal(await p.$$eval("#lx .pm-res-list img", L => L.length), 0);

  // 3. 追蹤清單與 24 小時異動提醒（顯示異動選項名、原／現機率、24 小時）
  assert.equal(await p.$("#lx .pm-alert-banner"), null, "未追蹤時不顯示異動提醒");
  await p.click('#lx .mk.pm[data-pmk="c:ev-trend"] [data-pmwatch="ev-trend"]');
  await p.waitForSelector("#lx .pm-alert-banner");
  const alertTxt = await p.textContent("#lx .pm-alert-banner");
  assert.match(alertTxt, /追蹤事件 24 小時異動提醒/);
  assert.match(alertTxt, /選項「25 bps decrease」/);
  assert.match(alertTxt, /24 小時/);
  assert.match(alertTxt, /13\.0 個百分點/);
  assert.match(alertTxt, /55% → 68%/);
  assert.ok(await p.$('#lx .mk.pm.pm-alert[data-pmk="c:ev-trend"] .pm-alert-chip'));

  // 確認 localStorage 使用獨立鍵且保留既有鍵
  const lsCheck = await p.evaluate(() => ({
    keep: localStorage.getItem("user_keep_key"),
    watch: JSON.parse(localStorage.getItem("kline:polyWatch:v1") || "null"),
  }));
  assert.equal(lsCheck.keep, "preserve_me");
  assert.deepEqual(lsCheck.watch.ids, ["ev-trend"]);
  assert.equal(lsCheck.watch.threshold, 0.1);

  // 切換門檻至 15%（0.15 > 0.13）→ 提醒橫幅消失
  await p.click('#lx [data-pmth="0.15"]');
  assert.equal(await p.$("#lx .pm-alert-banner"), null);

  // 僅看追蹤篩選
  await p.click("#lx [data-pmonly]");
  assert.equal(await p.$$eval("#lx #pmList .mk.pm", L => L.length), 1);
  assert.ok(await p.$('#lx #pmList .mk.pm[data-pmk="c:ev-trend"]'));
  await p.click("#lx [data-pmonly]");
  assert.equal(await p.$$eval("#lx #pmList .mk.pm", L => L.length), 2);

  assert.ok(await noHOverflow(p), `${width}px 無水平溢出`);
  await ctx.close();
  assert.deepEqual(errs, []);
});

test("poly-history.json 404 時優雅降級為累積中且無錯誤", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 1280 });
  await ctx.route("**/api/poly", r => r.fulfill({ contentType: "application/json", body: JSON.stringify(POLY_DATA) }));
  await ctx.route("**/data/poly-zh.json", r => r.fulfill({ status: 404, body: "not found" }));
  await ctx.route("**/data/poly-history.json", r => r.fulfill({ status: 404, body: "not found" }));

  await p.evaluate(() => setLt("mkt"));
  await p.waitForTimeout(300);
  await p.click('#lx [data-mk="mkReg"][data-v="poly"]');
  await p.waitForSelector('#lx .mk.pm[data-pmk="c:ev-trend"]');

  await p.click('#lx .mk.pm[data-pmk="c:ev-trend"] .pmtog');
  assert.match(await p.textContent('#lx .mk.pm[data-pmk="c:ev-trend"] .pm-trend'), /機率走勢累積中/);
  assert.match(await p.textContent('#lx [data-fold="mx-pm-resolved"]'), /尚無已結算事件回顧資料/);

  await ctx.close();
  assert.deepEqual(errs, []);
});
