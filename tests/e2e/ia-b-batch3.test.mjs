// IA-B 1.1 第 3 批（#457）：B-07 監控與提醒、B-10 AI 助手
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, watchFrame, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

test("B-07：監控與提醒有盤中監控／我的提醒兩頁，記住選擇；舊 #monitor 深連結回盤中監控；舊偏好 watchTool=alert 先開我的提醒且不改寫", async () => {
  for (const width of [390, 1280]) {
    const { ctx, p, errs } = await open(B, S.url, "index.html#watch/monitor", { width, touch: width < 500 });
    const f = await watchFrame(p);
    await f.waitForFunction(() => W.lt === "mon" && !!document.querySelector("#monPaneSeg"), null, { timeout: 10000 });
    assert.deepEqual(await f.$$eval("#monPaneSeg button", L => L.map(b => b.textContent.trim())), ["盤中監控", "我的提醒"]);
    assert.equal(await f.evaluate(() => W.monPane), "mon");
    await f.click('#monPaneSeg [data-monpane="alert"]');
    await p.waitForFunction(() => CUR_ROUTE === "watch/monitor/alert", null, { timeout: 10000 });
    assert.equal(await f.evaluate(() => JSON.parse(localStorage.getItem("kline:nav:v1:monPane"))), "alert");
    assert.ok(await noHOverflow(p), `${width} 不可橫向溢位`);
    // 離開再回來：還是我的提醒
    await p.click('#zoneNav [data-zsub="list"]');
    await f.waitForFunction(() => W.lt === "watch", null, { timeout: 10000 });
    await p.click('#zoneNav [data-zsub="monitor"]');
    await f.waitForFunction(() => W.lt === "mon" && W.monPane === "alert" && document.querySelector("#monPaneSeg [aria-pressed=true]")?.dataset.monpane === "alert", null, { timeout: 10000 });
    // 返回鍵回到盤中監控
    await f.click('#monPaneSeg [data-monpane="mon"]');
    await f.waitForFunction(() => W.monPane === "mon" && /盤中監控/.test($("#lx").textContent), null, { timeout: 10000 });
    await ctx.close(); assert.deepEqual(errs, []);
  }

  const o = await open(B, S.url, "index.html#watch/monitor", { width: 1280 });
  await o.p.evaluate(() => { localStorage.removeItem("kline:nav:v1:monPane"); localStorage.setItem("kline:nav:v1:watchTool", JSON.stringify("alert")); });
  await o.p.reload();
  const g = await watchFrame(o.p);
  await g.waitForFunction(() => W.lt === "mon" && W.monPane === "alert", null, { timeout: 10000 });
  assert.equal(await o.p.evaluate(() => JSON.parse(localStorage.getItem("kline:nav:v1:watchTool"))), "alert", "舊鍵不改寫");
  await o.p.evaluate(() => goTab("monitor"));
  await g.waitForFunction(() => W.lt === "mon", null, { timeout: 10000 });
  await o.ctx.close(); assert.deepEqual(o.errs, []);
});

test("B-10：浮動鈕叫「AI 助手」；市場區不出現測驗類建議題；今日市場總覽有 AI 研究摘要卡，1 次點擊到 AI 研究", async () => {
  const { ctx, p, errs } = await open(B, S.url, "index.html#market/today", { width: 1280 });
  const f = await watchFrame(p);
  assert.match(await p.textContent("#chatFab"), /AI 助手/);
  assert.equal(await p.getAttribute("#chatPanel", "aria-label"), "AI 助手");
  const sugg = await p.evaluate(() => chatSuggestions());
  assert.ok(!sugg.some(q => /這題|哪一課/.test(q)), `市場區不應出現測驗類建議：${sugg}`);
  for (const [z, re] of [["research", /財報|選股/], ["asset", /持股|維持率/], ["watch", /技術面|成交量/]]) {
    await p.evaluate(z => goTab(z), z);
    assert.match((await p.evaluate(() => chatSuggestions())).join(" "), re, `${z} 的建議題`);
  }
  await p.evaluate(() => goTab("learn"));
  assert.match((await p.evaluate(() => chatSuggestions())).join(" "), /重點/);

  await p.evaluate(() => goTab("market/today"));
  await f.waitForFunction(() => W.lt === "today", null, { timeout: 10000 });
  // 切到「市場總覽」工作區，摘要卡在裡面
  await f.waitForSelector('#lx [data-mc-tab="overview"]', { timeout: 10000 });
  await f.click('#lx [data-mc-tab="overview"]');
  await f.waitForSelector("#lx .mc-ai-teaser [data-mc-goto=research]", { state: "visible", timeout: 10000 });
  assert.match(await f.textContent("#lx .mc-ai-teaser"), /AI 市場研究/);
  await f.click("#lx .mc-ai-teaser [data-mc-goto=research]");
  await f.waitForFunction(() => document.querySelector('#lx [data-mc-tab="research"]')?.getAttribute("aria-selected") === "true", null, { timeout: 5000 });
  assert.ok(await f.evaluate(() => { const r = document.querySelector("#lx .mc-ai-panel"); return r && r.offsetParent !== null; }), "AI 研究面板要顯示");
  await ctx.close(); assert.deepEqual(errs, []);
});

test("B-11：釘選常用最多 5 個、1 次點擊到達、可移除；沒釘選時不佔空間；不動 watch:tabcfg", async () => {
  for (const width of [390, 1280]) {
    const { ctx, p, errs } = await open(B, S.url, "index.html#research/earnings", { width, touch: width < 500 });
    await watchFrame(p);
    await p.evaluate(() => localStorage.setItem("kline:watch:tabcfg", JSON.stringify({ order: ["watch"], hide: [] })));
    assert.equal(await p.evaluate(() => $("#pinBar").hidden), true, "沒有釘選時整列隱藏");
    await p.click("#settingsBtn");
    await p.click("#settingsDialog [data-pinadd]");
    assert.equal(await p.evaluate(() => $("#settingsDialog [data-pinadd]").disabled), true, "已釘選後按鈕停用");
    await p.keyboard.press("Escape");
    const pin0 = await p.evaluate(() => JSON.parse(localStorage.getItem("kline:nav:v1:pins")));
    assert.equal(pin0.length, 1); assert.equal(pin0[0].t, "研究 › 財報");
    assert.deepEqual(await p.evaluate(r => { const x = resolveRoute(r); return [x.zone, x.sub]; }, pin0[0].r), ["research", "earnings"]);
    assert.equal(await p.evaluate(() => $("#pinBar").hidden), false);

    // 學堂也看得到，1 次點擊回到財報
    await p.click("#tab-btn-school");
    await p.waitForFunction(() => CUR_ZONE === "school", null, { timeout: 10000 });
    await p.click("#pinBar [data-pin]");
    await p.waitForFunction(() => CUR_ZONE === "research" && CUR_SUB === "earnings", null, { timeout: 10000 });
    await p.waitForFunction(() => $("#pinBar [data-pin]").getAttribute("aria-current") === "page", null, { timeout: 5000 });

    // 釘滿 5 個就停用
    await p.evaluate(() => pinsSet([...pinsGet(), ...["market/flow", "asset/risk/margin", "lab", "watch/etf"].map(r => ({ r, t: pinLabel(r) }))]));
    assert.equal(await p.locator("#pinBar [data-pin]").count(), 5);
    assert.equal(await p.evaluate(() => pinLabel("asset/risk/margin")), "融資維持率與追繳");
    assert.ok(await noHOverflow(p), `${width} 釘滿時不可橫向溢位`);
    await p.evaluate(() => goTab("watch/list"));
    await p.click("#settingsBtn");
    assert.equal(await p.evaluate(() => $("#settingsDialog [data-pinadd]").disabled), true, "釘滿 5 個時不能再加");
    // 移除第一個
    await p.click('#settingsDialog [data-pindel="0"]');
    await p.keyboard.press("Escape");
    assert.equal(await p.locator("#pinBar [data-pin]").count(), 4);
    assert.equal(await p.evaluate(() => pinsGet().some(x => x.t === "研究 › 財報")), false);
    assert.deepEqual(await p.evaluate(() => JSON.parse(localStorage.getItem("kline:watch:tabcfg"))), { order: ["watch"], hide: [] }, "不動 watch:tabcfg");
    // 壞資料不會出錯
    await p.evaluate(() => { localStorage.setItem("kline:nav:v1:pins", JSON.stringify([{ r: "nope/x", t: "x" }, 5, null])); renderPins(); });
    assert.equal(await p.evaluate(() => $("#pinBar").hidden), true);
    await ctx.close(); assert.deepEqual(errs, []);
  }
});

// 頁面上方的分段控制列（按鈕群組）有幾排：同一個篩選列（.ia-filt）算一排；只算第一塊內容之前的控制列
const segRows = f => f.evaluate(() => {
  const vis = el => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0 && getComputedStyle(el).visibility !== "hidden"; };
  const groups = [...document.querySelectorAll("#lTools .seg, #lTools .ia-filt, #lx .seg, #lx .ia-filt, #lx .tw-grp, #lx .erchips")]
    .filter(el => vis(el) && !el.parentElement.closest(".ia-filt") && el.querySelectorAll("button").length >= 2);
  const firstContent = [...document.querySelectorAll("#lx .csec, #lx .mk, #lx .iislands, #lx .ithemes, #lx .slist")].find(vis);
  const stop = firstContent ? firstContent.getBoundingClientRect().top + 1 : Infinity;
  const tops = groups.map(el => Math.round(el.getBoundingClientRect().top)).filter(t => t < stop);
  return [...new Set(tops)].length;
});

test("B-08：研究區每頁可見分段列 ≤ 2 排（390），功能數不變", async () => {
  for (const [route, n] of [["research/earnings/pm", 2], ["research/earnings/rev", 2], ["research/supply", 2], ["research/congress", 2]]) {
    const { ctx, p, errs } = await open(B, S.url, "index.html#" + route, { width: 390, touch: true });
    const f = await watchFrame(p);
    await f.waitForFunction(() => ["earn", "ind", "cong"].includes(W.lt), null, { timeout: 10000 });
    await p.waitForTimeout(800);
    const rows = await segRows(f);
    assert.ok(rows <= n, `${route} 分段列 ${rows} 排，應 ≤ ${n}`);
    assert.ok(await noHOverflow(p), `${route} 不可橫向溢位`);
    await ctx.close(); assert.deepEqual(errs, []);
  }
  // 大戶國會：期間改下拉，選項與記憶不變
  const { ctx, p, errs } = await open(B, S.url, "index.html#research/congress", { width: 390, touch: true });
  const f = await watchFrame(p);
  await f.waitForSelector('[data-cxwsel="cong"]', { timeout: 10000 });
  assert.equal(await f.locator('[data-cxwsel="cong"] option').count(), 8);
  assert.equal(await f.locator("#lx [data-cxw]").count(), 0, "期間不再是一排分段按鈕");
  await f.selectOption('[data-cxwsel="cong"]', "90");
  await f.waitForFunction(() => W.cw === 90 && store.get("watch:cw") === 90, null, { timeout: 5000 });
  await ctx.close(); assert.deepEqual(errs, []);
});

test("Antigravity #460 審查 P3：同一子分頁的第三層（財報毛利率／營收）只釘一個，不出現同名按鈕", async () => {
  const { ctx, p, errs } = await open(B, S.url, "index.html#research/earnings/pm", { width: 1280 });
  await watchFrame(p);
  assert.deepEqual(await p.evaluate(() => [pinRoute("research/earnings/pm"), pinRoute("research/earnings/rev"), pinRoute("watch/tools/sync"), pinRoute("lab")]), ["research/earnings", "research/earnings", "watch/tools/sync", "lab"]);
  await p.click("#settingsBtn");
  await p.click("#settingsDialog [data-pinadd]");
  await p.keyboard.press("Escape");
  await p.evaluate(() => goTab("research/earnings/rev"));
  await p.click("#settingsBtn");
  assert.equal(await p.evaluate(() => $("#settingsDialog [data-pinadd]").disabled), true, "同一子分頁已釘選");
  await p.keyboard.press("Escape");
  assert.deepEqual(await p.evaluate(() => JSON.parse(localStorage.getItem("kline:nav:v1:pins"))), [{ r: "research/earnings", t: "研究 › 財報" }]);
  assert.equal(await p.getAttribute('#pinBar [data-pin="research/earnings"]', "aria-current"), "page");
  await ctx.close(); assert.deepEqual(errs, []);
});
