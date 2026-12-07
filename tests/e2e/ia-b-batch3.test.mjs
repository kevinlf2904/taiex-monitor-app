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
