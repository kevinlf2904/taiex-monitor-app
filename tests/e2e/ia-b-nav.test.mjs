// IA-B Phase 2：五區頂層導覽、一致二級導覽、新訪客預設「市場→今日市場」、既有 localStorage 偏好無損保留、舊路由相容、6 斷點與獨立 PWA 保護
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, watchFrame, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

test("新訪客預設進入「市場 → 今日市場」且五區與二級導覽一致（390 / 1280）", async () => {
  for (const width of [390, 1280]) {
    const { ctx, p, errs } = await open(B, S.url, "index.html", { width, touch: width < 500 });
    assert.equal((await p.evaluate(() => $(".tabs").innerText)).replace(/\s+/g, " ").trim(), "市場 自選 研究 資產 學堂");
    assert.deepEqual(await p.evaluate(() => [CUR_ZONE, CUR_SUB, $("#tab-btn-market").getAttribute("aria-selected"), $("#hero").hidden, $("#progChip").hidden]), ["market", "today", "true", false, true]);
    assert.equal(await p.evaluate(() => localStorage.getItem("kline:tab")), null, "新訪客未主動切換前不可寫入舊鍵 kline:tab");
    const f = await watchFrame(p);
    await f.waitForFunction(() => W.lt === "today", null, { timeout: 10000 });
    assert.equal(await f.evaluate(() => getComputedStyle($("#lTabs")).display), "none", "嵌入 IA-B 時隱藏內層重複分頁列");
    assert.equal((await p.evaluate(() => $("#zoneNav").innerText)).replace(/\s+/g, " ").trim(), "今日市場 台股大盤 市場排行 國際總經 資金籌碼 官方公告");

    // 切換看盤／研究／資產（含存股規劃同列無縫切換）／學堂
    await p.click("#tab-btn-watch");
    assert.equal((await p.evaluate(() => $("#zoneNav").innerText)).replace(/\s+/g, " ").trim(), "自選清單 監控與提醒 ETF 盯盤工具");
    await f.waitForFunction(() => W.lt === "watch", null, { timeout: 10000 });

    await p.click("#tab-btn-research");
    assert.equal((await p.evaluate(() => $("#zoneNav").innerText)).replace(/\s+/g, " ").trim(), "選股 財報 供應鏈 機構與大戶申報 財經節目");
    await f.waitForFunction(() => W.lt === "screen", null, { timeout: 10000 });

    await p.click("#tab-btn-asset");
    assert.equal((await p.evaluate(() => $("#zoneNav").innerText)).replace(/\s+/g, " ").trim(), "總覽與持股 績效與風控 股利與稅務 交易與論點 存股規劃");
    await f.waitForFunction(() => W.lt === "hold", null, { timeout: 10000 });
    await p.click('#zoneNav [data-zsub="savings"]');
    assert.deepEqual(await p.evaluate(() => [CUR_ZONE, CUR_SUB, $("#view-savings").hidden, $("#view-watch").hidden, $("#zoneNav").hidden]), ["asset", "savings", false, true, false]);
    await p.click('#zoneNav [data-zsub="risk"]');
    assert.deepEqual(await p.evaluate(() => [CUR_ZONE, CUR_SUB, $("#view-savings").hidden, $("#view-watch").hidden]), ["asset", "risk", true, false]);

    await p.click("#tab-btn-school");
    assert.deepEqual(await p.evaluate(() => [CUR_ZONE, $("#schoolNav").hidden, $("#zoneNav").hidden, $("#progChip").hidden]), ["school", false, true, false]);
    assert.ok(await noHOverflow(p), `寬度 ${width} 不可橫向溢位`);
    await ctx.close(); assert.deepEqual(errs, []);
  }
});

test("既有使用者 localStorage 偏好無損映射保留，且絕不覆寫或清除 kline:tab", async () => {
  const cases = [
    { seed: { tab: "learn" }, wantZone: "school", wantSub: "learn" },
    { seed: { tab: "savings" }, wantZone: "asset", wantSub: "savings" },
    { seed: { tab: "intel", "watch:lt:intel": "cong" }, wantZone: "research", wantSub: "congress" },
    { seed: { tab: "intel", "watch:lt:intel": "mon" }, wantZone: "watch", wantSub: "monitor" },
    { seed: { tab: "watch", "watch:lt": "mkt", "watch:mkReg": "us" }, wantZone: "market", wantSub: "global" },
    { seed: { tab: "watch", "watch:lt": "hold", "watch:hv": "risk" }, wantZone: "asset", wantSub: "risk" },
    { seed: { tab: "watch", "watch:lt": "screen" }, wantZone: "research", wantSub: "screen" },
    { seed: { tab: "watch", "watch:lt": "rank" }, wantZone: "market", wantSub: "rank" },
  ];
  // 使用獨立 context + addInitScript 注入舊 localStorage 鍵逐案驗證
  for (const c of cases) {
    const ctx = await B.newContext({ viewport: { width: 1280, height: 860 }, serviceWorkers: "block" });
    const { mock } = await import("./_harness.mjs");
    await mock(ctx);
    await ctx.addInitScript(s => { for (const [k, v] of Object.entries(s)) localStorage.setItem("kline:" + k, JSON.stringify(v)); }, c.seed);
    const p = await ctx.newPage(); const errs = []; p.on("pageerror", e => errs.push(e.message));
    await p.goto(`${S.url}/learner/index.html`, { waitUntil: "domcontentloaded" });
    await p.waitForFunction(() => typeof CUR_ZONE === "string");
    assert.deepEqual(await p.evaluate(() => [CUR_ZONE, CUR_SUB]), [c.wantZone, c.wantSub], JSON.stringify(c.seed));
    assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem("kline:tab"))), c.seed.tab, "舊鍵 kline:tab 不可被清除或改寫");
    // 使用者主動切換至另一區後改記獨立版本鍵 kline:nav:v1:*，仍不動 kline:tab
    const nextZ = c.wantZone === "market" ? "watch" : "market";
    await p.click(`#tab-btn-${nextZ}`);
    assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem("kline:nav:v1:zone"))), nextZ);
    assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem("kline:tab"))), c.seed.tab, "切換新分頁後舊鍵仍保持原值");
    await ctx.close(); assert.deepEqual(errs, []);
  }
});

test("所有舊路由與新標準路由相容，且 iframe 內跨區連結同步外層五區高亮", async () => {
  const { ctx, p, errs } = await open(B, S.url, "index.html#radar/matrix", { width: 1280 });
  const f = await watchFrame(p);
  await f.waitForFunction(() => W.lt === "money" && W.mf.view === "bubble", null, { timeout: 10000 });
  assert.deepEqual(await p.evaluate(() => [CUR_ZONE, CUR_SUB]), ["market", "flow"]);

  const routes = [
    ["#daily", "market", "today", "today"],
    ["#market/tw", "market", "tw", "mkt"],
    ["#market/tw/esb", "market", "tw", "mkt"],
    ["#market/tw/otc/esb", "market", "tw", "mkt"],
    ["#market/rank", "market", "rank", "rank"],
    ["#watch/rank", "market", "rank", "rank"],
    ["#market/global", "market", "global", "mkt"],
    ["#market/official", "market", "official", "mkt"],
    ["#monitor", "watch", "monitor", "mon"],
    ["#watch/etf", "watch", "etf", "etf"],
    ["#watch/tools", "watch", "tools", "tools"],
    ["#earnings/eps", "research", "earnings", "earn"],
    ["#supply/diagrams", "research", "supply", "ind"],
    ["#congress/13f", "research", "congress", "cong"],
    ["#podcast", "research", "podcast", "pod"],
    ["#asset/dividend", "asset", "dividend", "hold"],
    ["#asset/journal", "asset", "journal", "hold"],
  ];
  for (const [h, z, sub, lt] of routes) {
    await p.evaluate(r => goTab(r), h.slice(1));
    await f.waitForFunction(want => W.lt === want, lt, { timeout: 10000 });
    assert.deepEqual(await p.evaluate(() => [CUR_ZONE, CUR_SUB, $(`#tab-btn-${CUR_ZONE}`).getAttribute("aria-selected")]), [z, sub, "true"], h);
  }

  // 舊學堂與存股路由
  for (const [h, z, sub] of [["#savings", "asset", "savings"], ["#school", "school", "learn"], ["#lab", "school", "lab"], ["#shot", "school", "shot"], ["#challenge", "school", "challenge"], ["#quiz", "school", "quiz"], ["#draw", "school", "draw"]]) {
    await p.evaluate(r => goTab(r), h.slice(1));
    assert.deepEqual(await p.evaluate(() => [CUR_ZONE, CUR_SUB]), [z, sub], h);
  }

  // iframe 內跨區連結自動同步外層五區高亮（看盤 → 資金雷達 → 研究大戶國會）
  await p.evaluate(() => goTab("watch/list"));
  await f.waitForFunction(() => W.lt === "watch", null, { timeout: 10000 });
  await f.evaluate(() => setLt("cong"));
  await p.waitForFunction(() => CUR_ZONE === "research" && CUR_SUB === "congress", null, { timeout: 10000 });
  assert.equal(await p.evaluate(() => $("#tab-btn-research").getAttribute("aria-selected")), "true");
  await f.evaluate(() => setLt("today"));
  await p.waitForFunction(() => CUR_ZONE === "market" && CUR_SUB === "today", null, { timeout: 10000 });
  assert.equal(await p.evaluate(() => $("#tab-btn-market").getAttribute("aria-selected")), "true");
  await ctx.close(); assert.deepEqual(errs, []);
});

test("6 斷點（375/390/430/768/834/1280）：無橫向溢位、44px 觸控目標、鍵盤方向鍵切換與獨立 PWA 保護", async () => {
  for (const width of [375, 390, 430, 768, 834, 1280]) {
    const touch = width < 700;
    const { ctx, p, errs } = await open(B, S.url, "index.html", { width, touch });
    await p.waitForSelector("#mktChip:not([hidden])", { timeout: 10000 });
    assert.ok(await noHOverflow(p), `index.html 寬度 ${width} 不可橫向溢位`);
    const m = await p.evaluate(() => {
      const top = document.querySelector("header.top").getBoundingClientRect();
      const sub = document.querySelector("#zoneNav").getBoundingClientRect();
      const tabs = [...document.querySelectorAll(".tabs [role=tab]")].map(b => Math.round(b.getBoundingClientRect().height));
      const subs = [...document.querySelectorAll("#zoneNav [role=tab]")].map(b => Math.round(b.getBoundingClientRect().height));
      return { topH: Math.round(top.height), subTop: Math.round(sub.top), minTabH: Math.min(...tabs), minSubH: Math.min(...subs), subPos: getComputedStyle(document.querySelector("#zoneNav")).position };
    });
    assert.equal(m.subPos, "sticky", `寬度 ${width} 二級導覽維持 sticky`);
    if (touch) {
      assert.ok(m.minTabH >= 44, `手機 ${width}px 主導覽觸控高須 >=44px（目前 ${m.minTabH}px）`);
      assert.ok(m.minSubH >= 44, `手機 ${width}px 二級導覽觸控高須 >=44px（目前 ${m.minSubH}px）`);
    }
    if (width >= 768) assert.ok(m.topH <= 64, `平板／桌面 ${width}px 頂部列須維持單列（目前 ${m.topH}px）`);
    await ctx.close(); assert.deepEqual(errs, []);
  }

  // 鍵盤方向鍵在五區主導覽與二級導覽移動焦點、Enter 確認切換
  {
    const { ctx, p, errs } = await open(B, S.url, "index.html", { width: 1280 });
    await p.focus("#tab-btn-market");
    await p.keyboard.press("ArrowRight");
    assert.equal(await p.evaluate(() => document.activeElement?.id), "tab-btn-watch");
    await p.keyboard.press("Enter");
    assert.equal(await p.evaluate(() => CUR_ZONE), "watch");
    await p.focus('#zoneNav [data-zsub="list"]');
    await p.keyboard.press("ArrowRight");
    assert.equal(await p.evaluate(() => document.activeElement?.dataset.zsub), "monitor");
    await p.keyboard.press("Enter");
    assert.equal(await p.evaluate(() => CUR_SUB), "monitor");
    await ctx.close(); assert.deepEqual(errs, []);
  }

  // pro.html 五區頁首連結在 375/390/1280 均無溢位
  for (const width of [375, 390, 1280]) {
    const { ctx, p, errs } = await open(B, S.url, "pro.html", { width, touch: width < 500 });
    assert.match(await p.evaluate(() => document.querySelector("header nav").innerText), /市場[\s\S]*自選[\s\S]*研究[\s\S]*資產[\s\S]*學堂/);
    assert.ok(await noHOverflow(p), `pro.html 寬度 ${width} 不可橫向溢位`);
    await ctx.close(); assert.deepEqual(errs, []);
  }

  // 獨立 watch.html PWA 與獨立 savings.html 100% 維持完整能力
  {
    const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 390, touch: true });
    assert.deepEqual(await p.evaluate(() => [IA_B, MODE, getComputedStyle($("#lTabs")).display !== "none", document.querySelectorAll("#lTabs [data-l]").length >= 14]), [false, null, true, true]);
    await ctx.close(); assert.deepEqual(errs, []);
  }
  {
    const { ctx, p, errs } = await open(B, S.url, "savings.html", { width: 390, touch: true });
    assert.ok(await noHOverflow(p), "獨立 savings.html 不可溢位");
    await ctx.close(); assert.deepEqual(errs, []);
  }
});
