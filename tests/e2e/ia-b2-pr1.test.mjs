// IA-B 2.0 PR①（#471 入口歸位）完整專項驗收：
// 1. 全部舊 hash 轉接與上一頁無重導迴圈（#watch/rank/*、#watch/rank/after/*、#market/tw/otc/esb、#market/official/esb）
// 2. 預置舊 localStorage 零覆寫、安全降級、IA 永不渲染 after、舊釘選相容與不重複釘選
// 3. 獨立 watch.html PWA 完整保護與 P2-2 護欄（#market/tw/esb 不寫入 watch:mkReg="esb"）
// 4. P3-1 合併台股排行(成交值)與台股熱門之共用快取與去重、F5 重整還原 afchips（ChatGPT P3）
// 5. P2-1 跨區 watch-go (ret: true) 往返（回自選／回市場）、F5 與手動切分頁清除返回狀態、搜尋索引更新
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, mock, watchFrame, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

const AFTER_FIX = {
  date: "2026-11-24",
  updated: "2026-11-24T09:45:00Z",
  hist: [
    { d: "2026-11-24", inst: { foreign: -25.4, trust: 18.6, dealer: 3.1, total: -3.7 }, margin: { finBal: 3132, finChg: 12.0, shortBal: 278500, shortChg: -1500 } },
  ],
  frDate: "2026-11-24",
  fr: { 2330: 74.5 },
  frPrev: { 2330: 74.1 },
  ranks: [
    { id: "mcap", title: "市值排行", desc: "市值前段", tabs: [{ id: "cap", t: "市值", keys: ["cap", "v"], rows: [{ c: "2330", n: "台積電", p: 1050, pct: 1.45, cap: 272000, v: 28500 }] }] },
    { id: "rev", title: "營收總表排行", desc: "月營收排行", tabs: [{ id: "yoy", t: "年增率", keys: ["rev", "yoy"], rows: [{ c: "2330", n: "台積電", p: 1050, pct: 1.45, rev: 3300, yoy: 36.2 }] }] },
    { id: "div", title: "股利總表排行", desc: "股利估值", tabs: [{ id: "dy", t: "殖利率最高", keys: ["dy", "pe"], rows: [{ c: "2603", n: "長榮", p: 210, pct: 0.5, dy: 9.8, pe: 6.2 }] }] },
    { id: "chips", title: "籌碼總覽排行", desc: "籌碼總覽", tabs: [{ id: "ab", t: "法人買超", keys: ["f", "t", "a"], rows: [{ c: "2330", n: "台積電", p: 1050, pct: 1.45, f: 12000, t: 1500, a: 13500 }] }] },
    { id: "inst", title: "法人買賣超排行", desc: "法人買賣超", tabs: [{ id: "fb", t: "外資買超", keys: ["f"], rows: [{ c: "2330", n: "台積電", p: 1050, pct: 1.45, f: 12000 }] }, { id: "tb", t: "投信買超", keys: ["t"], rows: [{ c: "2454", n: "聯發科", p: 1320, pct: 2.1, t: 2200 }] }] },
    { id: "hold", title: "法人持股排行", desc: "外資持股", tabs: [{ id: "fr", t: "外資持股最高", keys: ["fr"], rows: [{ c: "2330", n: "台積電", p: 1050, pct: 1.45, fr: 74.5 }] }] },
    { id: "vs", title: "法人散戶對做", desc: "對做", tabs: [{ id: "ib", t: "法人買・散戶賣", keys: ["a", "mc"], rows: [{ c: "2330", n: "台積電", p: 1050, pct: 1.45, a: 13500, mc: -400 }] }] },
    { id: "ty", title: "土洋法人對做", desc: "土洋對做", tabs: [{ id: "fbt", t: "外資買・投信賣", keys: ["f", "t"], rows: [{ c: "2330", n: "台積電", p: 1050, pct: 1.45, f: 12000, t: -900 }] }] },
    { id: "mg", title: "資券增減排行", desc: "資券增減", tabs: [{ id: "mu", t: "融資增", keys: ["mc"], rows: [{ c: "2317", n: "鴻海", p: 210, pct: 1.9, mc: 2500 }] }] },
  ],
};

const HOT_VALUE = {
  ok: true, live: true, date: "2026-11-24", source: "測試成交值",
  rows: [
    { code: "2330", name: "台積電", price: 1050, chg: 15, chgPct: 1.45, vol: 28500, value: 299.2 },
    { code: "2454", name: "聯發科", price: 1320, chg: 25, chgPct: 1.93, vol: 9100, value: 120.1 },
    { code: "2308", name: "台達電", price: 410, chg: 8, chgPct: 1.99, vol: 12000, value: 49.2 },
  ],
};

const TPEX_FIX = {
  updated: "2026-11-24T09:40:00Z",
  ix: { cols: ["d", "otc", "otcR"], rows: [["2026-11-24", 262, 403]] },
  vol: [["2026-11-24", 11, 950, 110, 262]],
  revm: [],
  snap: { esb: { date: "2026-11-24", rows: [[1, "1260", "富味鄉", 6.2]] } },
};

async function openPr1(path, { width = 1280, touch = false, seed = null, onHot = null } = {}) {
  const ctx = await B.newContext({ viewport: { width, height: 860 }, hasTouch: touch, isMobile: touch, serviceWorkers: "block" });
  await ctx.addInitScript(() => { try { localStorage.setItem("kline:watch:onbOff", "true"); } catch {} });
  if (seed) await ctx.addInitScript(s => { for (const [k, v] of Object.entries(s)) localStorage.setItem("kline:" + k, JSON.stringify(v)); }, seed);
  await mock(ctx);
  await ctx.route("**/data/market/after.json**", r => r.fulfill({ contentType: "application/json", body: JSON.stringify(AFTER_FIX) }));
  await ctx.route("**/data/tpex.json**", r => r.fulfill({ contentType: "application/json", body: JSON.stringify(TPEX_FIX) }));
  await ctx.route("**/api/hot**", r => {
    const u = new URL(r.request().url());
    if (onHot) onHot(u.pathname + u.search);
    if (u.searchParams.get("type") === "rows") return r.fallback();
    return r.fulfill({ contentType: "application/json", body: JSON.stringify(HOT_VALUE) });
  });
  await ctx.route("**/api/oapi**", r => {
    const u = new URL(r.request().url());
    if (u.searchParams.get("earn") === "1") return r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, ym: "11509", yq: "115Q2", source: "測試", rows: [] }) });
    return r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, at: new Date().toISOString(), source: "測試", miss: [], news: [], abn: [], fines: [], ctrl: [], short3: [], alt: [], dca: [], broker: [], block: [], holiday: [], ipo: {}, esb: { date: "2026-11-24", up: [{ c: "1260", n: "富味鄉", p: 31.5, pct: 5.0, v: 10996 }], dn: [], vol: [], rev: [] }, margin: {} }) });
  });
  const p = await ctx.newPage(); const errs = [];
  p.on("pageerror", e => errs.push(e.message));
  await p.goto(`${S.url}/learner/${path}`, { waitUntil: "domcontentloaded" });
  return { ctx, p, errs };
}

test("PR①-1：全部舊 hash 轉接正規化（replaceState）且瀏覽器上一頁不陷入重導迴圈", async () => {
  const cases = [
    ["watch/rank", "#market/rank", "market", "rank", "rank"],
    ["watch/rank/tw", "#market/rank/value", "market", "rank", "rank"],
    ["watch/rank/us", "#market/rank/us", "market", "rank", "us"],
    ["watch/rank/foreign", "#market/rank/foreign", "market", "rank", "rank"],
    ["watch/rank/after", "#market/flow/afchips", "market", "flow", "money"],
    ["watch/rank/after/r:mcap", "#research/earnings/mcap", "research", "earnings", "earn"],
    ["watch/rank/after/r:rev", "#research/earnings/afrev", "research", "earnings", "earn"],
    ["watch/rank/after/r:div", "#research/earnings/div", "research", "earnings", "earn"],
    ["watch/rank/after/r:chips", "#market/flow/afchips/chips", "market", "flow", "money"],
    ["watch/rank/after/r:inst", "#market/flow/afchips/inst", "market", "flow", "money"],
    ["watch/rank/after/sum", "#market/flow/inst/sum", "market", "flow", "money"],
    ["watch/rank/after/chipx", "#market/flow/chips", "market", "flow", "money"],
    ["market/tw/otc/esb", "#market/tw/esb", "market", "tw", "mkt"],
    ["market/official/esb", "#market/tw/esb", "market", "tw", "mkt"],
  ];

  // 逐案以直接開啟舊書籤驗證初次載入即正規化，不殘留舊 hash
  for (const [oldHash, wantHash, wantZ, wantSub, wantLt] of cases) {
    const { ctx, p, errs } = await openPr1(`index.html#${oldHash}`, { width: 1280 });
    const f = await watchFrame(p);
    await p.waitForFunction(([h, z, s]) => location.hash === h && CUR_ZONE === z && CUR_SUB === s, [wantHash, wantZ, wantSub], { timeout: 10000 });
    await f.waitForFunction(lt => W.lt === lt, wantLt, { timeout: 10000 });
    assert.notEqual(await f.evaluate(() => W.lt), "after", `${oldHash} 在 IA 模式不可停留於 after`);
    await ctx.close(); assert.deepEqual(errs, []);
  }

  // 上一頁無重導迴圈：從 #market/today → 變更 hash 至 #watch/rank/after/r:mcap（replaceState 為 #research/earnings/mcap）→ goBack 一次就回到 #market/today
  {
    const { ctx, p, errs } = await openPr1("index.html#market/today", { width: 1280 });
    await watchFrame(p);
    await p.evaluate(() => { location.hash = "#watch/rank/after/r:mcap"; });
    await p.waitForFunction(() => location.hash === "#research/earnings/mcap" && CUR_ZONE === "research" && CUR_SUB === "earnings", null, { timeout: 10000 });
    await p.goBack();
    await p.waitForFunction(() => CUR_ZONE === "market" && CUR_SUB === "today", null, { timeout: 10000 });
    assert.equal(await p.evaluate(() => location.hash), "#market/today", "按一次上一頁即回到原頁，不得陷入重導迴圈");
    await ctx.close(); assert.deepEqual(errs, []);
  }
});

test("PR①-2：預置舊 localStorage 零覆寫、安全降級、IA 永不渲染 after、舊釘選相容與顯示正名去重", async () => {
  const SEED = {
    "nav:v1:zone": "watch",
    "nav:v1:subs": { watch: "rank" },
    "nav:v1:pins": [{ r: "watch/rank", t: "看盤 › 熱門排行" }, { r: "market/tw/otc/esb", t: "興櫃行情與 EPS" }, { r: "research/congress", t: "研究 › 大戶國會" }],
    "nav:v1:wlt:watch": "after",
    "nav:v1:wlt:market": "after",
    "nav:v1:watchRank": "tw",
    "nav:v1:afRank": "r:inst",
    "watch:tabcfg": { order: ["watch", "rank", "cong"], hide: ["pod"] },
    "watch:scrg": "score",
    "watch:scm": "factor",
  };
  const { ctx, p, errs } = await openPr1("index.html", { width: 1280, seed: SEED });
  const f = await watchFrame(p);
  // nav:v1:subs.watch="rank" 安全降級為 watch/list；nav:v1:wlt:watch="after" 絕不渲染 after
  await p.waitForFunction(() => CUR_ZONE === "watch" && CUR_SUB === "list", null, { timeout: 10000 });
  await f.waitForFunction(() => W.lt === "watch", null, { timeout: 10000 });

  // 舊釘選於畫面自動對應最新名稱（不回寫 nav:v1:pins），點擊舊 watch/rank 釘選進 market/rank 且亮 aria-current="page"
  assert.equal(await p.locator("#pinBar [data-pin]").count(), 3);
  assert.deepEqual(await p.$$eval("#pinBar [data-pin]", L => L.map(b => b.textContent.trim())), ["市場 › 排行", "興櫃行情與 EPS", "研究 › 大戶申報"]);
  await p.click('#pinBar [data-pin="watch/rank"]');
  await p.waitForFunction(() => CUR_ZONE === "market" && CUR_SUB === "rank", null, { timeout: 10000 });
  await f.waitForFunction(() => W.lt === "rank" && W.rankType === "value", null, { timeout: 10000 }); // 唯讀後備 nav:v1:watchRank="tw" → 成交值
  assert.equal(await p.getAttribute('#pinBar [data-pin="watch/rank"]', "aria-current"), "page");

  // 打開設定確認「目前這頁已釘選」被停用，且設定內釘選列表也顯示更新後名稱
  await p.click("#settingsBtn");
  assert.equal(await p.evaluate(() => $("#settingsDialog [data-pinadd]").disabled), true, "已有舊 watch/rank 釘選時不可重複釘選 market/rank");
  assert.deepEqual(await p.$$eval("#settingsDialog .pin-list li span", L => L.map(s => s.textContent.trim())), ["市場 › 排行", "興櫃行情與 EPS", "研究 › 大戶申報"]);
  await p.keyboard.press("Escape");

  // 點擊舊 market/tw/otc/esb 釘選正常到達 market/tw/esb 並亮起 aria-current="page"
  await p.click('#pinBar [data-pin="market/tw/otc/esb"]');
  await p.waitForFunction(() => CUR_ZONE === "market" && CUR_SUB === "tw", null, { timeout: 10000 });
  await f.waitForFunction(() => W.lt === "mkt" && W.mkReg === "esb", null, { timeout: 10000 });
  assert.equal(await p.getAttribute('#pinBar [data-pin="market/tw/otc/esb"]', "aria-current"), "page");

  // 進研究選股：沒有 nav:v1:scrG 且舊 watch:scrg="score" + watch:scm="factor" → 記憶體導向 mf（不覆寫 watch:scm）
  await p.click("#tab-btn-research");
  await f.waitForFunction(() => W.lt === "screen" && W.scrG === "mf", null, { timeout: 10000 });

  // 顯式點「評分」仍能看規則評分（不被 watch:scm="factor" 擋住）
  await f.click('#scrSubSeg [data-sg="score"]');
  await f.waitForFunction(() => W.scrG === "score", null, { timeout: 5000 });
  assert.equal(await f.locator("#lx [data-scm]").count(), 0);

  // 進市場資金籌碼 → 盤後籌碼榜：首次唯讀後備 nav:v1:afRank="r:inst" → inst
  await p.evaluate(() => goTab("market/flow/afchips"));
  await f.waitForFunction(() => W.lt === "money" && W.mf.view === "afchips" && W.mf.afChip === "inst", null, { timeout: 10000 });

  // 嚴格驗證所有舊鍵原封不動（含 nav:v1:pins 未回寫）
  const kept = await p.evaluate(() => ({
    pins: JSON.parse(localStorage.getItem("kline:nav:v1:pins")),
    watchRank: JSON.parse(localStorage.getItem("kline:nav:v1:watchRank")),
    afRank: JSON.parse(localStorage.getItem("kline:nav:v1:afRank")),
    tabcfg: JSON.parse(localStorage.getItem("kline:watch:tabcfg")),
    scrg: JSON.parse(localStorage.getItem("kline:watch:scrg")),
    scm: JSON.parse(localStorage.getItem("kline:watch:scm")),
    wltWatch: JSON.parse(localStorage.getItem("kline:nav:v1:wlt:watch")),
  }));
  assert.deepEqual(kept, {
    pins: [{ r: "watch/rank", t: "看盤 › 熱門排行" }, { r: "market/tw/otc/esb", t: "興櫃行情與 EPS" }, { r: "research/congress", t: "研究 › 大戶國會" }],
    watchRank: "tw",
    afRank: "r:inst",
    tabcfg: { order: ["watch", "rank", "cong"], hide: ["pod"] },
    scrg: "score",
    scm: "factor",
    wltWatch: "after",
  }, "既有舊鍵與 watch:tabcfg／watch:scm／nav:v1:pins／nav:v1:wlt:watch 不可被覆寫或清除");

  await ctx.close(); assert.deepEqual(errs, []);
});

test("PR①-3（P2-2 護欄）：獨立 watch.html 保留 14 顆 #lTabs 與 AF_MENU；收到 #market/tw/esb 不得寫入 watch:mkReg='esb'", async () => {
  for (const hash of ["market/tw/esb", "market/tw/otc/esb"]) {
    const { ctx, p, errs } = await openPr1(`watch.html#${hash}`, { width: 390, touch: true });
    await p.waitForFunction(() => W.lt === "mkt" && W.mkReg === "otc" && typeof OTC === "function" && OTC("otc").view === "esb", null, { timeout: 10000 });
    assert.equal(await p.evaluate(() => IA_B), false);
    assert.equal(await p.locator("#lTabs [data-l]").count(), 14, "獨立版維持 14 顆 #lTabs");
    assert.notEqual(await p.evaluate(() => JSON.parse(localStorage.getItem("kline:watch:mkReg"))), "esb", `${hash} 不可將 esb 寫入 kline:watch:mkReg`);
    assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem("kline:watch:mkReg"))), "otc");
    await ctx.close(); assert.deepEqual(errs, []);
  }

  // 獨立版收到 #market/flow/afchips/inst、#research/earnings/mcap、#research/screen/mf 均正確落地
  {
    const { ctx, p, errs } = await openPr1("watch.html#market/flow/afchips/inst", { width: 1280 });
    await p.waitForFunction(() => W.lt === "after" && W.afView === "r:inst", null, { timeout: 10000 });
    await p.evaluate(() => applyRoute("research/earnings/mcap"));
    await p.waitForFunction(() => W.lt === "after" && W.afView === "r:mcap", null, { timeout: 10000 });
    await p.evaluate(() => applyRoute("research/screen/mf"));
    await p.waitForFunction(() => W.lt === "screen" && W.scrG === "score" && W.scoreMode === "factor", null, { timeout: 10000 });
    assert.equal(await p.locator("#lx .scrseg [data-sg]").count(), 12, "獨立版選股維持 12 項");
    assert.equal(await p.locator("#lx [data-scm]").count(), 2, "獨立版選股保留 L5 評分方式切換");
    await ctx.close(); assert.deepEqual(errs, []);
  }
});

test("PR①-4（P3-1 ＋ ChatGPT P3）：rank(value) 與選股共用快取不重複抓取，且 F5 重整還原 afchips", async () => {
  const hotUrls = [];
  const { ctx, p, errs } = await openPr1("index.html#market/rank/value", {
    width: 1280,
    onHot: u => hotUrls.push(u),
  });
  const f = await watchFrame(p);
  await f.waitForFunction(() => W.lt === "rank" && W.rankType === "value" && document.querySelectorAll("#wl .row").length >= 2, null, { timeout: 10000 });
  const valReqs1 = hotUrls.filter(u => u === "/api/hot?market=tw&type=value").length;
  assert.equal(valReqs1, 1, "market/rank/value 應抓取一次 /api/hot?market=tw&type=value");
  assert.equal(await f.locator('#rkHub [data-l="tw"]').count(), 0, "IA 模式不重複出現台股熱門鈕");

  // 每列仍可用 ☆ 加入／移出自選（2308 不在預設自選中）
  assert.equal(await f.evaluate(() => W.groups.some(g => g.list.includes("2308"))), false);
  await f.click('#wl [data-star="2308"]');
  await f.waitForFunction(() => W.groups.some(g => g.list.includes("2308")), null, { timeout: 5000 });
  await f.click('#wl [data-star="2308"]');
  await f.waitForFunction(() => !W.groups.some(g => g.list.includes("2308")), null, { timeout: 5000 });

  // 切到「研究 › 選股」：應共用 W.hot.tw 快取，不重複抓取 /api/hot?market=tw&type=value
  await p.click("#tab-btn-research");
  await f.waitForFunction(() => W.lt === "screen", null, { timeout: 10000 });
  await p.waitForTimeout(300);
  const valReqs2 = hotUrls.filter(u => u === "/api/hot?market=tw&type=value").length;
  assert.equal(valReqs2, 1, `切到研究選股應共用快取不重抓（實測 ${valReqs2} 次）`);

  // 切到市場 › 資金籌碼 › 盤後籌碼榜 → 選法人買賣超 → F5 重整應留在 afchips / inst（ChatGPT PR① P3）
  await p.evaluate(() => goTab("market/flow"));
  await f.waitForFunction(() => W.lt === "money", null, { timeout: 10000 });
  await f.click('#lx [data-mv="afchips"]');
  await f.waitForSelector('#lx [data-afchip="inst"]', { timeout: 10000 });
  await f.click('#lx [data-afchip="inst"]');
  await f.waitForFunction(() => W.mf.view === "afchips" && W.mf.afChip === "inst", null, { timeout: 5000 });
  await p.reload({ waitUntil: "domcontentloaded" });
  const f2 = await watchFrame(p);
  await f2.waitForFunction(() => W.lt === "money" && W.mf.view === "afchips" && W.mf.afChip === "inst", null, { timeout: 10000 });
  await f2.waitForSelector("#lx .flow-afchips .afrank tbody tr", { timeout: 10000 });

  await ctx.close(); assert.deepEqual(errs, []);
});

test("PR①-5（P2-1）：跨區 watch-go (ret: true) 往返、F5 與手動切分頁清除返回狀態、搜尋索引與 390/1280 零溢位", async () => {
  for (const width of [390, 1280]) {
    const { ctx, p, errs } = await openPr1("index.html#watch/list", {
      width, touch: width < 500,
      seed: { "watch:groups": [{ name: "空自選", list: [] }], "watch:gi": 0 },
    });
    const f = await watchFrame(p);
    await f.waitForSelector('#wl .empty [data-iago="market/rank"][data-iaret="1"]', { timeout: 10000 });
    await f.click('#wl .empty [data-iago="market/rank"][data-iaret="1"]');
    await p.waitForFunction(() => CUR_ZONE === "market" && CUR_SUB === "rank", null, { timeout: 10000 });
    await p.waitForFunction(() => !$("#navBackFab").hidden && /回自選/.test($("#navBackFab").textContent), null, { timeout: 5000 });
    assert.ok(await noHOverflow(p), `market/rank ${width}px 不可溢位`);

    // 1. 點擊「‹ 回自選」精準返回看盤自選並隱藏返回鈕
    await p.click("#navBackFab");
    await p.waitForFunction(() => CUR_ZONE === "watch" && CUR_SUB === "list" && $("#navBackFab").hidden, null, { timeout: 10000 });

    // 2. 再次跳往 market/rank 後，手動切外層分頁 → 返回狀態自然清除
    await f.waitForSelector('#wl .empty [data-iago="market/rank"][data-iaret="1"]', { timeout: 10000 });
    await f.click('#wl .empty [data-iago="market/rank"][data-iaret="1"]');
    await p.waitForFunction(() => !$("#navBackFab").hidden && /回自選/.test($("#navBackFab").textContent), null, { timeout: 5000 });
    await p.click('#zoneNav [data-zsub="tw"]');
    await p.waitForFunction(() => CUR_SUB === "tw" && $("#navBackFab").hidden, null, { timeout: 5000 });

    // 3. 從 market/rank 跨區到 research/earnings/mcap 後按 F5 → 返回狀態清除、畫面留在 #research/earnings/mcap
    await p.evaluate(() => goTab("market/rank"));
    await f.waitForSelector('#lTools [data-iago="research/earnings/mcap"]', { timeout: 10000 });
    await f.click('#lTools [data-iago="research/earnings/mcap"]');
    await p.waitForFunction(() => CUR_ZONE === "research" && CUR_SUB === "earnings" && !$("#navBackFab").hidden, null, { timeout: 10000 });
    await p.reload({ waitUntil: "domcontentloaded" });
    const f2 = await watchFrame(p);
    await p.waitForFunction(() => CUR_ZONE === "research" && CUR_SUB === "earnings" && location.hash === "#research/earnings/mcap", null, { timeout: 10000 });
    assert.equal(await p.evaluate(() => !$("#navBackFab") || $("#navBackFab").hidden), true, "F5 重整後不應殘留返回鈕");
    await f2.waitForSelector("#lx .earn-af .afrank tbody tr", { timeout: 10000 });
    assert.ok(await noHOverflow(p), `research/earnings/mcap ${width}px 不可溢位`);
    // 財報承接的盤後榜不可被 .earn.tw 桌面雙欄格線拆成「左分頁列、右表格」：表格要和分頁列同一欄、佔滿寬度
    const lay = await f2.evaluate(() => { const box = document.querySelector("#lx .earn-af"), t = box.querySelector(".cotbl-wrap").getBoundingClientRect(), c = box.querySelector(".afchips").getBoundingClientRect(); return { disp: getComputedStyle(box).display, dx: Math.abs(t.left - c.left), ratio: t.width / box.getBoundingClientRect().width }; });
    assert.equal(lay.disp, "block", `research/earnings/mcap ${width}px 不應套雙欄格線`);
    assert.ok(lay.dx < 40 && lay.ratio > 0.9, `research/earnings/mcap ${width}px 表格應佔滿寬度：${JSON.stringify(lay)}`);

    // 4. 全站搜尋索引驗證：大戶國會別名與所有 PR① 新入口皆可搜到
    await f2.waitForFunction(() => Array.isArray(W.iaIdx) && W.iaIdx.length > 20, null, { timeout: 10000 });
    for (const [q, r] of [["大戶國會", "research/congress"], ["機構與大戶申報", "research/congress"], ["興櫃", "market/tw/esb"], ["多因子", "research/screen/mf"], ["盤後籌碼", "market/flow/afchips"], ["市值", "research/earnings/mcap"], ["熱門排行", "market/rank"]]) {
      assert.ok(await f2.evaluate(([q, r]) => gsNavHits(q).some(x => x.r === r), [q, r]), `搜尋「${q}」要命中 ${r}`);
    }

    await ctx.close(); assert.deepEqual(errs, []);
  }
});

test("PR①-6（ChatGPT P2-1）：IA 興櫃平級頁（market/tw/esb）支援 liveRefresh 自動重抓並重繪行情與 EPS，且不落入大盤輪詢", async () => {
  let offN = 0, tpexN = 0, mktLiveN = 0;
  const ctx = await B.newContext({ viewport: { width: 1280, height: 860 }, serviceWorkers: "block" });
  await ctx.addInitScript(() => { try { localStorage.setItem("kline:watch:onbOff", "true"); } catch {} });
  await mock(ctx);
  await ctx.route("**/api/market**", r => { mktLiveN++; return r.fallback(); });
  await ctx.route("**/data/tpex.json**", r => {
    tpexN++;
    const row = tpexN === 1 ? [1, "1260", "富味鄉", 6.2] : [1, "6999", "興櫃新星", 9.5];
    return r.fulfill({ contentType: "application/json", body: JSON.stringify({ ...TPEX_FIX, snap: { esb: { date: "2026-11-24", rows: [row] } } }) });
  });
  await ctx.route("**/api/oapi**", r => {
    const u = new URL(r.request().url());
    if (u.searchParams.get("official") !== "1") return r.fallback();
    offN++;
    const quotes = offN === 1 ? [["1260", "富味鄉", 31.5, 30.0, 5.0, 10996000]] : [["6999", "興櫃新星", 88.0, 81.3, 8.2, 5400000]];
    return r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, at: new Date().toISOString(), source: "測試", miss: [], news: [], abn: [], fines: [], ctrl: [], short3: [], alt: [], dca: [], broker: [], block: [], holiday: [], ipo: {}, esb: { date: "2026-11-24", quotes, rev: [] }, margin: {} }) });
  });
  const p = await ctx.newPage(); const errs = [];
  p.on("pageerror", e => errs.push(e.message));
  await p.goto(`${S.url}/learner/index.html#market/tw/esb`, { waitUntil: "domcontentloaded" });
  const f = await watchFrame(p);
  await f.waitForFunction(() => W.lt === "mkt" && W.mkReg === "esb" && /富味鄉/.test($("#lx .offbox")?.innerText || "") && /6\.2 元/.test($("#lx")?.innerText || "") && !!W.offc?.got && !!OTC("otc").data?.got, null, { timeout: 10000 });
  const mktBefore = mktLiveN;

  // 模擬快取逾時（>30 分鐘）後觸發 liveRefresh()：應同時刷新興櫃即時行情（offLoad）與興櫃 EPS（otcLoad）並重繪，不誤觸一般大盤（/api/market）
  await f.evaluate(async () => {
    W.session = "open";
    W.mkt = { ...(W.mkt || {}), at: 0, tryAt: 0 };
    W.offc.got = Date.now() - 31 * 60e3;
    OTC("otc").data.got = Date.now() - 31 * 60e3;
    API_MEM.clear();
    if (typeof caches !== "undefined") await caches.delete(API_CACHE).catch(() => {});
    liveRefresh();
  });
  await f.waitForFunction(() => /興櫃新星/.test($("#lx .offbox")?.innerText || "") && /9\.5 元/.test($("#lx")?.innerText || ""), null, { timeout: 10000 });
  assert.ok(offN >= 2, `liveRefresh 應重抓興櫃即時行情（實測 ${offN} 次）`);
  assert.ok(tpexN >= 2, `liveRefresh 應重抓興櫃 EPS（實測 ${tpexN} 次）`);
  assert.equal(mktLiveN, mktBefore, "興櫃頁面 liveRefresh 不可落入一般台股大盤輪詢分支");

  await ctx.close(); assert.deepEqual(errs, []);
});

test("PR①-7（Claude Code P2-1／P3-2）：舊台股熱門入口不覆寫 watch:rank，且 IA setLt('after') 與外層落點一致", async () => {
  // 1. 直接開 #watch/rank/tw：畫面顯示成交值，但原本的 kline:watch:rank="gain" 絕不被覆寫
  {
    const { ctx, p, errs } = await openPr1("index.html#watch/rank/tw", { width: 1280, seed: { "watch:rank": "gain" } });
    const f = await watchFrame(p);
    await p.waitForFunction(() => location.hash === "#market/rank/value" && CUR_ZONE === "market" && CUR_SUB === "rank", null, { timeout: 10000 });
    await f.waitForFunction(() => W.lt === "rank" && W.rankType === "value", null, { timeout: 10000 });
    assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem("kline:watch:rank"))), "gain", "#watch/rank/tw 不可覆寫 kline:watch:rank");
    await ctx.close(); assert.deepEqual(errs, []);
  }

  // 2. 不帶 hash、僅有舊鍵 tab="watch" ＋ watch:lt="tw" ＋ watch:rank="gain"：開首頁進市場排行（成交值）且 kline:watch:rank 仍為 "gain"
  {
    const { ctx, p, errs } = await openPr1("index.html", { width: 1280, seed: { tab: "watch", "watch:lt": "tw", "watch:rank": "gain" } });
    const f = await watchFrame(p);
    await p.waitForFunction(() => CUR_ZONE === "market" && CUR_SUB === "rank", null, { timeout: 10000 });
    await f.waitForFunction(() => W.lt === "rank" && W.rankType === "value", null, { timeout: 10000 });
    assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem("kline:watch:rank"))), "gain", "舊 watch:lt='tw' 映射不可覆寫 kline:watch:rank");

    // 3. P3-2：IA 內 setLt("after") 對 sum／chipx 與外層 resolveAfterRoute 一致
    await f.evaluate(() => { W.afView = "sum"; setLt("after"); });
    await f.waitForFunction(() => W.lt === "money" && W.mf.view === "inst" && W.mf.instSub === "sum", null, { timeout: 5000 });
    await f.evaluate(() => { W.afView = "chipx"; setLt("after"); });
    await f.waitForFunction(() => W.lt === "money" && W.mf.view === "chips", null, { timeout: 5000 });
    await ctx.close(); assert.deepEqual(errs, []);
  }
});
