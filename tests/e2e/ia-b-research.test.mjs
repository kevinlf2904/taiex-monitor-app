// IA-B Phase 3.3：研究區 5 個二級入口內容整理（選股／財報／供應鏈／大戶國會／財經節目）、分組收斂、獨立偏好記憶、深連結、6 斷點與獨立 watch.html PWA 保護
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, mock, watchFrame, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

const EARN_ROWS = [
  ["2330", "台積電", "半導體業", "上市", 3300, 5.1, 36.2, 38.4, 15.2, 9300, 3980, 59.1, 49.5, 42.7],
  ["2317", "鴻海", "其他電子業", "上市", 7800, -3.2, 12.1, 18.0, 3.1, 18000, 430, 6.2, 2.9, 2.4],
  ["1101", "台泥", "水泥工業", "上市", 143, 6.0, 7.6, 3.3, 0.38, 713, 45.7, 18.2, 7.3, 6.4],
  ["1102", "亞泥", "水泥工業", "上市", 70, -2, -12.5, -5, -0.2, 210, -3, 9, -1, -1.4],
  ["1103", "嘉泥", "水泥工業", "上市", 5, 1, 3, 2, 0.1, 15, 0.5, 8, 2, 3],
];
const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const US_EARN = {
  ok: true, source: "Nasdaq 測試", at: new Date().toISOString(), from: day(-14), to: day(14),
  rows: [
    [day(-2), "NVDA", "NVIDIA", 3400, 0.85, 0.75, 13.3, "盤後", "Q3", 0.6],
    [day(-1), "TSLA", "Tesla", 1100, 0.5, 0.62, -19.4, "盤後", "Q3", 0.65],
    [day(2), "AAPL", "Apple", 3600, null, 2.02, null, "盤後", "Q4", 1.85],
  ],
};
const SCREEN_FIX = {
  ok: true, date: "2026-11-24", source: "測試選股",
  ratio: { up: 620, down: 380 },
  lists: [
    { id: "chips", group: "chips", title: "法人連買", desc: "三大法人近期買超", rows: [{ code: "2330", name: "台積電", price: 1050, chgPct: 1.5, note: "連買 3 天" }] },
    { id: "ai", group: "theme", title: "AI 伺服器", desc: "AI 代表股", rows: [{ code: "2317", name: "鴻海", price: 210, chgPct: 1.9 }] },
  ],
};
const CONG_FIX = {
  updated: "2026-11-24T00:00:00Z", cutoff: "2026-11-20", sources: [["House", "https://example.com"]], notes: [],
  people: { p1: { name: "Nancy Pelosi", chamber: "眾議院", state: "CA", party: "D" } },
  trades: [{ pid: "p1", ticker: "AAPL", asset: "Apple Inc.", k: "buy", traded: day(-15), filed: day(-5), amount: "$100,001 - $250,000", owner: "配偶", assetType: "股票", doc: "https://example.com/doc" }],
};
const POD_FIX = {
  updated: new Date().toISOString(),
  shows: [{ id: "s1", name: "股癌", author: "謝孟恭", art: "", feed: "https://example.com/feed" }],
  latest: { "https://example.com/feed": [{ guid: "g1", title: "EP500 測試", date: new Date().toISOString(), audio: "", link: "https://example.com/ep1", dur: 1800 }] },
  eps: { k1: { feed: "https://example.com/feed", guid: "g1", title: "EP500 測試", date: new Date().toISOString(), show: "股癌", tldr: "測試摘要", points: ["重點一"], calls: [{ code: "2330", name: "台積電", dir: "bull", quote: "看好先進封裝" }] } },
};

async function mockResearchApis(ctx) {
  await ctx.route("**/api/oapi?earn=1", r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, ym: "11509", yq: "115Q2", source: "測試", rows: EARN_ROWS }) }));
  await ctx.route("**/data/us-earn.json**", r => r.fulfill({ contentType: "application/json", body: JSON.stringify(US_EARN) }));
  await ctx.route("**/data/earn-hist.json**", r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ updated: "2026-11-24T00:00:00Z", streak: { ym: "2026-09", rows: [] }, pub: { ym: "2026-09", n: 5, total: 5, codes: ["2330"] }, pm: { q: "2026Q2", qp: "2026Q1", qy: "2025Q2", rows: [] } }) }));
  await ctx.route("**/api/screen**", r => r.fulfill({ contentType: "application/json", body: JSON.stringify(SCREEN_FIX) }));
  await ctx.route("**/data/signal-study.json**", r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ updated: "2026-11-24T00:00:00Z", from: "2025-11-01", to: "2026-11-24", stocks: 100, ns: [5, 10, 20], cost: 0.00585, minN: 30, defs: [] }) }));
  await ctx.route("**/data/congress.json**", r => r.fulfill({ contentType: "application/json", body: JSON.stringify(CONG_FIX) }));
  await ctx.route("**/data/podcast/index.json**", r => r.fulfill({ contentType: "application/json", body: JSON.stringify(POD_FIX) }));
  await ctx.route("**/api/podcast**", r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, audio: false, notes: false, shows: [] }) }));
  await ctx.route("**/data/market/after.json**", r => r.fulfill({ contentType: "application/json", body: JSON.stringify({
    date: "2026-11-24", updated: "2026-11-24T09:45:00Z", hist: [],
    ranks: [
      { id: "mcap", title: "市值排行", desc: "收盤市值排行", tabs: [{ id: "cap", t: "市值", keys: ["cap", "v"], rows: [{ c: "2330", n: "台積電", p: 1050, pct: 1.45, cap: 272000, v: 28500 }] }] },
      { id: "rev", title: "營收總表排行", desc: "月營收排行", tabs: [{ id: "yoy", t: "年增率", keys: ["rev", "yoy"], rows: [{ c: "2330", n: "台積電", p: 1050, pct: 1.45, rev: 3300, yoy: 36.2 }] }, { id: "rv", t: "營收最高", keys: ["rev", "yoy"], rows: [{ c: "2317", n: "鴻海", p: 210, pct: 1.9, rev: 7800, yoy: 12.1 }] }] },
      { id: "div", title: "股利總表排行", desc: "殖利率與估值排行", tabs: [{ id: "dy", t: "殖利率最高", keys: ["dy", "pe"], rows: [{ c: "2603", n: "長榮", p: 210, pct: 0.5, dy: 9.8, pe: 6.2 }] }, { id: "pe", t: "本益比最低", keys: ["dy", "pe"], rows: [{ c: "2609", n: "陽明", p: 72, pct: -0.2, dy: 8.1, pe: 5.4 }] }] },
    ],
  }) }));
}

async function openResearchIa(path, { width = 1280, touch = false, seed = null } = {}) {
  const ctx = await B.newContext({ viewport: { width, height: 860 }, hasTouch: touch, isMobile: touch, serviceWorkers: "block" });
  await ctx.addInitScript(() => { try { localStorage.setItem("kline:watch:onbOff", "true"); } catch {} });
  if (seed) await ctx.addInitScript(s => { for (const [k, v] of Object.entries(s)) localStorage.setItem("kline:" + k, JSON.stringify(v)); }, seed);
  await mock(ctx);
  await mockResearchApis(ctx);
  const p = await ctx.newPage(); const errs = [];
  p.on("pageerror", e => errs.push(e.message));
  p.on("dialog", d => d.accept());
  await p.goto(`${S.url}/learner/${path}`, { waitUntil: "domcontentloaded" });
  return { ctx, p, errs };
}

test("選股：IA-B 5 大分組收斂減橫滑（多因子升至 L4）、子頁記憶、深連結與絕不覆寫舊鍵 kline:watch:scrg", async () => {
  const { ctx, p, errs } = await openResearchIa("index.html#research/screen", {
    width: 1280,
    seed: { "watch:scrg": "fund" },
  });
  const f = await watchFrame(p);
  await f.waitForFunction(() => W.lt === "screen" && document.querySelectorAll("#scrCatSeg button").length === 5, null, { timeout: 10000 });

  // 尊重既有 watch:scrg 偏好，首次進入自動對應「主題快篩 → 基本」
  assert.deepEqual(await f.$$eval("#scrCatSeg button", L => L.map(b => b.textContent.trim())), ["總覽", "條件選股", "評分強弱", "訊號回測", "主題快篩"]);
  assert.equal(await f.getAttribute('#scrCatSeg [data-scrcat="themes"]', "aria-pressed"), "true");
  assert.equal(await f.getAttribute('#scrSubSeg [data-sg="fund"]', "aria-pressed"), "true");

  // 切到總覽：單項不顯示第二列 #scrSubSeg
  await f.click('#scrCatSeg [data-scrcat="overview"]');
  await f.waitForFunction(() => W.scrG === "smart");
  assert.equal(await f.locator("#scrSubSeg").count(), 0, "總覽不需冗餘第二列");

  // 切到條件選股：僅顯示 2 顆子鈕
  await f.click('#scrCatSeg [data-scrcat="filter"]');
  await f.waitForSelector("#scrSubSeg button", { timeout: 10000 });
  assert.deepEqual(await f.$$eval("#scrSubSeg button", L => L.map(b => b.textContent.trim())), ["條件組合", "自訂條件"]);
  await f.click('#scrSubSeg [data-sg="custom"]');
  await f.waitForFunction(() => W.scrG === "custom");

  // 切到評分強弱：IA-B 2.0 多因子（mf）升至 L4 顯示 3 顆子鈕，綜合評分不再出現 L5 data-scm 列
  await f.click('#scrCatSeg [data-scrcat="rank"]');
  await f.waitForFunction(() => W.scrG === "score" && !W.mf.loading && (W.mf.days.length > 0 || !!W.mf.err), null, { timeout: 10000 });
  assert.deepEqual(await f.$$eval("#scrSubSeg button", L => L.map(b => b.textContent.trim())), ["評分", "多因子", "相對強弱"]);
  assert.equal(await f.locator("#lx [data-scm]").count(), 0, "IA-B 2.0 綜合評分移除 L5 評分方式切換列");
  assert.match(await f.textContent("#lx"), /市場 → 資金籌碼/);
  await f.click('#scrSubSeg [data-sg="mf"]');
  await f.waitForFunction(() => W.scrG === "mf", null, { timeout: 5000 });
  assert.match(await f.textContent("#lx"), /多因子/);

  // 切到訊號回測：1 次點擊直達且無第二列
  await f.click('#scrCatSeg [data-scrcat="backtest"]');
  await f.waitForFunction(() => W.scrG === "sig");
  assert.equal(await f.locator("#scrSubSeg").count(), 0, "訊號回測不需第二列");

  // 驗證新鍵獨立寫入且舊鍵 kline:watch:scrg 保持原值 "fund"
  assert.equal(await f.evaluate(() => JSON.parse(localStorage.getItem("kline:nav:v1:scrG"))), "sig");
  assert.equal(await f.evaluate(() => JSON.parse(localStorage.getItem("kline:watch:scrg"))), "fund", "絕不可覆寫既有 kline:watch:scrg");

  // 深連結直達子頁（含 research/screen/mf 與 kline）與切出切回保留
  await p.evaluate(() => goTab("research/screen/mf"));
  await f.waitForFunction(() => W.lt === "screen" && W.scrG === "mf", null, { timeout: 10000 });
  await p.evaluate(() => goTab("research/screen/kline"));
  await f.waitForFunction(() => W.lt === "screen" && W.scrG === "kline", null, { timeout: 10000 });
  await p.click('#zoneNav [data-zsub="podcast"]');
  await f.waitForFunction(() => W.lt === "pod", null, { timeout: 10000 });
  await p.click('#zoneNav [data-zsub="screen"]');
  await f.waitForFunction(() => W.lt === "screen" && W.scrG === "kline", null, { timeout: 10000 });

  await ctx.close(); assert.deepEqual(errs, []);
});

test("財報：IA-B 一列篩選＋一列檢視（承接盤後 3 檔基本面榜）、獨立記憶 nav:v1:earn（不覆寫 watch:er）與深連結", async () => {
  const { ctx, p, errs } = await openResearchIa("index.html#research/earnings", {
    width: 1280,
    seed: { "watch:er": { reg: "tw", view: "pm", usv: "recent", rk: {}, mk: "全部", min: true, big: true, ind: "" } },
  });
  const f = await watchFrame(p);
  await f.waitForFunction(() => W.lt === "earn" && document.querySelectorAll("#erViewSeg .tgrp").length === 4, null, { timeout: 10000 });

  // 尊重既有 watch:er 偏好（pm → 業績排行）；分組名稱當小標籤，子頁全部在同一排（含盤後 3 檔基本面榜）
  assert.deepEqual(await f.$$eval("#erViewSeg .tgrp", L => L.map(b => b.textContent.trim())), ["總覽行事曆", "業績排行", "持股與比較", "進階研究"]);
  assert.equal(await f.getAttribute('#erViewSeg [data-ergrp-lab="rank"]', "data-on"), "");
  assert.deepEqual(await f.$$eval("#erViewSeg button[data-erv]", L => L.map(b => b.textContent.trim())), ["總覽", "行事曆", "月營收", "連續成長", "EPS", "獲利能力", "三率轉折", "產業比較", "市值排行", "營收總表", "股利估值榜", "我的持股", "同業比較", "估值地圖", "事件回測", "小學堂"]);
  assert.equal(await f.getAttribute('#erViewSeg [data-erv="pm"]', "aria-pressed"), "true");
  assert.equal(await f.locator("#erSubSeg").count(), 0, "不再有第二排子頁");
  // 篩選列：台股／美股、只看自選，加上內容裡的市場別與排除小型公司
  await f.waitForSelector("#erFilt [data-ermk]", { timeout: 10000 });
  assert.equal(await f.locator("#lx .erbar").count(), 0, "勾選條件搬到篩選列，內容裡不再重複");
  await f.click('#erFilt [data-ermk="上市"]');
  await f.waitForFunction(() => ER().mk === "上市", null, { timeout: 5000 });
  await f.click('#erFilt [data-ermk="全部"]');

  // 切到盤後 3 檔基本面榜：市值排行／營收總表／股利估值榜，並測 [data-aft] 子分頁切換
  await f.click('#erViewSeg [data-erv="mcap"]');
  await f.waitForSelector("#lx .earn-af .afrank tbody tr", { timeout: 10000 });
  assert.match(await f.textContent("#lx .earn-af"), /市值排行[\s\S]*台積電/);
  await f.click('#erViewSeg [data-erv="afrev"]');
  await f.waitForSelector('#lx .earn-af [data-aft="rev:rv"]', { timeout: 10000 });
  await f.click('#lx .earn-af [data-aft="rev:rv"]');
  await f.waitForFunction(() => /鴻海/.test($("#lx .earn-af")?.innerText || ""), null, { timeout: 5000 });
  await f.click('#erViewSeg [data-erv="div"]');
  await f.waitForSelector('#lx .earn-af [data-aft="div:pe"]', { timeout: 10000 });
  await f.click('#lx .earn-af [data-aft="div:pe"]');
  await f.waitForFunction(() => /陽明/.test($("#lx .earn-af")?.innerText || ""), null, { timeout: 5000 });

  // 切到總覽 → 點「看前 50 名 ›」自動切回業績排行 → 月營收
  await f.click('#erViewSeg [data-erv="sum"]');
  await f.waitForSelector('.earn [data-ergo="rev"]', { timeout: 10000 });
  await f.click('.earn [data-ergo="rev"]');
  await f.waitForFunction(() => ER().view === "rev" && document.querySelector('#erViewSeg [data-ergrp-lab="rank"]')?.hasAttribute("data-on"), null, { timeout: 10000 });

  // 切到美股：3 組
  await f.click('#erRegSeg [data-erreg="us"]');
  await f.waitForFunction(() => ER().reg === "us" && document.querySelectorAll("#erViewSeg .tgrp").length === 3, null, { timeout: 10000 });
  assert.deepEqual(await f.$$eval("#erViewSeg .tgrp", L => L.map(b => b.textContent.trim())), ["財報行事曆", "驚喜與財測", "小學堂"]);
  await f.click('#erViewSeg [data-erv="learn"]');
  await f.waitForFunction(() => ER().usv === "learn");

  // 驗證新鍵 nav:v1:earn 獨立寫入，且舊鍵 watch:er 維持原本的 tw / pm
  assert.equal(await f.evaluate(() => JSON.parse(localStorage.getItem("kline:nav:v1:earn")).reg), "us");
  assert.equal(await f.evaluate(() => JSON.parse(localStorage.getItem("kline:watch:er")).reg), "tw", "絕不可覆寫既有 kline:watch:er");
  assert.equal(await f.evaluate(() => JSON.parse(localStorage.getItem("kline:watch:er")).view), "pm", "絕不可覆寫既有 kline:watch:er.view");

  // 深連結直達台股 eps、mcap 與美股 beat，切出再回不重置為 sum
  await p.evaluate(() => goTab("research/earnings/mcap"));
  await f.waitForFunction(() => ER().reg === "tw" && ER().view === "mcap", null, { timeout: 10000 });
  await p.evaluate(() => goTab("research/earnings/eps"));
  await f.waitForFunction(() => ER().reg === "tw" && ER().view === "eps", null, { timeout: 10000 });
  await p.evaluate(() => goTab("research/earnings/us/beat"));
  await f.waitForFunction(() => ER().reg === "us" && ER().usv === "beat", null, { timeout: 10000 });
  await p.click('#zoneNav [data-zsub="supply"]');
  await f.waitForFunction(() => W.lt === "ind", null, { timeout: 10000 });
  await p.click('#zoneNav [data-zsub="earnings"]');
  await f.waitForFunction(() => W.lt === "earn" && ER().reg === "us" && ER().usv === "beat", null, { timeout: 10000 });

  await ctx.close(); assert.deepEqual(errs, []);
});

test("供應鏈、機構與大戶申報與財經節目：跨區導流市場資金籌碼、正名一致、深連結與子頁保留", async () => {
  const { ctx, p, errs } = await openResearchIa("index.html#research/supply/rel", { width: 1280 });
  const f = await watchFrame(p);
  await f.waitForFunction(() => W.lt === "ind" && W.indS.view === "rel", null, { timeout: 10000 });

  // 供應鏈題材內頁「到資金籌碼看成分股 ›」在 IA-B 導向「市場 → 資金籌碼」並同步外層導覽
  await f.evaluate(() => {
    const T = INDT.get("tw-cowos"), codes = [...new Set(T.segs.flatMap(g => g.c.map(x => x[0])))];
    W.mf.days = Array.from({ length: 10 }, (_, i) => ({ date: `2026-10-${String(5 + i).padStart(2, "0")}`, rows: codes.map(c => [c, "測試" + c, 100, 1, 1000, 500, 0, 9000]) }));
    W.mf.model = null;
  });
  await p.evaluate(() => goTab("research/supply/theme/tw-cowos"));
  await f.waitForSelector("[data-iflow]", { timeout: 10000 });
  assert.match(await f.textContent("[data-iflow]"), /到資金籌碼看成分股/);
  await f.click("[data-iflow]");
  await f.waitForFunction(() => W.lt === "money", null, { timeout: 10000 });
  await p.waitForFunction(() => CUR_ZONE === "market" && CUR_SUB === "flow", null, { timeout: 10000 });

  // 機構與大戶申報：IA-B 三組分隔標籤（美股／台股／彙整）、正名標題與 aria-label、深連結與子頁保留
  await p.evaluate(() => goTab("research/congress"));
  await f.waitForFunction(() => W.lt === "cong" && document.querySelectorAll("#congSeg button").length === 7, null, { timeout: 10000 });
  assert.equal(await f.textContent("#lTools .cg-t"), "機構與大戶申報");
  assert.equal(await f.getAttribute("#congSeg", "aria-label"), "機構與大戶申報分頁");
  assert.deepEqual(await f.$$eval("#congSeg .tgrp", L => L.map(s => s.textContent.trim())), ["美股", "台股", "彙整"]);
  assert.match(await f.evaluate(() => usHoldersHtml("AAPL")), /「機構與大戶申報」分頁/);

  await p.evaluate(() => goTab("research/congress/tdcc"));
  await f.waitForFunction(() => W.lt === "cong" && W.cv === "tdcc", null, { timeout: 10000 });
  await p.evaluate(() => goTab("research/congress/fol"));
  await f.waitForFunction(() => W.lt === "cong" && W.cv === "fol", null, { timeout: 10000 });

  // 財經節目：正名 aria-label="財經節目"、#research/podcast/cons 深連結，且切出再回大戶國會／財經節目皆保留原位置
  await p.evaluate(() => goTab("research/podcast/cons"));
  await f.waitForFunction(() => W.lt === "pod" && POD.view === "cons", null, { timeout: 10000 });
  assert.equal(await f.getAttribute("#podSeg", "aria-label"), "財經節目");
  await p.click('#zoneNav [data-zsub="congress"]');
  await f.waitForFunction(() => W.lt === "cong" && W.cv === "fol", null, { timeout: 10000 });
  await p.click('#zoneNav [data-zsub="podcast"]');
  await f.waitForFunction(() => W.lt === "pod" && POD.view === "cons", null, { timeout: 10000 });

  await ctx.close(); assert.deepEqual(errs, []);
});

test("6 斷點（375/390/430/768/834/1280）無橫向溢位與 44px 觸控目標＋獨立 watch.html PWA 完整保護", async () => {
  for (const width of [375, 390, 430, 768, 834, 1280]) {
    const touch = width < 700;
    const { ctx, p, errs } = await openResearchIa("index.html#research/screen", { width, touch });
    const f = await watchFrame(p);
    await f.waitForFunction(() => W.lt === "screen" && document.querySelectorAll("#scrCatSeg button").length === 5, null, { timeout: 10000 });
    assert.ok(await noHOverflow(p), `research/screen 外層 ${width}px 不可溢位`);
    if (touch) {
      const minH = await f.evaluate(() => Math.min(...[...document.querySelectorAll("#scrCatSeg button")].map(b => Math.round(b.getBoundingClientRect().height))));
      assert.ok(minH >= 44, `research/screen 手機 ${width}px #scrCatSeg 觸控高須 >=44px（目前 ${minH}px）`);
    }

    await p.click('#zoneNav [data-zsub="earnings"]');
    await f.waitForFunction(() => W.lt === "earn" && document.querySelectorAll("#erViewSeg .tgrp").length === 4, null, { timeout: 10000 });
    assert.ok(await noHOverflow(p), `research/earnings 外層 ${width}px 不可溢位`);
    if (touch) {
      const minH = await f.evaluate(() => Math.min(...[...document.querySelectorAll("#erViewSeg button:not(.segall), #erRegSeg button")].map(b => Math.round(b.getBoundingClientRect().height))));
      assert.ok(minH >= 44, `research/earnings 手機 ${width}px #erViewSeg／#erRegSeg 觸控高須 >=44px（目前 ${minH}px）`);
    }

    await p.click('#zoneNav [data-zsub="supply"]');
    await f.waitForFunction(() => W.lt === "ind" && document.querySelectorAll('#lx .scrseg[aria-label="供應鏈題材地圖"] button').length === 6, null, { timeout: 10000 });
    assert.ok(await noHOverflow(p), `research/supply 外層 ${width}px 不可溢位`);
    if (touch) {
      const minH = await f.evaluate(() => Math.min(...[...document.querySelectorAll('#lx .scrseg[aria-label="供應鏈題材地圖"] button')].map(b => Math.round(b.getBoundingClientRect().height))));
      assert.ok(minH >= 44, `research/supply 手機 ${width}px 子導覽觸控高須 >=44px（目前 ${minH}px）`);
    }

    await p.click('#zoneNav [data-zsub="congress"]');
    await f.waitForFunction(() => W.lt === "cong" && document.querySelectorAll("#congSeg button:not(.segall)").length === 7, null, { timeout: 10000 });
    assert.ok(await noHOverflow(p), `research/congress 外層 ${width}px 不可溢位`);
    if (touch) {
      const minH = await f.evaluate(() => Math.min(...[...document.querySelectorAll("#congSeg button:not(.segall)")].map(b => Math.round(b.getBoundingClientRect().height))));
      assert.ok(minH >= 44, `research/congress 手機 ${width}px #congSeg 觸控高須 >=44px（目前 ${minH}px）`);
    }

    await p.click('#zoneNav [data-zsub="podcast"]');
    await f.waitForFunction(() => W.lt === "pod" && document.querySelectorAll("#podSeg button:not(.segall)").length === 4, null, { timeout: 10000 });
    assert.ok(await noHOverflow(p), `research/podcast 外層 ${width}px 不可溢位`);
    if (touch) {
      const minH = await f.evaluate(() => Math.min(...[...document.querySelectorAll("#podSeg button:not(.segall)")].map(b => Math.round(b.getBoundingClientRect().height))));
      assert.ok(minH >= 44, `research/podcast 手機 ${width}px #podSeg 觸控高須 >=44px（目前 ${minH}px）`);
    }
    await ctx.close(); assert.deepEqual(errs, []);
  }

  // 獨立 watch.html PWA：完整保留 12 項選股列、13 項台股財報列與無 IA-B .tgrp 的 7 項大戶國會列
  {
    const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 390, touch: true });
    await p.evaluate(() => setLt("screen"));
    await p.waitForSelector("#lx .scrseg [data-sg]");
    assert.equal(await p.locator("#scrCatSeg").count(), 0, "獨立 watch.html 不顯示 IA-B 選股分組列");
    assert.equal(await p.locator("#lx .scrseg [data-sg]").count(), 12, "獨立 watch.html 保留完整 12 項選股分類");
    await p.evaluate(() => setLt("earn"));
    await p.waitForSelector("#lTools [data-erv]");
    assert.equal(await p.locator("#erViewSeg").count(), 0, "獨立 watch.html 不顯示 IA-B 財報分組列");
    assert.equal(await p.locator("#lTools [data-erv]").count(), 13, "獨立 watch.html 保留完整 13 項台股財報子頁");
    await p.evaluate(() => setLt("cong"));
    await p.waitForSelector("#congSeg button");
    assert.equal(await p.locator("#congSeg .tgrp").count(), 0, "獨立 watch.html 保留原本無分隔標籤的大戶國會列");
    await ctx.close(); assert.deepEqual(errs, []);
  }
});
