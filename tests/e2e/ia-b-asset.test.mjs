// IA-B Phase 3.4：資產區 5 個二級入口整理（總覽與持股／績效與風控／股利與稅務／交易與論點／存股規劃）、
// 模擬交易與交易日記遷入交易與論點、年度報稅彙整獨立子分頁與存股試算跨區連動、獨立偏好記憶、6 斷點與獨立 watch.html／savings.html 保護
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, mock, watchFrame, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

const OLD_HOLD = { 2330: { sh: 1000, cost: 500, d: "2025-01-02" }, "0056": { sh: 5000, cost: 30, d: "2025-02-01" } };
const TX = [
  { id: "d1", v: 1, date: "2025-01-02", type: "deposit", market: "tw", currency: "TWD", amount: 500000 },
  { id: "b1", v: 1, date: "2025-01-05", type: "buy", symbol: "2330", market: "tw", currency: "TWD", shares: 1000, price: 90, fee: 0, tax: 0 },
  { id: "b2", v: 1, date: "2025-02-10", type: "buy", symbol: "0056", market: "tw", currency: "TWD", shares: 10000, price: 30, fee: 0, tax: 0 },
  { id: "dv1", v: 1, date: "2025-07-10", type: "dividend", symbol: "0056", market: "tw", currency: "TWD", amount: 25000, fee: 0, tax: 0 },
  { id: "s1", v: 1, date: "2025-09-01", type: "sell", symbol: "0056", market: "tw", currency: "TWD", shares: 5000, price: 36, fee: 100, tax: 180 },
  { id: "b3", v: 1, date: "2026-01-06", type: "buy", symbol: "NVDA", market: "us", currency: "USD", shares: 10, price: 100, fee: 0, tax: 0 },
  { id: "dv2", v: 1, date: "2026-03-01", type: "dividend", symbol: "NVDA", market: "us", currency: "USD", amount: 10, fee: 0, tax: 3 },
];
const TH = { v: 1, items: { 2330: { reason: "先進製程護城河", status: "ok", review: "2026-12-31", watch: ["毛利率"] } } };
const MG = { v: 1, accounts: [{ id: "m1", name: "融資帳戶", type: "margin", source: "user", loan: 10000, collateral: [{ symbol: "2330", shares: 100 }] }] };

async function mockAssetApis(ctx) {
  await ctx.route("**/api/kline?code=TWD%3DX**", r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, data: [{ d: "2026-10-05", o: 32, h: 32, l: 32, c: 32, v: 0 }] }) }));
  await ctx.route("**/api/yield**", r => {
    const cs = (new URL(r.request().url()).searchParams.get("codes") || "").split(",").filter(Boolean);
    const d1 = "2026-04-15", d2 = "2026-07-15";
    const rows = cs.map(c => c === "0056"
      ? { code: "0056", cash12: 4, n: 2, price: 36, yield: 11.1, divs: [[d1, 2], [d2, 2]] }
      : { code: c, cash12: 12, n: 2, price: 1000, yield: 1.2, divs: [[d1, 6], [d2, 6]] });
    return r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, rows }) });
  });
}

async function openAssetIa(path, { width = 1280, touch = false, seed = null } = {}) {
  const ctx = await B.newContext({ viewport: { width, height: 860 }, hasTouch: touch, isMobile: touch, serviceWorkers: "block" });
  await ctx.addInitScript(() => { try { localStorage.setItem("kline:watch:onbOff", "true"); } catch {} });
  if (seed) await ctx.addInitScript(s => { for (const [k, v] of Object.entries(s)) localStorage.setItem("kline:" + k, JSON.stringify(v)); }, seed);
  await mock(ctx);
  await mockAssetApis(ctx);
  const p = await ctx.newPage(); const errs = [];
  p.on("pageerror", e => errs.push(e.message));
  p.on("dialog", d => d.accept());
  await p.goto(`${S.url}/learner/${path}`, { waitUntil: "domcontentloaded" });
  return { ctx, p, errs };
}

async function savFrame(p) {
  await p.waitForSelector('#savingsFrame[src*="savings.html"]', { timeout: 10000 });
  const f = await (await p.$("#savingsFrame")).contentFrame();
  await f.waitForSelector(".sx-menu [data-sxg]", { timeout: 10000 });
  return f;
}

test("總覽與持股／績效與風控：範圍化子分頁無雙層重複導覽、獨立記憶且絕不改動 watch:hv 與 pf:v1", async () => {
  const pfSeed = { v: 1, method: "avg", transactions: TX, at: "2026-11-01T00:00:00Z" };
  const { ctx, p, errs } = await openAssetIa("index.html#asset/overview", {
    width: 1280,
    seed: { "watch:hold": OLD_HOLD, "pf:v1": pfSeed, "pf:thesis:v1": TH, "pf:margin:v1": MG, "watch:hv": "pnl" },
  });
  const f = await watchFrame(p);
  const beforePf = await f.evaluate(() => localStorage.getItem("kline:pf:v1"));

  // 首次進入且有舊鍵 watch:hv="pnl"：無損沿用，不改動舊鍵，#hvSeg 僅有本區 4 個子分頁且無 #hsubSeg
  await f.waitForFunction(() => W.lt === "hold" && document.querySelectorAll("#hvSeg button[data-nav]").length === 4, null, { timeout: 10000 });
  assert.deepEqual(await f.$$eval("#hvSeg button[data-nav]", L => L.map(b => b.textContent.trim())), ["總覽", "持股損益", "屬性分析", "組合報告"]);
  assert.equal(await f.locator("#hsubSeg").count(), 0, "IA-B 不應出現舊第二排 #hsubSeg");
  assert.equal(await f.getAttribute('#hvSeg [data-nav="pnl"]', "aria-pressed"), "true", "既有使用者 watch:hv=pnl 首次進入無損還原");

  // 依序切 總覽 → 屬性分析 → 組合報告
  await f.click('#hvSeg [data-nav="home"]');
  await f.waitForSelector("#lx .hmcard", { timeout: 20000 });
  assert.equal(await f.locator("#holdSeg").count(), 0, "總覽頁不顯示舊庫存台／美股切換");
  assert.equal(await f.evaluate(() => JSON.parse(localStorage.getItem("kline:nav:v1:assetOvw"))), "home");

  await f.click('#hvSeg [data-nav="ana"]');
  await f.waitForSelector("#wl .hhead.ana", { timeout: 10000 });
  assert.equal(await f.locator("#holdSeg").count(), 1, "屬性分析保留台／美股切換");
  assert.equal(await f.locator("#lTools .imp-btns").count(), 1, "屬性分析保留匯入匯出列");

  await f.click('#hvSeg [data-nav="report"]');
  await f.waitForSelector("#lx .rpt .rpttbl", { timeout: 20000 });
  assert.equal(await f.getAttribute('#hvSeg [data-nav="report"]', "aria-pressed"), "true", "組合報告分頁高亮");
  assert.equal(await f.evaluate(() => JSON.parse(localStorage.getItem("kline:nav:v1:assetOvw"))), "report");

  // 切到「績效與風控」：僅顯示 5 個本區子分頁
  await p.click('#zoneNav [data-zsub="risk"]');
  await f.waitForFunction(() => document.querySelectorAll("#hvSeg button[data-nav]").length === 5, null, { timeout: 10000 });
  assert.deepEqual(await f.$$eval("#hvSeg button[data-nav]", L => L.map(b => b.textContent.trim())), ["績效", "配置", "風險", "總經敏感度", "融資"]);
  await f.waitForSelector("#lx .pfcard", { timeout: 20000 });

  for (const [nav, sel] of [["alloc", "#lx .alcard"], ["risk", "#lx .hrisk:not(.msens)"], ["macro", "#lx .hrisk.msens"], ["margin", "#lx [data-lg=mgadd]"]]) {
    await f.click(`#hvSeg [data-nav="${nav}"]`);
    await f.waitForSelector(sel, { timeout: 20000 });
    assert.equal(await f.getAttribute(`#hvSeg [data-nav="${nav}"]`, "aria-pressed"), "true");
  }
  assert.equal(await f.evaluate(() => JSON.parse(localStorage.getItem("kline:nav:v1:assetRisk"))), "margin");

  // 切回總覽與持股再切回績效與風控，應自動還原各自的 nav:v1:asset*
  await p.click('#zoneNav [data-zsub="overview"]');
  await f.waitForSelector("#lx .rpt .rpttbl", { timeout: 20000 });
  await p.click('#zoneNav [data-zsub="risk"]');
  await f.waitForSelector("#lx [data-lg=mgadd]", { timeout: 20000 });

  // 深連結直達子分頁
  await p.evaluate(() => goTab("asset/risk/macro"));
  await f.waitForSelector("#lx .hrisk.msens", { timeout: 20000 });

  // 嚴格驗證：舊鍵 kline:watch:hv 與 kline:pf:v1 均完全不被覆寫
  assert.equal(await f.evaluate(() => JSON.parse(localStorage.getItem("kline:watch:hv"))), "pnl", "絕不可覆寫既有 kline:watch:hv");
  assert.equal(await f.evaluate(() => localStorage.getItem("kline:pf:v1")), beforePf, "絕不可改動 kline:pf:v1");
  await ctx.close(); assert.deepEqual(errs, []);
});

test("股利與稅務：獨立年度報稅彙整分頁＋一鍵帶入存股規劃實拿股息試算（首載與已載入皆有效）", async () => {
  const pfSeed = { v: 1, method: "avg", transactions: TX, at: "2026-11-01T00:00:00Z" };
  const { ctx, p, errs } = await openAssetIa("index.html#asset/dividend", {
    width: 1280,
    seed: { "watch:hold": OLD_HOLD, "pf:v1": pfSeed, "watch:hv": "pnl" },
  });
  await p.clock.setFixedTime(new Date("2026-11-25T10:00:00+08:00"));
  const f = await watchFrame(p);
  await f.waitForFunction(() => W.lt === "hold" && document.querySelectorAll("#hvSeg button[data-nav]").length === 2, null, { timeout: 10000 });
  assert.deepEqual(await f.$$eval("#hvSeg button[data-nav]", L => L.map(b => b.textContent.trim())), ["股利現金流", "年度報稅彙整"]);
  await f.waitForSelector("#lx .dvbars", { timeout: 20000 });

  // 股利現金流點「年度報稅彙整 ›」切至獨立報稅分頁
  await f.click('#lx .dvact [data-lg="view"][data-v="tax"]');
  await f.waitForSelector("#lx .rpttax .rpttx-tbl", { timeout: 20000 });
  assert.equal(await f.getAttribute('#hvSeg [data-nav="tax"]', "aria-pressed"), "true");
  assert.match(await f.textContent("#lx .rpttax"), /現金股利（總額）\s*25,000/);

  // 第一次按「試算實拿股息與稅負（存股規劃）›」：首次載入 savingsFrame，直達 #sec-tax 並帶入 25000
  await f.click('#lx .rptbar [data-gosav="tax"]');
  await p.waitForFunction(() => CUR_ZONE === "asset" && CUR_SUB === "savings" && !$("#view-savings").hidden, null, { timeout: 10000 });
  const sf = await savFrame(p);
  assert.equal(await sf.isVisible("#sec-tax"), true, "應直接顯示實拿股息試算");
  assert.equal(await sf.inputValue("#tx-div"), "25000", "應帶入 2025 年台股現金股利總額 25000");

  // 在存股規劃先切回「總覽與走勢」，再回股利現金流按第二次（savingsFrame 已載入，改走 savings-go 即時切換並帶入未來 12 個月估計股息）
  await sf.click('[data-sxg="sim"]');
  assert.equal(await sf.isVisible("#sec-sum"), true);
  await p.click('#zoneNav [data-zsub="dividend"]');
  await f.waitForSelector('#hvSeg [data-nav="div"]', { timeout: 10000 });
  await f.click('#hvSeg [data-nav="div"]');
  await f.waitForSelector('#lx .dvact [data-gosav="tax"]', { timeout: 20000 });
  const expectedDiv = await f.getAttribute('#lx .dvact [data-gosav="tax"]', "data-div");
  assert.ok(Number(expectedDiv) > 0, `應帶入未來 12 個月預估股利：${expectedDiv}`);
  await f.click('#lx .dvact [data-gosav="tax"]');
  await p.waitForFunction(() => CUR_ZONE === "asset" && CUR_SUB === "savings" && !$("#view-savings").hidden, null, { timeout: 10000 });
  await sf.waitForFunction(v => document.getElementById("sec-tax") && !document.getElementById("sec-tax").hidden && document.getElementById("tx-div")?.value === v, expectedDiv, { timeout: 10000 });

  // 空帳本直接進 #asset/dividend/tax 也應顯示清楚導引與實拿試算入口
  const empty = await openAssetIa("index.html#asset/dividend/tax", { width: 1280 });
  const ef = await watchFrame(empty.p);
  await ef.waitForSelector('#lx [data-gosav="tax"]', { timeout: 10000 });
  assert.match(await ef.textContent("#lx"), /年度報稅彙整[\s\S]*目前還沒有交易紀錄/);
  await empty.ctx.close(); assert.deepEqual(empty.errs, []);

  await ctx.close(); assert.deepEqual(errs, []);
});

test("交易與論點：整合交易紀錄／持股論點／交易日記／模擬交易、下單與記日記有效、#watch/tools/paper|journal 自動導流", async () => {
  const pfSeed = { v: 1, method: "avg", transactions: TX, at: "2026-11-01T00:00:00Z" };
  const { ctx, p, errs } = await openAssetIa("index.html#asset/journal", {
    width: 1280,
    seed: { "pf:v1": pfSeed, "pf:thesis:v1": TH, "watch:hv": "pnl" },
  });
  const f = await watchFrame(p);
  await f.waitForFunction(() => W.lt === "hold" && document.querySelectorAll("#hvSeg button[data-nav]").length === 4, null, { timeout: 10000 });
  assert.deepEqual(await f.$$eval("#hvSeg button[data-nav]", L => L.map(b => b.textContent.trim())), ["交易紀錄", "持股論點", "交易日記", "模擬交易"]);
  await f.waitForSelector("#lx [data-lg=add]", { timeout: 20000 });

  // IA-B 同步說明對齊新路徑
  assert.match(await f.textContent("#wlNote"), /看盤 → 盯盤工具 → 備份與推播/);

  // 切到持股論點
  await f.click('#hvSeg [data-nav="thesis"]');
  await f.waitForSelector("#lx .thsum", { timeout: 20000 });

  // 切到模擬交易並實際下買單
  await f.click('#hvSeg [data-nav="paper"]');
  await f.waitForSelector("#paForm", { timeout: 10000 });
  assert.deepEqual(await f.evaluate(() => [$("#main").classList.contains("wide"), $("#wl").hidden]), [true, true], "模擬交易在桌面使用全寬、清單隱藏");

  // 盤中每秒更新不該重畫並清空正在填寫的模擬下單表單
  await f.evaluate(() => { W.quotes.set("2330", { code: "2330", name: "台積電", price: 500, chg: 5, chgPct: 1 }); });
  await f.fill("#paCode", "2330");
  await f.fill("#paSh", "100");
  const sameEl = await f.evaluate(() => { const el = $("#paForm"); W.lastPtr = 0; W.ticking = true; try { renderList(); } finally { W.ticking = false; } return $("#paForm") === el; });
  assert.equal(sameEl, true, "自動更新不重畫模擬交易表單");

  await f.click('#paForm [data-paside="buy"]');
  await f.waitForFunction(() => /台積電|2330/.test(document.querySelector("#lx").innerText) && /1 檔/.test(document.querySelector("#lx").innerText), null, { timeout: 10000 });

  // 切到交易日記：應看得到剛剛模擬交易自動記入的紀錄，且可以再手動記一筆
  await f.click('#hvSeg [data-nav="journal"]');
  await f.waitForSelector("#jForm", { timeout: 10000 });
  assert.match(await f.textContent("#lx"), /模擬/, "模擬交易應自動記到交易日記");
  await f.fill("#jCode", "2317");
  await f.fill("#jPx", "200");
  await f.fill("#jSh", "500");
  await f.fill("#jWhy", "突破月線測試");
  await f.click('#jForm button[type="submit"]');
  await f.waitForFunction(() => /突破月線測試/.test(document.querySelector("#lx").innerText), null, { timeout: 10000 });

  // 深連結 #watch/tools/paper 與 #watch/tools/journal 在 IA-B 自動導流至資產 → 交易與論點
  await p.evaluate(() => goTab("watch/tools/paper"));
  await f.waitForFunction(() => W.lt === "hold" && W.holdView === "paper", null, { timeout: 10000 });
  await p.waitForFunction(() => CUR_ZONE === "asset" && CUR_SUB === "journal", null, { timeout: 10000 });

  await p.evaluate(() => goTab("watch/tools/journal"));
  await f.waitForFunction(() => W.lt === "hold" && W.holdView === "journal", null, { timeout: 10000 });
  await p.waitForFunction(() => CUR_ZONE === "asset" && CUR_SUB === "journal", null, { timeout: 10000 });

  assert.equal(await f.evaluate(() => JSON.parse(localStorage.getItem("kline:watch:hv"))), "pnl", "切換 paper/journal 絕不可覆寫舊鍵 watch:hv");
  await ctx.close(); assert.deepEqual(errs, []);
});

test("存股規劃：移除死碼 nav.jump、手機版精簡橫向選單（<200px 且按鈕>=44px）與獨立 savings.html 完整保留", async () => {
  // 嵌入模式 390px 手機
  const { ctx, p, errs } = await openAssetIa("index.html#asset/savings", { width: 390, touch: true });
  const sf = await savFrame(p);
  assert.equal(await sf.locator("nav.jump").count(), 0, "已移除死碼 nav.jump");
  const menuStats = await sf.evaluate(() => {
    const m = document.querySelector(".sx-menu"), btns = [...document.querySelectorAll(".sx-menu [data-sxg]")];
    return {
      h: Math.round(m.getBoundingClientRect().height),
      count: btns.length,
      minBtnH: Math.min(...btns.map(b => b.getBoundingClientRect().height)),
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    };
  });
  assert.equal(menuStats.count, 11, "保留全部 11 個存股功能入口");
  assert.ok(menuStats.h < 200, `手機版存股選單應精簡為兩列橫向滑動（實測 ${menuStats.h}px）`);
  assert.ok(menuStats.minBtnH >= 43.5, `手機版選單按鈕至少 44px 高（實測 ${menuStats.minBtnH}px）`);
  assert.equal(menuStats.overflow, false, "存股頁手機版無橫向溢出");
  await sf.click('[data-sxg="tax"]');
  assert.equal(await sf.isVisible("#sec-tax"), true);
  assert.ok(await noHOverflow(p), "外層 390px 無橫向溢出");
  await ctx.close(); assert.deepEqual(errs, []);

  // 獨立版 savings.html：?sec=tax&div=88000 與 ?add=0050 兩者皆維持正常
  const s1 = await open(B, S.url, "savings.html?sec=tax&div=88000", { width: 390, touch: true });
  await s1.p.waitForSelector("#sec-tax:not([hidden])", { timeout: 10000 });
  assert.equal(await s1.p.inputValue("#tx-div"), "88000");
  assert.equal(await s1.p.locator("nav.jump").count(), 0);
  assert.ok(await noHOverflow(s1.p));
  await s1.ctx.close(); assert.deepEqual(s1.errs, []);

  const s2 = await open(B, S.url, "savings.html?add=0050%20%E5%85%83%E5%A4%A7%E5%8F%B0%E7%81%A350&r=12.5&crash=30", { width: 1280 });
  await s2.p.waitForSelector(".addnote", { timeout: 10000 });
  assert.match(await s2.p.textContent(".addnote"), /0050/);
  await s2.ctx.close(); assert.deepEqual(s2.errs, []);
});

test("6 斷點（375/390/430/768/834/1280）資產區全子頁無橫向溢出、觸控按鈕 >= 44px；獨立 watch.html PWA 保持原貌", async () => {
  const pfSeed = { v: 1, method: "avg", transactions: TX, at: "2026-11-01T00:00:00Z" };
  for (const [width, touch] of [[375, true], [390, true], [430, true], [768, true], [834, true], [1280, false]]) {
    const { ctx, p, errs } = await openAssetIa("index.html#asset/overview", {
      width, touch,
      seed: { "watch:hold": OLD_HOLD, "pf:v1": pfSeed, "pf:thesis:v1": TH, "pf:margin:v1": MG },
    });
    const f = await watchFrame(p);
    for (const [route, sel] of [
      ["asset/overview", "#lx .hmcard"],
      ["asset/risk", "#lx .pfcard"],
      ["asset/dividend/tax", "#lx .rpttax"],
      ["asset/journal/paper", "#paForm"],
    ]) {
      await p.evaluate(r => goTab(r), route);
      await f.waitForSelector(sel, { timeout: 20000 });
      assert.ok(await noHOverflow(p), `${width}px ${route} 外層不溢出`);
      const frameOver = await f.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      assert.equal(frameOver, false, `${width}px ${route} iframe 不溢出`);
      if (touch) {
        const minH = await f.evaluate(() => Math.min(...[...document.querySelectorAll("#hvSeg button[data-nav]")].map(b => b.getBoundingClientRect().height)));
        assert.ok(minH >= 43.5, `${width}px ${route} #hvSeg 觸控高度應 >= 44px（實測 ${minH}）`);
      }
    }
    await p.evaluate(() => goTab("asset/savings"));
    await savFrame(p);
    assert.ok(await noHOverflow(p), `${width}px asset/savings 外層不溢出`);
    await ctx.close(); assert.deepEqual(errs, []);
  }

  // 獨立版 watch.html PWA：維持完整 7 主分頁 HOLD_NAV 與完整 7 頁籤 TOOLS_VIEWS
  const sa = await open(B, S.url, "watch.html", { width: 390, touch: true });
  await sa.p.evaluate(() => setLt("hold"));
  await sa.p.waitForSelector("#hvSeg button[data-nav]", { timeout: 10000 });
  assert.equal(await sa.p.locator("#hvSeg button[data-nav]").count(), 7, "獨立版庫存維持 7 主分頁");
  await sa.p.evaluate(() => setLt("tools"));
  await sa.p.waitForSelector("#toolsSeg button:not(.segall)", { timeout: 10000 });
  assert.equal(await sa.p.locator("#toolsSeg button:not(.segall)").count(), 7, "獨立版工具維持完整 7 頁籤");
  await sa.ctx.close(); assert.deepEqual(sa.errs, []);
});
