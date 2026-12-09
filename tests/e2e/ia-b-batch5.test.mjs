// IA-B 1.1 第 5 批（#457）：B-22 個股記一筆交易、B-23 個股通往研究區、B-24 IA-B 隱藏 #dJump、
// B-25 三大法人 goInst 統一導向 market/flow/inst、B-26 官方公告分類／興櫃合併／刪上市轉址籌碼頁與舊路由轉址、
// B-27 定期定額與集保大戶主入口＋捷徑、B-28 learner/README.md 手機版改為五區說明
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium, serve, open, mock, watchFrame, noHOverflow } from "./_harness.mjs";
import { officialPack } from "../../api/_lib/official.js";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const roc = d => `${+d.slice(0, 4) - 1911}${d.slice(5, 7)}${d.slice(8, 10)}`;

const OFF_PACK = {
  ok: true, at: new Date().toISOString(), source: "測試", miss: [],
  ...officialPack({
    newsL: [{ "發言日期": roc(today), "發言時間": "143000", "公司代號": "2330", "公司名稱": "台積電", "主旨 ": "公告董事會決議股利", "符合條款": "第14款", "說明": "說明" }],
    abn: [{ Number: "1", Code: "2603", Name: "長榮", Date: roc(today) }],
    first5L: [{ SecurCode: "7689", SecurName: "大鵬科", "1stTradingDate": roc(today), "5thTradingDate": roc(today), PriceUnderwritten: "180.5" }],
    esbQ: [{ Date: roc(today), SecuritiesCompanyCode: "1260", CompanyName: "富味鄉", PreviousAveragePrice: "30", Average: "31.5", TransactionVolume: "10996" }],
    esbRev: [{ "資料年月": "11509", "公司代號": "1260", "公司名稱": "富味鄉", "產業別": "食品工業", "營業收入-當月營收": "467614", "營業收入-去年同月增減(%)": "7", "營業收入-上月比較增減(%)": "3.8" }],
    dca: [{ No: "1", STOCKsSecurityCode: "2330", STOCKsName: "台積電", STOCKsNumberofTradingAccounts: "232850", ETFsSecurityCode: "0050", ETFsName: "元大台灣50", ETFsNumberofTradingAccounts: "1275993" }],
    broker: [{ StockRanking: "1", SecuritiesCompanyCodeAndCompanyName: "富喬(1815)", SecuritiesFirmsCode: "元大", TotalPurchaseShares: "34117", TotalSellShares: "29079" }],
    blockO: [{ Date: roc(today), TransactionType: "配對交易-單一型", Code: "8069", Name: "元太", TradePrice: "155.87", NumberOfSharesTraded: "736000", TradeValue: "114720320" }],
    marginL: [{ "股票代號": "2330", "股票名稱": "台積電", "融資今日餘額": "1200", "融資前日餘額": "1000", "融券今日餘額": "10", "融券前日餘額": "12" }],
    marginO: [{ Date: roc(today), SecuritiesCompanyCode: "8069", CompanyName: "元太", MarginPurchaseBalance: "500", MarginPurchaseBalancePreviousDay: "800", ShortSaleBalance: "50", ShortSaleBalancePreviousDay: "20" }],
    holiday: [{ Name: "國慶日", Date: roc(today), Description: "依規定放假1日。" }],
  }),
};

const AFTER_FIX = {
  date: "2026-11-24",
  updated: "2026-11-24T09:45:00Z",
  hist: [
    { d: "2026-11-23", inst: { foreign: 50.2, trust: 12.1, dealer: -5.3, total: 57.0 }, margin: { finBal: 3120, finChg: 15.2, shortBal: 280000, shortChg: 1200 } },
    { d: "2026-11-24", inst: { foreign: -25.4, trust: 18.6, dealer: 3.1, total: -3.7 }, margin: { finBal: 3132, finChg: 12.0, shortBal: 278500, shortChg: -1500 } },
  ],
  frDate: "2026-11-24", fr: {}, frPrev: {}, ranks: [],
};

const TPEX_FIX = {
  updated: "2026-10-21T09:40:00Z",
  ix: { cols: ["d", "otc", "otcR"], rows: [["2026-10-20", 260, 400], ["2026-10-21", 262, 403]] },
  vol: [["2026-10-20", 10, 900, 100, 260], ["2026-10-21", 11, 950, 110, 262]],
  revm: [],
  snap: { esb: { date: "2026-10-21", rows: [[1, "1260", "富味鄉", 6.2], [2, "7777", "測試興櫃", 2.1]] } },
};

const TWSE_FIX = {
  updated: "2026-10-21T09:40:00Z",
  ix: { cols: ["d", "tx", "txR"], rows: [["2026-10-20", 23000, 45000], ["2026-10-21", 23450, 45900]] },
  sec: { cols: ["半導體類指數"], rows: [["2026-10-20", 1000], ["2026-10-21", 1020]] },
  vol: [["2026-10-20", 90, 4000, 300, 23000], ["2026-10-21", 95, 4200, 320, 23450]],
  revm: [],
  snap: {},
};

const EARN_FIX = {
  ok: true, ym: "11509", yq: "115Q2",
  rows: [
    ["2330", "台積電", "半導體業", "上市", 2500, 5.2, 32.1, 28.4, 12.5, 7000, 3000, 55.2, 44.1, 42.8],
    ["2303", "聯電", "半導體業", "上市", 210, 1.1, 8.4, 5.2, 1.2, 600, 150, 34.0, 22.0, 20.5],
    ["2317", "鴻海", "其他電子業", "上市", 6500, 2.0, 15.0, 12.0, 3.1, 18000, 400, 6.2, 2.8, 2.2],
  ],
};

async function openB5(path, { width = 1280, touch = false, seed = null } = {}) {
  const ctx = await B.newContext({ viewport: { width, height: 900 }, hasTouch: touch, isMobile: touch, serviceWorkers: "block" });
  await ctx.addInitScript(() => { try { localStorage.setItem("kline:watch:onbOff", "true"); } catch {} });
  if (seed) await ctx.addInitScript(s => { for (const [k, v] of Object.entries(s)) localStorage.setItem("kline:" + k, JSON.stringify(v)); }, seed);
  await mock(ctx);
  await ctx.route("**/data/market/after.json**", r => r.fulfill({ contentType: "application/json", body: JSON.stringify(AFTER_FIX) }));
  await ctx.route("**/data/tpex.json**", r => r.fulfill({ contentType: "application/json", body: JSON.stringify(TPEX_FIX) }));
  await ctx.route("**/data/twse.json**", r => r.fulfill({ contentType: "application/json", body: JSON.stringify(TWSE_FIX) }));
  await ctx.route("**/data/tdcc/rank.json**", r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ date: "2026-10-16", dates: ["2026-10-16", "2026-10-09"], n: 1800, up: [["2330", 1.5, 86.2, -0.8, -500]], down: [["2317", -1.2, 62.1, 0.9, 800]] }) }));
  await ctx.route("**/api/market**", r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, source: "測試", date: today, indices: [], inst: { date: today, foreign: 120.5, trust: 18.2, dealer: -5.4, total: 133.3 } }) }));
  await ctx.route("**/api/oapi**", r => {
    const u = new URL(r.request().url());
    if (u.searchParams.get("official") === "1") return r.fulfill({ contentType: "application/json", body: JSON.stringify(OFF_PACK) });
    if (u.searchParams.get("earn") === "1") return r.fulfill({ contentType: "application/json", body: JSON.stringify(EARN_FIX) });
    if ((u.searchParams.get("p") || "").includes("ETFRank")) return r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, rows: [{ No: "1", STOCKsSecurityCode: "2330", STOCKsName: "台積電", STOCKsNumberofTradingAccounts: "232850", ETFsSecurityCode: "0050", ETFsName: "元大台灣50", ETFsNumberofTradingAccounts: "1275993" }] }) });
    return r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, rows: [] }) });
  });
  const p = await ctx.newPage(); const errs = [];
  p.on("pageerror", e => errs.push(`${width} ${e.message}`));
  p.on("dialog", d => d.accept());
  await p.goto(`${S.url}/learner/${path}`, { waitUntil: "domcontentloaded" });
  return { ctx, p, errs };
}

test("B-22：個股明細「記一筆交易」直達 asset/journal/tx 預填代號、取消不產生交易、不動舊 watch:hold", async () => {
  const legacyHold = { "2330": { sh: 1000, cost: 800, d: "2025-01-02" } };
  for (const width of [1280, 390]) {
    const { ctx, p, errs } = await openB5("index.html#watch/list", { width, touch: width < 500, seed: { "watch:hold": legacyHold } });
    const f = await watchFrame(p);
    await f.evaluate(() => select("2330"));
    await f.waitForSelector("#holdBtn:not([hidden])", { timeout: 10000 });
    assert.match(await f.textContent("#holdBtn"), /記一筆交易/);
    await f.click("#holdBtn");
    await p.waitForFunction(() => CUR_ZONE === "asset" && CUR_SUB === "journal", null, { timeout: 10000 });
    await f.waitForSelector('#lgForm input[name="symbol"]', { timeout: 10000 });
    assert.equal(await f.inputValue('#lgForm input[name="symbol"]'), "2330");
    assert.equal(await f.evaluate(() => localStorage.getItem("kline:pf:v1")), null, "打開表單不可寫入 kline:pf:v1");
    assert.deepEqual(await f.evaluate(() => JSON.parse(localStorage.getItem("kline:watch:hold"))), legacyHold, "舊庫存只讀不動");
    // 按取消：不產生交易
    await f.click('#lgForm [data-lg="close"]');
    await f.waitForFunction(() => !document.getElementById("lgForm"), null, { timeout: 5000 });
    assert.equal(await f.evaluate(() => localStorage.getItem("kline:pf:v1")), null, "取消後不可產生交易");
    assert.deepEqual(await f.evaluate(() => JSON.parse(localStorage.getItem("kline:watch:hold"))), legacyHold);
    assert.ok(await noHOverflow(p), `${width}px 不可橫向溢位`);
    await ctx.close(); assert.deepEqual(errs, []);
  }
  // 已有交易紀錄時，點擊記一筆交易一樣預填代號且可新增，舊庫存不動
  {
    const existingPf = { v: 1, method: "avg", transactions: [{ id: "t1", type: "buy", date: "2026-01-05", symbol: "0050", market: "tw", currency: "TWD", shares: 1000, price: 150, fee: 214, tax: 0 }] };
    const { ctx, p, errs } = await openB5("index.html#watch/list", { width: 1280, seed: { "watch:hold": legacyHold, "pf:v1": existingPf } });
    const f = await watchFrame(p);
    await f.evaluate(() => select("2330"));
    await f.click("#holdBtn");
    await f.waitForSelector('#lgForm input[name="symbol"]', { timeout: 10000 });
    assert.equal(await f.inputValue('#lgForm input[name="symbol"]'), "2330");
    assert.deepEqual(await f.evaluate(() => JSON.parse(localStorage.getItem("kline:watch:hold"))), legacyHold);
    await ctx.close(); assert.deepEqual(errs, []);
  }
});

test("B-23：個股明細財務分頁「同業比較 ›」與總覽屬性「題材 ›」正確導向研究區並帶入參數", async () => {
  const { ctx, p, errs } = await openB5("index.html#watch/list", { width: 1280, seed: { "watch:erx": { cmp: ["2317"] } } });
  const f = await watchFrame(p);
  await f.evaluate(() => { select("2330"); setDtab("fin"); });
  await f.waitForSelector("#finCmpBtn:not([hidden])", { timeout: 10000 });
  assert.match(await f.textContent("#finCmpBtn"), /同業比較/);
  await f.click("#finCmpBtn");
  await p.waitForFunction(() => CUR_ZONE === "research" && CUR_SUB === "earnings", null, { timeout: 10000 });
  await f.waitForSelector('[data-excmp] input[name="c"]', { timeout: 10000 });
  const cmpVal = await f.inputValue('[data-excmp] input[name="c"]');
  assert.match(cmpVal, /\b2330\b/, `同業比較應帶入 2330（目前：${cmpVal}）`);
  assert.match(cmpVal, /\b2303\b/, `應自動帶入同產業同業 2303（目前：${cmpVal}）`);
  assert.deepEqual(await f.evaluate(() => JSON.parse(localStorage.getItem("kline:watch:erx"))), { cmp: ["2317"] }, "不覆寫舊 watch:erx");

  // 回到 2330 → 總覽 → 屬性與產業鏈 → 點「題材 ›」直達研究區供應鏈對應題材
  await f.evaluate(() => { select("2330"); setDtab("ovw"); setDsub("attr"); });
  await f.waitForSelector("#sxBox [data-sxind]", { timeout: 10000 });
  const themeId = await f.getAttribute("#sxBox .sxh [data-sxind]", "data-sxind");
  assert.ok(themeId, "2330 應有對應的供應鏈題材 ID");
  await f.click("#sxBox .sxh [data-sxind]");
  await p.waitForFunction(() => CUR_ZONE === "research" && CUR_SUB === "supply", null, { timeout: 10000 });
  await f.waitForFunction(id => W.lt === "ind" && W.indS.open === id, themeId, { timeout: 10000 });

  // ETF 不顯示台股同業比較按鈕
  await f.evaluate(() => select("0050"));
  assert.equal(await f.evaluate(() => document.getElementById("finCmpBtn").hidden), true);

  await ctx.close(); assert.deepEqual(errs, []);
});

test("B-24：390px IA-B 內嵌隱藏重複的 #dJump，主要導覽仍可達；獨立 watch.html PWA 不受影響", async () => {
  // IA-B 內嵌 390px
  {
    const { ctx, p, errs } = await openB5("index.html#watch/list", { width: 390, touch: true });
    const f = await watchFrame(p);
    await f.evaluate(() => select("2330"));
    await f.waitForSelector("#detail #dName", { timeout: 10000 });
    assert.equal(await f.evaluate(() => getComputedStyle(document.getElementById("dJump")).display), "none");
    assert.ok(await p.isVisible("#zoneNav"), "外層二級導覽列應仍可見");
    assert.ok(await p.isVisible("#gsTop"), "頂部搜尋入口應仍可見");
    assert.ok(await noHOverflow(p), "390px 不可橫向溢位");
    await ctx.close(); assert.deepEqual(errs, []);
  }
  // 獨立 watch.html 390px PWA 保留 #dJump
  {
    const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 390, touch: true });
    await p.evaluate(() => select("2330"));
    await p.waitForSelector("#dJump button", { timeout: 10000 });
    assert.notEqual(await p.evaluate(() => getComputedStyle(document.getElementById("dJump")).display), "none", "獨立 PWA 保留 #dJump");
    await ctx.close(); assert.deepEqual(errs, []);
  }
});

test("B-25：台股大盤三大法人表（外資／投信／自營商／合計）統一導向 market/flow/inst", async () => {
  const { ctx, p, errs } = await openB5("index.html#market/tw", { width: 1280 });
  const f = await watchFrame(p);
  for (const who of ["foreign", "trust", "dealer", "total"]) {
    await p.evaluate(() => goTab("market/tw"));
    await f.waitForSelector(`#lx [data-mk="goInst"][data-v="${who}"]`, { timeout: 10000 });
    await f.click(`#lx [data-mk="goInst"][data-v="${who}"]`);
    await p.waitForFunction(() => CUR_ZONE === "market" && CUR_SUB === "flow", null, { timeout: 10000 });
    await f.waitForFunction(k => W.lt === "money" && W.mf.view === "inst" && W.mf.instSub === "sum" && !!document.querySelector(`tr[data-inst-focus="${k}"]`), who, { timeout: 10000 });
  }
  // 從其他入口再進法人總表時，前一次的焦點列標記應清除（#464 Claude Code 審查 P3-3）
  await p.evaluate(() => goTab("market/tw"));
  await f.waitForFunction(() => W.lt === "mkt", null, { timeout: 10000 });
  await p.evaluate(() => goTab("market/flow/inst"));
  await f.waitForFunction(() => W.lt === "money" && W.mf.view === "inst" && W.mf.instSub === "sum", null, { timeout: 10000 });
  assert.equal(await f.locator("tr[data-inst-focus]").count(), 0, "非 goInst 進入法人總表不可殘留焦點標記");
  await ctx.close(); assert.deepEqual(errs, []);
});

test("B-26：官方公告只留公告類、興櫃合併、上市刪轉址籌碼頁，且舊路由一律轉址", async () => {
  for (const width of [1280, 390]) {
    const { ctx, p, errs } = await openB5("index.html#market/official", { width, touch: width < 500, seed: { "watch:off": { view: "esb", scope: "all", esb: "up", mg: "up" }, "watch:lst": { view: "chip" } } });
    const f = await watchFrame(p);
    await f.waitForSelector("#lx .offbox", { timeout: 10000 });
    // 官方公告只留 4 個公告類頁籤；舊無效偏好 esb 在 IA-B 初始化即正規化為 news，操作篩選不會把 esb 寫入 nav:v1:off（#464 ChatGPT／Claude Code 審查 P3）
    assert.deepEqual(await f.$$eval('#lx [data-mk="offV"]', L => L.map(b => b.dataset.v)), ["news", "risk", "ipo", "holiday"]);
    assert.equal(await f.evaluate(() => OFFS().view), "news", "舊無效偏好應正規化為 news");
    await f.click('#lx [data-mk="offScope"][data-v="mine"]');
    await f.waitForFunction(() => OFFS().scope === "mine");
    assert.equal(await f.evaluate(() => JSON.parse(localStorage.getItem("kline:nav:v1:off")).view), "news", "寫入 nav:v1:off 必須為正規化後的合法 view");
    assert.equal(await f.evaluate(() => JSON.parse(localStorage.getItem("kline:watch:off")).view), "esb", "不覆寫舊 kline:watch:off");
    await f.click('#lx [data-mk="offScope"][data-v="all"]');
    await f.click('#lx [data-mk="offV"][data-v="risk"]');
    await f.waitForFunction(() => OFFS().view === "risk");
    assert.equal(await f.evaluate(() => JSON.parse(localStorage.getItem("kline:nav:v1:off")).view), "risk");

    // 上市無純轉址「籌碼」頁；舊無效偏好 chip 初始化正規化為 ix，操作區間不寫入 chip
    await p.evaluate(() => goTab("market/tw/lst"));
    await f.waitForSelector("#lx .otcbox", { timeout: 10000 });
    assert.equal(await f.locator('#lx [data-mk="otcV"][data-v="chip"]').count(), 0, "IA-B 上市移除純轉址籌碼頁");
    assert.equal(await f.evaluate(() => OTC("lst").view), "ix", "舊無效偏好 chip 應正規化為 ix");
    await f.click('#lx [data-mk="otcRng"][data-v="20"]');
    await f.waitForFunction(() => OTC("lst").rng === "20");
    assert.equal(await f.evaluate(() => JSON.parse(localStorage.getItem("kline:nav:v1:mkx:lst")).view), "ix");
    assert.equal(await f.evaluate(() => JSON.parse(localStorage.getItem("kline:watch:lst")).view), "chip", "不覆寫舊 kline:watch:lst");

    // IA-B 2.0：興櫃升至台股大盤平級（同時有興櫃行情＋興櫃 EPS），並自 IA 櫃買內頁移除；舊路由 market/tw/otc/esb 與 market/official/esb 轉址至 market/tw/esb
    await p.evaluate(() => goTab("market/tw/otc"));
    await f.waitForSelector("#lx .otcbox", { timeout: 10000 });
    assert.equal(await f.locator('#lx [data-mk="otcV"][data-v="esb"]').count(), 0, "IA-B 2.0 櫃買子列不重複顯示興櫃");
    await p.evaluate(() => goTab("market/tw/otc/esb"));
    await f.waitForFunction(() => W.mkReg === "esb", null, { timeout: 10000 });
    assert.equal(await p.evaluate(() => location.hash), "#market/tw/esb");
    assert.equal(await f.textContent('#lx [data-mk="mkReg"][data-v="esb"]'), "興櫃");
    await f.waitForFunction(() => /興櫃行情[\s\S]*富味鄉[\s\S]*興櫃公司 EPS 分布/.test(document.getElementById("lx")?.innerText || ""), null, { timeout: 10000 });
    await f.click('#lx [data-mk="offEsb"][data-v="rev"]');
    await f.waitForFunction(() => /4\.68 億/.test(document.getElementById("lx")?.innerText || ""), null, { timeout: 10000 });
    assert.ok(await noHOverflow(p), `興櫃 ${width}px 不可溢位`);

    // 舊路由轉址：esb / margin / broker / block / lst/chip / dca
    await p.evaluate(() => goTab("market/official/esb"));
    await f.waitForFunction(() => W.lt === "mkt" && W.mkReg === "esb", null, { timeout: 10000 });
    assert.equal(await p.evaluate(() => location.hash), "#market/tw/esb");

    await p.evaluate(() => goTab("market/official/margin"));
    await p.waitForFunction(() => CUR_ZONE === "market" && CUR_SUB === "flow", null, { timeout: 10000 });
    await f.waitForFunction(() => W.lt === "money" && W.mf.view === "inst" && W.mf.instSub === "margin" && /融資融券[\s\S]*台積電/.test(document.getElementById("lx")?.innerText || ""), null, { timeout: 10000 });
    await f.click('#lx [data-mk="offMg"][data-v="dn"]');
    await f.waitForFunction(() => /元太/.test(document.getElementById("lx")?.innerText || ""), null, { timeout: 10000 });

    await p.evaluate(() => goTab("market/official/broker"));
    await f.waitForFunction(() => W.lt === "money" && W.mf.view === "chips" && W.mf.chipsSub === "broker" && /上櫃熱門股券商進出[\s\S]*富喬/.test(document.getElementById("lx")?.innerText || ""), null, { timeout: 10000 });

    await p.evaluate(() => goTab("market/official/block"));
    await f.waitForFunction(() => W.lt === "money" && W.mf.view === "chips" && W.mf.chipsSub === "block" && /上櫃鉅額交易[\s\S]*元太/.test(document.getElementById("lx")?.innerText || ""), null, { timeout: 10000 });

    await p.evaluate(() => goTab("market/tw/lst/chip"));
    await f.waitForFunction(() => W.lt === "money" && W.mf.view === "inst", null, { timeout: 10000 });

    await p.evaluate(() => goTab("market/official/dca"));
    await p.waitForFunction(() => CUR_ZONE === "asset" && CUR_SUB === "savings", null, { timeout: 10000 });
    await p.waitForFunction(() => {
      const f2 = document.getElementById("savingsFrame")?.contentDocument;
      return f2 && f2.getElementById("sec-dca") && !f2.getElementById("sec-dca").hidden;
    }, null, { timeout: 10000 });
    assert.ok(await noHOverflow(p), `存股 dca ${width}px 不可溢位`);

    await ctx.close(); assert.deepEqual(errs, []);
  }
  // 直接以舊 hash 開頁也能正確轉址
  {
    const { ctx, p, errs } = await openB5("index.html#market/official/broker", { width: 1280 });
    const f = await watchFrame(p);
    await p.waitForFunction(() => CUR_ZONE === "market" && CUR_SUB === "flow", null, { timeout: 10000 });
    await f.waitForFunction(() => W.lt === "money" && W.mf.view === "chips" && W.mf.chipsSub === "broker" && /上櫃熱門股券商進出/.test(document.getElementById("lx")?.innerText || ""), null, { timeout: 10000 });
    await ctx.close(); assert.deepEqual(errs, []);
  }
});

test("B-27：定期定額排行主入口在存股規劃、集保千張大戶主入口在大戶國會，另一處改捷徑", async () => {
  const { ctx, p, errs } = await openB5("index.html#market/flow/chips", { width: 1280 });
  const f = await watchFrame(p);
  await f.waitForSelector('#lx [data-iago="research/congress/tdcc"]', { timeout: 10000 });
  assert.doesNotMatch(await f.textContent("#lx"), /增加最多[\s\S]*減少最多/, "IA-B 籌碼動向不再重複渲染千張大戶表格");
  // 點捷徑直達大戶國會 → 千張大戶主入口
  await f.click('#lx [data-iago="research/congress/tdcc"]');
  await p.waitForFunction(() => CUR_ZONE === "research" && CUR_SUB === "congress", null, { timeout: 10000 });
  await f.waitForFunction(() => W.lt === "cong" && W.cv === "tdcc" && /集保千張大戶每週動向/.test(document.getElementById("lx")?.innerText || ""), null, { timeout: 10000 });
  assert.ok(await f.locator('#lx [data-iago="market/flow/chips"]').count() > 0, "千張大戶主頁保留連回資金籌碼的捷徑");

  // 官方公告的定期定額改為前往存股規劃的捷徑
  await p.evaluate(() => goTab("market/official"));
  await f.waitForSelector('#lx [data-iago="asset/savings/dca"]', { timeout: 10000 });
  await f.click('#lx [data-iago="asset/savings/dca"]');
  await p.waitForFunction(() => CUR_ZONE === "asset" && CUR_SUB === "savings", null, { timeout: 10000 });
  await p.waitForFunction(() => {
    const d = document.getElementById("savingsFrame")?.contentDocument;
    return d && d.getElementById("sec-dca") && !d.getElementById("sec-dca").hidden && /元大台灣50/.test(d.getElementById("dca-out")?.innerText || "");
  }, null, { timeout: 10000 });

  await ctx.close(); assert.deepEqual(errs, []);
});

test("B-28：learner/README.md 的「手機版」段落已更新為 IA-B 五區說明", async () => {
  const readme = await readFile(fileURLToPath(new URL("../../learner/README.md", import.meta.url)), "utf8");
  const m = readme.match(/## 手機版\s+([\s\S]*?)(?:\n## |$)/);
  assert.ok(m, "應包含「## 手機版」段落");
  for (const z of ["市場", "看盤", "研究", "資產", "學堂"]) {
    assert.match(m[1], new RegExp(z), `手機版段落應說明五區中的「${z}」`);
  }
  assert.doesNotMatch(m[1], /個股判讀、課程、練習/, "不可殘留舊版手機選單文字");
});
