// IA-B Phase 3.2：看盤區 5 個二級入口整理（自選／盤中監控／熱門排行／ETF／盯盤工具）、跨區導流、獨立偏好記憶、6 斷點與獨立 watch.html PWA 保護
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, mock, watchFrame, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

const AFTER_FIX = {
  date: "2026-11-24",
  updated: "2026-11-24T09:45:00Z",
  hist: [
    { d: "2026-11-23", inst: { foreign: 50.2, trust: 12.1, dealer: -5.3, total: 57.0 }, margin: { finBal: 3120, finChg: 15.2, shortBal: 280000, shortChg: 1200 } },
    { d: "2026-11-24", inst: { foreign: -25.4, trust: 18.6, dealer: 3.1, total: -3.7 }, margin: { finBal: 3132, finChg: 12.0, shortBal: 278500, shortChg: -1500 } },
  ],
  frDate: "2026-11-24",
  fr: { 2330: 74.5, 2317: 41.2 },
  frPrev: { 2330: 74.1, 2317: 41.6 },
  ranks: [
    { id: "mcap", title: "市值排行", desc: "收盤市值前段個股", tabs: [{ id: "all", t: "全市場", keys: ["cap", "v"], rows: [{ c: "2330", n: "台積電", p: 1050, pct: 1.45, cap: 272000, v: 28500 }] }] },
  ],
};

const HOT_TW = {
  ok: true, live: true, date: "2026-11-24", source: "測試排行",
  rows: [
    { code: "2330", name: "台積電", price: 1050, chg: 15, chgPct: 1.45, vol: 28500, value: 299.2, foreign: 12500, trust: 2100 },
    { code: "2317", name: "鴻海", price: 210, chg: 4, chgPct: 1.94, vol: 45200, value: 94.9, foreign: 8400, trust: 1500 },
  ],
};

const HOT_US = {
  ok: true, live: true, date: "2026-11-24", source: "Yahoo Finance",
  rows: [
    { code: "NVDA", name: "NVIDIA", price: 142.5, chg: 3.2, chgPct: 2.3, vol: 52000000 },
    { code: "AAPL", name: "Apple", price: 229.8, chg: 1.1, chgPct: 0.48, vol: 31000000 },
  ],
};

const HOT_ETF = {
  ok: true, live: true, date: "2026-11-24", source: "證交所、櫃買中心",
  rows: [
    { code: "0050", name: "元大台灣50", price: 195.5, chg: 2.1, chgPct: 1.09, vol: 18500, value: 36.1 },
    { code: "0056", name: "元大高股息", price: 37.8, chg: 0.25, chgPct: 0.67, vol: 42000, value: 15.9 },
  ],
};

const ETF_ANN = {
  updated: "2026-11-24T00:00:00Z",
  rows: [
    { code: "0050", name: "元大台灣50", cat: "市值型", first: "2003-06", last: "2026-11", p: { "1": { cagr: 22.4, mdd: 11.2, years: 1 }, "3": { cagr: 18.1, mdd: 14.5, years: 3 }, "5": { cagr: 15.3, mdd: 24.8, years: 5 }, "10": { cagr: 14.1, mdd: 24.8, years: 10 }, max: { cagr: 11.2, mdd: 48.0, years: 23 } } },
    { code: "0056", name: "元大高股息", cat: "高股息", first: "2007-12", last: "2026-11", p: { "1": { cagr: 12.1, mdd: 8.5, years: 1 }, "3": { cagr: 14.2, mdd: 10.3, years: 3 }, "5": { cagr: 12.5, mdd: 18.2, years: 5 }, "10": { cagr: 10.8, mdd: 18.2, years: 10 }, max: { cagr: 9.1, mdd: 35.0, years: 18 } } },
  ],
};

async function mockWatchApis(ctx) {
  await ctx.route("**/data/market/after.json**", r => r.fulfill({ contentType: "application/json", body: JSON.stringify(AFTER_FIX) }));
  await ctx.route("**/data/etf-annual.json**", r => r.fulfill({ contentType: "application/json", body: JSON.stringify(ETF_ANN) }));
  await ctx.route("**/api/annual**", r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: false }) }));
  await ctx.route("**/api/hot**", r => {
    const u = new URL(r.request().url());
    const tp = u.searchParams.get("type") || "";
    if (tp === "rows") return r.fallback();
    if (tp === "etf") return r.fulfill({ contentType: "application/json", body: JSON.stringify(HOT_ETF) });
    if (tp.startsWith("us")) return r.fulfill({ contentType: "application/json", body: JSON.stringify(HOT_US) });
    return r.fulfill({ contentType: "application/json", body: JSON.stringify(HOT_TW) });
  });
  await ctx.route("**/api/oapi**", r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, total: 1, all: 1, cols: ["公司代號", "公司名稱"], codeKey: "公司代號", rows: [{ 公司代號: "2330", 公司名稱: "台積電" }], more: false }) }));
}

async function openWatchIa(path, { width = 1280, touch = false, seed = null } = {}) {
  const ctx = await B.newContext({ viewport: { width, height: 860 }, hasTouch: touch, isMobile: touch, serviceWorkers: "block" });
  await ctx.addInitScript(() => { try { localStorage.setItem("kline:watch:onbOff", "true"); } catch {} });
  if (seed) await ctx.addInitScript(s => { for (const [k, v] of Object.entries(s)) localStorage.setItem("kline:" + k, JSON.stringify(v)); }, seed);
  await mock(ctx);
  await mockWatchApis(ctx);
  const p = await ctx.newPage(); const errs = [];
  p.on("pageerror", e => errs.push(e.message));
  p.on("dialog", d => d.accept());
  await p.goto(`${S.url}/learner/${path}`, { waitUntil: "domcontentloaded" });
  return { ctx, p, errs };
}

test("自選與盤中監控：多群組與排序切換、IA-B 空群組提示、盤中監控切換與深連結", async () => {
  const { ctx, p, errs } = await openWatchIa("index.html#watch/list", {
    width: 1280,
    seed: { "watch:groups": [{ name: "台股", list: ["2330", "2317"] }, { name: "觀察名單", list: [] }], "watch:gi": 0 },
  });
  const f = await watchFrame(p);
  await f.waitForFunction(() => W.lt === "watch" && document.querySelectorAll("#groups button").length >= 3, null, { timeout: 10000 });

  // 切換排序
  await f.click('#sortSeg [data-sort="chg"]');
  await f.waitForFunction(() => W.sort === "chg");
  assert.equal(await f.getAttribute('#sortSeg [data-sort="chg"]', "aria-pressed"), "true");

  // 切到空群組：IA-B 2.0 應引導至「市場 › 市場排行」，點按鈕跨區直達且頂部帶出「‹ 回自選」
  await f.click('#groups [data-g="1"]');
  await f.waitForSelector("#wl .empty", { timeout: 10000 });
  const emptyText = await f.textContent("#wl .empty");
  assert.match(emptyText, /市場 › 市場排行/);
  assert.ok(!/台股熱門.*美股熱門/.test(emptyText), `不應出現舊三頁名稱：${emptyText}`);
  await f.click('#wl .empty [data-iago="market/rank"][data-iaret="1"]');
  await p.waitForFunction(() => CUR_ZONE === "market" && CUR_SUB === "rank", null, { timeout: 10000 });
  await p.waitForFunction(() => !$("#navBackFab").hidden && /回自選/.test($("#navBackFab").textContent), null, { timeout: 5000 });
  await p.click("#navBackFab");
  await p.waitForFunction(() => CUR_ZONE === "watch" && CUR_SUB === "list", null, { timeout: 10000 });
  await f.waitForFunction(() => W.lt === "watch", null, { timeout: 10000 });

  // 切到盤中監控
  await p.click('#zoneNav [data-zsub="monitor"]');
  await f.waitForFunction(() => W.lt === "mon", null, { timeout: 10000 });
  assert.deepEqual(await p.evaluate(() => [CUR_ZONE, CUR_SUB]), ["watch", "monitor"]);

  // 舊 #monitor 與新 #watch/monitor 相容
  await p.evaluate(() => goTab("watch/list"));
  await f.waitForFunction(() => W.lt === "watch", null, { timeout: 10000 });
  await p.evaluate(() => goTab("monitor"));
  await f.waitForFunction(() => W.lt === "mon", null, { timeout: 10000 });
  assert.deepEqual(await p.evaluate(() => [CUR_ZONE, CUR_SUB]), ["watch", "monitor"]);

  await ctx.close(); assert.deepEqual(errs, []);
});

test("市場排行（原 watch/rank 轉接）：台股排行／美股熱門 2 鈕、跨頁捷徑、舊路由轉址與獨立記憶（不動舊鍵）", async () => {
  const { ctx, p, errs } = await openWatchIa("index.html#watch/rank", {
    width: 1280,
    seed: { "watch:af": "inst", "nav:v1:watchRank": "after" },
  });
  const f = await watchFrame(p);
  await p.waitForFunction(() => CUR_ZONE === "market" && CUR_SUB === "rank" && location.hash === "#market/rank", null, { timeout: 10000 });
  await f.waitForFunction(() => W.lt === "rank" && document.querySelectorAll("#rkHub button").length === 2, null, { timeout: 10000 });

  assert.deepEqual(await f.$$eval("#rkHub button", L => L.map(b => b.textContent.trim())), ["台股排行", "美股熱門"]);

  // 台股排行內建跨頁捷徑：盤後籌碼榜（資金籌碼）與業績與股利榜（財報，帶回市場）
  await f.click('#lTools [data-goflow="afchips"]');
  await f.waitForFunction(() => W.lt === "money" && W.mf.view === "afchips", null, { timeout: 10000 });
  await p.waitForFunction(() => CUR_ZONE === "market" && CUR_SUB === "flow", null, { timeout: 10000 });

  await p.evaluate(() => goTab("market/rank"));
  await f.waitForFunction(() => W.lt === "rank", null, { timeout: 10000 });
  await f.click('#lTools [data-iago="research/earnings/mcap"]');
  await p.waitForFunction(() => CUR_ZONE === "research" && CUR_SUB === "earnings", null, { timeout: 10000 });
  await p.waitForFunction(() => !$("#navBackFab").hidden && /回市場/.test($("#navBackFab").textContent), null, { timeout: 5000 });
  await p.click("#navBackFab");
  await p.waitForFunction(() => CUR_ZONE === "market" && CUR_SUB === "rank", null, { timeout: 10000 });
  await f.waitForFunction(() => W.lt === "rank", null, { timeout: 10000 });

  // 切換至美股熱門：寫入獨立新鍵 nav:v2:mktRank，且絕不覆寫舊鍵 watch:af 與 nav:v1:watchRank
  await f.click('#rkHub [data-l="us"]');
  await f.waitForFunction(() => W.lt === "us", null, { timeout: 10000 });
  assert.equal(await f.evaluate(() => JSON.parse(localStorage.getItem("kline:nav:v2:mktRank"))), "us");
  assert.equal(await f.evaluate(() => JSON.parse(localStorage.getItem("kline:watch:af"))), "inst", "絕不可覆寫既有 kline:watch:af");
  assert.equal(await f.evaluate(() => JSON.parse(localStorage.getItem("kline:nav:v1:watchRank"))), "after", "絕不可覆寫既有 kline:nav:v1:watchRank");

  // 離開再回 market/rank 自動還原到 us
  await p.click('#zoneNav [data-zsub="tw"]');
  await f.waitForFunction(() => W.lt === "mkt", null, { timeout: 10000 });
  await p.click('#zoneNav [data-zsub="rank"]');
  await f.waitForFunction(() => W.lt === "us", null, { timeout: 10000 });

  // 舊深連結轉接：#watch/rank/tw → #market/rank/value、#watch/rank/foreign、#watch/rank/after/r:mcap → #research/earnings/mcap
  await p.evaluate(() => goTab("watch/rank/tw"));
  await f.waitForFunction(() => W.lt === "rank" && W.rankType === "value", null, { timeout: 10000 });
  assert.equal(await p.evaluate(() => location.hash), "#market/rank/value");
  await p.evaluate(() => goTab("watch/rank/foreign"));
  await f.waitForFunction(() => W.lt === "rank" && W.rankType === "foreign", null, { timeout: 10000 });
  assert.equal(await p.evaluate(() => location.hash), "#market/rank/foreign");
  await p.evaluate(() => goTab("watch/rank/after/r:mcap"));
  await p.waitForFunction(() => CUR_ZONE === "research" && CUR_SUB === "earnings" && location.hash === "#research/earnings/mcap", null, { timeout: 10000 });
  await f.waitForSelector("#lx .afrank tbody tr", { timeout: 10000 });

  await ctx.close(); assert.deepEqual(errs, []);
});

test("ETF：10 分類與深連結，年化排行「存股試算 ›」跨區直達「資產 → 存股規劃」", async () => {
  const { ctx, p, errs } = await openWatchIa("index.html#watch/etf", { width: 1280 });
  const f = await watchFrame(p);
  await f.waitForFunction(() => W.lt === "etf" && document.querySelectorAll("#etfSeg button").length === 10, null, { timeout: 10000 });

  // 深連結直達高股息與年化排行
  await p.evaluate(() => goTab("watch/etf/div"));
  await f.waitForFunction(() => W.lt === "etf" && W.etfCat === "div", null, { timeout: 10000 });
  await p.evaluate(() => goTab("watch/etf/ann"));
  await f.waitForSelector('#wl [data-sav="0050"]', { timeout: 10000 });
  assert.match(await f.textContent("#wlNote"), /資產 → 存股規劃/);

  // 按「存股試算 ›」跨區開啟「資產 → 存股規劃」並帶入 0050 參數
  await f.click('#wl [data-sav="0050"]');
  await p.waitForFunction(() => CUR_ZONE === "asset" && CUR_SUB === "savings" && !$("#view-savings").hidden, null, { timeout: 10000 });
  assert.match(await p.getAttribute("#savingsFrame", "src"), /add=0050/);

  await ctx.close(); assert.deepEqual(errs, []);
});

test("盯盤工具：精簡 2 頁籤（提醒移到監控與提醒、備份同步移到設定頁）、提醒一鍵直達推播設定、過渡連結與 #watch/tools/oapi 導流", async () => {
  const { ctx, p, errs } = await openWatchIa("index.html#watch/tools", { width: 1280 });
  const f = await watchFrame(p);
  await f.waitForFunction(() => W.lt === "tools" && document.querySelectorAll("#toolsSeg button").length === 2, null, { timeout: 10000 });

  assert.deepEqual(await f.$$eval("#toolsSeg button", L => L.map(b => b.textContent.trim())), ["多圖並排", "筆記追蹤"]);
  assert.equal(await f.evaluate(() => W.tv), "multi", "盯盤工具預設開多圖並排");

  // 盯盤工具留捷徑到「監控與提醒 → 我的提醒」（#457 B-07）
  await f.click('#lx .watch-xref [data-tv="alert"]');
  await f.waitForFunction(() => W.lt === "mon" && W.monPane === "alert", null, { timeout: 10000 });
  await p.waitForFunction(() => CUR_ZONE === "watch" && CUR_SUB === "monitor", null, { timeout: 10000 });

  // 我的提醒一鍵直達推播與同步設定：到設定頁 #settings/sync（#471 E3），不寫進 nav:v1:watchTool，左上可回我的提醒
  await f.click('#lx [data-tv="sync"]');
  await f.waitForFunction(() => W.lt === "tools" && W.tv === "sync" && !document.querySelector("#toolsSeg"), null, { timeout: 10000 });
  await p.waitForFunction(() => location.hash === "#settings/sync" && !$("#setNav").hidden && $("#zoneNav").hidden && !$("#navBackFab").hidden, null, { timeout: 10000 });
  assert.notEqual(await f.evaluate(() => JSON.parse(localStorage.getItem("kline:nav:v1:watchTool"))), "sync");
  await p.click("#navBackFab");
  await f.waitForFunction(() => W.lt === "mon" && W.monPane === "alert", null, { timeout: 10000 });
  await p.waitForFunction(() => location.hash === "#watch/monitor/alert" && $("#setNav").hidden && !$("#zoneNav").hidden, null, { timeout: 10000 });

  // 盯盤工具不會停在備份同步：回 watch/tools 開多圖並排
  await p.click('#zoneNav [data-zsub="tools"]');
  await f.waitForFunction(() => W.lt === "tools" && W.tv === "multi", null, { timeout: 10000 });

  // 深連結直達 multi / notes
  await p.evaluate(() => goTab("watch/tools/multi"));
  await f.waitForFunction(() => W.lt === "tools" && W.tv === "multi", null, { timeout: 10000 });
  await p.evaluate(() => goTab("watch/tools/notes"));
  await f.waitForFunction(() => W.lt === "tools" && W.tv === "notes", null, { timeout: 10000 });

  // 底部跨區連結直接導流至「資產 → 交易與論點（模擬交易／交易日記）」
  await f.click('#lx .watch-xref [data-tx="gopaper"]');
  await f.waitForFunction(() => W.lt === "hold" && W.holdView === "paper", null, { timeout: 10000 });
  await p.waitForFunction(() => CUR_ZONE === "asset" && CUR_SUB === "journal", null, { timeout: 10000 });

  await p.evaluate(() => goTab("watch/tools/alert")); // 舊連結：自動導到監控與提醒 → 我的提醒
  await f.waitForFunction(() => W.lt === "mon" && W.monPane === "alert", null, { timeout: 10000 });
  await p.waitForFunction(() => CUR_ZONE === "watch" && CUR_SUB === "monitor" && location.hash === "#watch/monitor/alert", null, { timeout: 10000 });
  await p.evaluate(() => goTab("watch/tools/notes"));
  await f.waitForFunction(() => W.lt === "tools" && W.tv === "notes", null, { timeout: 10000 });
  await f.click('#lx .watch-xref [data-tx="gojournal"]');
  await f.waitForFunction(() => W.lt === "hold" && W.holdView === "journal", null, { timeout: 10000 });
  await p.waitForFunction(() => CUR_ZONE === "asset" && CUR_SUB === "journal", null, { timeout: 10000 });
  await p.evaluate(() => goTab("watch/tools/multi"));
  await f.waitForFunction(() => W.lt === "tools" && W.tv === "multi", null, { timeout: 10000 });

  // 底部「官方 OpenAPI 原始表」導流到「市場 → 官方公告 → OpenAPI 原始表」
  await f.click('#lx .watch-xref [data-tx="gooapi"]');
  await f.waitForFunction(() => W.lt === "mkt" && W.mkReg === "off" && W.offMode === "oapi", null, { timeout: 10000 });
  await p.waitForFunction(() => CUR_ZONE === "market" && CUR_SUB === "official", null, { timeout: 10000 });

  // 深連結 #watch/tools/oapi 亦自動導流至「市場 → 官方公告 → OpenAPI 原始表」
  await p.evaluate(() => goTab("watch/tools/multi"));
  await f.waitForFunction(() => W.lt === "tools" && W.tv === "multi", null, { timeout: 10000 });
  await p.evaluate(() => goTab("watch/tools/oapi"));
  await f.waitForFunction(() => W.lt === "mkt" && W.mkReg === "off" && W.offMode === "oapi", null, { timeout: 10000 });
  await p.waitForFunction(() => CUR_ZONE === "market" && CUR_SUB === "official", null, { timeout: 10000 });

  await ctx.close(); assert.deepEqual(errs, []);
});

test("6 斷點（375/390/430/768/834/1280）無橫向溢位與 44px 觸控目標＋獨立 watch.html PWA 完整保護", async () => {
  for (const width of [375, 390, 430, 768, 834, 1280]) {
    const touch = width < 700;
    const { ctx, p, errs } = await openWatchIa("index.html#market/rank", { width, touch });
    const f = await watchFrame(p);
    await f.waitForFunction(() => W.lt === "rank" && document.querySelectorAll("#rkHub button").length === 2, null, { timeout: 10000 });
    assert.ok(await noHOverflow(p), `market/rank 外層 ${width}px 不可溢位`);
    if (touch) {
      const minH = await f.evaluate(() => Math.min(...[...document.querySelectorAll("#rkHub button")].map(b => Math.round(b.getBoundingClientRect().height))));
      assert.ok(minH >= 44, `market/rank 手機 ${width}px #rkHub 觸控高須 >=44px（目前 ${minH}px）`);
    }

    await p.click("#tab-btn-watch");
    await p.click('#zoneNav [data-zsub="etf"]');
    await f.waitForFunction(() => W.lt === "etf" && document.querySelectorAll("#etfSeg button").length === 10, null, { timeout: 10000 });
    assert.ok(await noHOverflow(p), `watch/etf 外層 ${width}px 不可溢位`);
    if (touch) {
      const minH = await f.evaluate(() => Math.min(...[...document.querySelectorAll("#etfSeg button")].map(b => Math.round(b.getBoundingClientRect().height))));
      assert.ok(minH >= 44, `watch/etf 手機 ${width}px #etfSeg 觸控高須 >=44px（目前 ${minH}px）`);
    }

    await p.click('#zoneNav [data-zsub="tools"]');
    await f.waitForFunction(() => W.lt === "tools" && document.querySelectorAll("#toolsSeg button").length === 2, null, { timeout: 10000 });
    assert.ok(await noHOverflow(p), `watch/tools 外層 ${width}px 不可溢位`);
    if (touch) {
      const minH = await f.evaluate(() => Math.min(...[...document.querySelectorAll("#toolsSeg button")].map(b => Math.round(b.getBoundingClientRect().height))));
      assert.ok(minH >= 44, `watch/tools 手機 ${width}px #toolsSeg 觸控高須 >=44px（目前 ${minH}px）`);
    }
    await ctx.close(); assert.deepEqual(errs, []);
  }

  // 獨立 watch.html PWA：完整保留 7 項工具列、4 鈕 #rkHub 與 4 組盤後選單（大盤／排行／ETF／籌碼），不受 IA-B 嵌入影響
  {
    const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 390, touch: true });
    await p.evaluate(() => setLt("tools"));
    await p.waitForSelector("#toolsSeg button");
    assert.deepEqual(await p.$$eval("#toolsSeg button:not(.segall)", L => L.map(b => b.textContent.trim())), ["提醒", "筆記追蹤", "模擬交易", "交易日記", "多圖並排", "官方資料", "備份同步"]);
    await p.evaluate(() => setLt("after"));
    await p.waitForSelector("#lx .afgrp");
    assert.deepEqual(await p.$$eval("#lx .afgrp", L => L.map(h => h.textContent.trim())), ["大盤", "排行", "ETF", "籌碼"]);
    await p.evaluate(() => setLt("rank"));
    await p.waitForSelector("#rankSeg button");
    assert.deepEqual(await p.$$eval("#rkHub button", L => L.map(b => b.textContent.trim())), ["台股排行", "台股熱門", "美股熱門", "盤後資料"]);
    assert.equal(await p.locator("#lTools .rk-flow-link").count(), 0, "獨立 watch.html 不顯示 IA-B 跨區連結");
    await ctx.close(); assert.deepEqual(errs, []);
  }
});
