// PR1-B（Phase 1B）回歸測試：
// 1. #onbBar 與 #todayCard 預設為單行收合態（高度 <= 36px，不橫向溢出）
// 2. 390×844 #watch/list 首屏不捲動直接露出 >= 4 檔自選股；1280×800 左欄露出 >= 6 檔
// 3. #onbBar 僅在「市場 → 今日市場」「自選 → 自選清單」顯示，研究區／資產區不可見；點展開顯示五區一致文案；按 × 永久隱藏重整不復現
// 4. #todayCard 收合態零額外 API fetch、不設預設 W.sel、點「完整 ›」跳今日市場不誤展開；老用戶已存展開偏好重整後不被覆寫
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, watchFrame, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

test("PR1-B：#onbBar 與 #todayCard 預設單行收合 <= 36px，390×844 首屏露出 >= 4 檔、1280×800 露出 >= 6 檔", async () => {
  for (const [width, height, touch, minRows] of [[390, 844, true, 4], [1280, 800, false, 6]]) {
    const { ctx, p, errs } = await open(B, S.url, "index.html#watch/list", { width, touch, onboard: true });
    await p.setViewportSize({ width, height });
    const f = await watchFrame(p);
    await f.waitForFunction(() => W.lt === "watch" && !document.getElementById("onbBar").hidden && !document.getElementById("todayCard").hidden && document.querySelectorAll("#wl li").length >= 6, null, { timeout: 10000 });
    await p.waitForTimeout(250);

    const m = await f.evaluate(() => {
      const onb = document.querySelector("#onbBar .onb");
      const onbBody = document.querySelector("#onbBody");
      const td = document.querySelector("#todayCard .today");
      const tdSum = td?.querySelector("summary");
      const wl = document.querySelector("#wl");
      const rows = [...document.querySelectorAll("#wl > li")];
      return {
        onbH: onb ? Math.round(onb.getBoundingClientRect().height) : 0,
        onbText: onb?.querySelector(".onb-t")?.textContent?.trim() || "",
        onbBodyHidden: !!onbBody?.hidden,
        tdOpen: !!td?.open,
        tdH: td ? Math.round(td.getBoundingClientRect().height) : 0,
        tdSumText: tdSum?.textContent?.replace(/\s+/g, " ").trim() || "",
        wlLocalTop: wl ? Math.round(wl.getBoundingClientRect().top) : 0,
        rowBoxes: rows.map(li => { const r = li.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: r.height }; }),
        sel: W.sel,
      };
    });

    // 換算成外層視窗座標，確認首屏（不捲動）完整可見檔數
    const outer = await p.evaluate(() => {
      const wf = document.getElementById("watchFrame").getBoundingClientRect();
      const tb = document.querySelector(".tabbar");
      const tbTop = tb && getComputedStyle(tb).display !== "none" ? tb.getBoundingClientRect().top : innerHeight;
      return { frameTop: wf.top, visBottom: Math.min(innerHeight, tbTop), scrollY };
    });

    assert.equal(outer.scrollY, 0, `${width}×${height} 須在首屏未捲動狀態`);
    assert.ok(m.onbH > 0 && m.onbH <= 36, `${width}×${height} #onbBar 預設收合高度須 <= 36px（實測 ${m.onbH}px）`);
    assert.match(m.onbText, /新手三步上手：載入範例自選／投資組合/);
    assert.equal(m.onbBodyHidden, true, `${width}×${height} #onbBar 預設不可展開步驟`);
    assert.equal(m.tdOpen, false, `${width}×${height} #todayCard 預設必須為收合態`);
    assert.ok(m.tdH > 0 && m.tdH <= 36, `${width}×${height} #todayCard 收合膠囊高度須 <= 36px（實測 ${m.tdH}px）`);
    assert.match(m.tdSumText, /今日重點\s*\d{2}\/\d{2}・\d+ 項[\s\S]*完整 ›/);
    assert.equal(m.sel, null, `${width}×${height} 不可預設設定 W.sel`);

    const wlViewportY = Math.round(outer.frameTop + m.wlLocalTop);
    const fullVisibleRows = m.rowBoxes.filter(r => r.h > 0 && (outer.frameTop + r.top) >= 0 && (outer.frameTop + r.bottom) <= outer.visBottom + 1).length;
    assert.ok(fullVisibleRows >= minRows, `${width}×${height} 首屏不捲動應完整露出 >= ${minRows} 檔自選股（實測 ${fullVisibleRows} 檔，#wl 起始 Y=${wlViewportY}px）`);
    assert.ok(await noHOverflow(p), `${width}×${height} 不可橫向溢位`);

    await ctx.close(); assert.deepEqual(errs, []);
  }
});

test("PR1-B：#onbBar 顯示範圍限定於今日市場與自選清單，研究／資產區不可見，展開與 × 關閉記憶正確", async () => {
  const { ctx, p, errs } = await open(B, S.url, "index.html#watch/list", { width: 390, touch: true, onboard: true });
  await p.setViewportSize({ width: 390, height: 844 });
  const f = await watchFrame(p);
  await f.waitForSelector("#onbBar:not([hidden]) .onb", { timeout: 10000 });

  // 市場 → 今日市場：顯示且單行 <= 36px
  await p.evaluate(() => goTab("market/today"));
  await f.waitForFunction(() => W.lt === "today", null, { timeout: 10000 });
  const onbToday = await f.evaluate(() => ({ hidden: document.getElementById("onbBar").hidden, h: Math.round(document.querySelector("#onbBar .onb")?.getBoundingClientRect().height || 0) }));
  assert.equal(onbToday.hidden, false, "市場 → 今日市場應顯示 #onbBar");
  assert.ok(onbToday.h > 0 && onbToday.h <= 36, `今日市場 #onbBar 收合高度 <= 36px（實測 ${onbToday.h}px）`);

  // 研究區、資產區與其他子分頁：不可見
  for (const [route, lt] of [["research/screen", "screen"], ["research/earnings", "earn"], ["research/supply", "ind"], ["research/congress", "cong"], ["asset/overview", "hold"], ["market/tw", "mkt"], ["market/rank", "rank"]]) {
    await p.evaluate(r => goTab(r), route);
    await f.waitForFunction(x => W.lt === x, lt, { timeout: 10000 });
    assert.equal(await f.evaluate(() => document.getElementById("onbBar").hidden), true, `${route} 不得顯示 #onbBar`);
  }

  // 回到自選清單：點展開查看完整步驟（確認五區一致文案），再點收合恢復 <= 36px
  await p.evaluate(() => goTab("watch/list"));
  await f.waitForFunction(() => W.lt === "watch" && !document.getElementById("onbBar").hidden, null, { timeout: 10000 });
  await f.click('#onbBar [data-onb="toggle"]');
  await f.waitForSelector("#onbBody:not([hidden])");
  const bodyTxt = await f.textContent("#onbBody");
  assert.match(bodyTxt, /機構與大戶申報/);
  assert.match(bodyTxt, /資產 → 總覽與持股/);
  assert.doesNotMatch(bodyTxt, /看盤/);
  assert.ok(await noHOverflow(p), "展開後不可橫向溢位");

  await f.click('#onbBar [data-onb="toggle"]');
  await f.waitForFunction(() => document.getElementById("onbBody").hidden === true);
  assert.ok(await f.evaluate(() => Math.round(document.querySelector("#onbBar .onb").getBoundingClientRect().height)) <= 36);

  // 按 × 關閉後透過 store 寫入 watch:onb:fold 與 watch:onbOff，重整不復現且不動自選
  await f.click('#onbBar [data-onb="x"]');
  assert.equal(await f.evaluate(() => document.getElementById("onbBar").hidden), true);
  assert.deepEqual(await f.evaluate(() => [store.get("watch:onb:fold"), store.get("watch:onbOff"), store.get("watch:groups", null)]), ["off", true, null]);

  await p.reload();
  const f2 = await watchFrame(p);
  await f2.waitForFunction(() => W.lt === "watch", null, { timeout: 10000 });
  await p.waitForTimeout(400);
  assert.equal(await f2.evaluate(() => document.getElementById("onbBar").hidden), true, "關閉後重整不可復現");

  await ctx.close(); assert.deepEqual(errs, []);
});

test("PR1-B：#todayCard 收合態零額外 fetch、點「完整 ›」不誤展開、老用戶已存展開偏好重整後不被覆寫", async () => {
  // 1. 新訪客收合態：監控額外 API 請求（/api/calendar、/api/sync、mnews、etf-hold）應為 0
  {
    const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 390, touch: true });
    const extraReqs = [];
    p.on("request", req => {
      const u = req.url();
      if (/\/api\/calendar\b(?!.*hol=1)|\/api\/sync\b|mnews|\/data\/etf-hold\//.test(u)) extraReqs.push(u);
    });
    await p.reload();
    await p.waitForSelector("#todayCard:not([hidden]) .today", { timeout: 10000 });
    await p.waitForTimeout(600);
    assert.equal(await p.evaluate(() => document.querySelector("#todayCard details[data-tdopen]").open), false, "收合態預設不展開");
    assert.deepEqual(extraReqs, [], `收合態下不可觸發今日重點額外 API fetch（實測：${extraReqs.join(", ")}）`);

    // 點右側「完整 ›」直接跳今日市場，且不覆寫 watch:today 為 true
    await p.click('#todayCard [data-tdgo="brief"]');
    await p.waitForFunction(() => W.lt === "today", null, { timeout: 5000 });
    assert.equal(await p.evaluate(() => store.get("watch:today", null)), null, "點「完整 ›」不應誤切換今日重點展開狀態");
    await ctx.close(); assert.deepEqual(errs, []);
  }

  // 2. 老用戶（舊鍵 kline:watch:today = true，未寫 watch:today:fold）：載入與重整都必須維持展開不被覆寫
  {
    const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 390, touch: true });
    await p.evaluate(() => {
      localStorage.setItem("kline:watch:today", "true");
      localStorage.removeItem("kline:watch:today:fold");
    });
    await p.reload();
    await p.waitForSelector("#todayCard:not([hidden]) .today", { timeout: 10000 });
    assert.equal(await p.evaluate(() => document.querySelector("#todayCard details[data-tdopen]").open), true, "老用戶既有展開偏好必須維持展開");
    assert.equal(await p.evaluate(() => localStorage.getItem("kline:watch:today")), "true", "不可覆寫老用戶舊鍵");

    // 老用戶手動收合後重整：記住收合（同時寫入 watch:today:fold = true 與 watch:today = false）
    await p.click("#todayCard summary");
    await p.waitForFunction(() => store.get("watch:today") === false && store.get("watch:today:fold") === true, null, { timeout: 3000 });
    await p.reload();
    await p.waitForSelector("#todayCard:not([hidden]) .today", { timeout: 10000 });
    assert.equal(await p.evaluate(() => document.querySelector("#todayCard details[data-tdopen]").open), false, "手動收合後重整維持收合");
    await ctx.close(); assert.deepEqual(errs, []);
  }
});
