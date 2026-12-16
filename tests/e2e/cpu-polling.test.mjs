// CPU 治理 A（瀏覽器輪詢治理）E2E（390px 手機＋1280px 桌面）：
// 1. 背景分頁（visibilitychange hidden）真停計時器與輪詢，visible 補抓一次並恢復
// 2. 非盤中（台北 08:30–13:35 外與週末）抓一次即停，盤中自動恢復
// 3. 多分頁 BroadcastChannel leader 單一輪詢並廣播，leader 關閉後 follower 自動接手
// 4. 失敗指數退避 5 / 10 / 20 / 40 秒並保留舊資料顯示
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, mock, open, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

// 模擬分頁切換背景／前景（覆寫 document.visibilityState 並派發 visibilitychange）
async function setVisibility(p, state) {
  await p.evaluate(st => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => st });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);
}

for (const width of [390, 1280]) {
  test(`背景分頁真停輪詢，切回前景補抓一次恢復 (${width}px)`, async () => {
    const { ctx, p, errs } = await open(B, S.url, "watch.html", {
      width,
      touch: width < 500,
      time: new Date("2026-10-27T10:00:00+08:00"), // 週二盤中
      tick: true,
    });
    let quoteHits = 0;
    await ctx.route("**/api/quote**", r => {
      quoteHits++;
      const codes = (new URL(r.request().url()).searchParams.get("codes") || "").split(",").filter(Boolean);
      r.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          ok: true, source: "t", session: "open", today: "2026-10-27",
          quotes: codes.map(c => ({ code: c, name: "股" + c, price: 200 + quoteHits, prev: 200, open: 200, high: 205, low: 199, vol: 1000, chg: quoteHits, chgPct: 0.5, date: "2026-10-27", time: "10:00:05", market: "上市", bids: [], asks: [] })),
        }),
      });
    });

    await p.waitForFunction(() => typeof pollElector !== "undefined" && pollElector.isLeader(), null, { timeout: 5000 });
    await p.evaluate(() => kick());
    await p.waitForFunction(() => W.quotes.get("T00")?.price >= 201, null, { timeout: 5000 });
    assert.ok(await p.evaluate(() => W.timer != null), "盤中前景應有輪詢計時器");

    // 切到背景：真停計時器與輪詢
    await setVisibility(p, "hidden");
    const stHidden = await p.evaluate(() => ({ timer: W.timer, wake: W.wakeTimer, mon: W.monTimer, mode: W.pollMode, role: pollElector.getRole() }));
    assert.equal(stHidden.timer, null, "背景應清除 W.timer");
    assert.equal(stHidden.wake, null, "背景應清除 W.wakeTimer");
    assert.equal(stHidden.mon, null, "背景應清除 W.monTimer");
    assert.equal(stHidden.mode, "hidden");
    assert.equal(stHidden.role, "idle", "背景應讓出 leader");

    const hitsAtHide = quoteHits;
    await p.waitForTimeout(6500);
    assert.equal(quoteHits, hitsAtHide, "背景分頁 6.5 秒內不應再發任何 /api/quote 請求");

    // 切回前景：補抓一次並恢復輪詢
    await setVisibility(p, "visible");
    await p.waitForFunction(() => pollElector.isLeader(), null, { timeout: 5000 });
    await p.waitForTimeout(400);
    assert.ok(quoteHits > hitsAtHide, `切回前景應補抓一次（${hitsAtHide} -> ${quoteHits}）`);
    assert.ok(await p.evaluate(() => W.timer != null), "切回前景應恢復輪詢計時器");
    assert.ok(await noHOverflow(p), "不橫向溢出");
    await ctx.close();
    assert.deepEqual(errs, []);
  });

  test(`非盤中（晚間與週末）抓一次即停，進入盤中恢復輪詢 (${width}px)`, async () => {
    const ctx = await B.newContext({ viewport: { width, height: 1000 }, hasTouch: width < 500, isMobile: width < 500, serviceWorkers: "block" });
    const errs = [];
    await ctx.addInitScript(() => { try { localStorage.setItem("kline:watch:onbOff", "true"); } catch {} });
    await mock(ctx);
    let quoteHits = 0;
    await ctx.route("**/api/quote**", r => {
      quoteHits++;
      const codes = (new URL(r.request().url()).searchParams.get("codes") || "").split(",").filter(Boolean);
      r.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          ok: true, source: "t", session: "closed", today: "2026-10-25",
          quotes: codes.map(c => ({ code: c, name: "股" + c, price: 300 + quoteHits, prev: 300, open: 300, high: 301, low: 299, vol: 1000, chg: 0, chgPct: 0, date: "2026-10-23", time: "13:30:00", market: "上市", bids: [], asks: [] })),
        }),
      });
    });

    const p = await ctx.newPage();
    p.on("pageerror", e => errs.push(`${width} ${e.message}`));
    // 週日 10:00 台北（非盤中）
    await p.clock.install({ time: new Date("2026-10-25T10:00:00+08:00") });
    await p.goto(`${S.url}/learner/watch.html`);
    await p.waitForFunction(() => W.pollInitDone === true, null, { timeout: 10000 });
    const hitsAfterInit = quoteHits;
    assert.ok(hitsAfterInit >= 1, "非盤中啟動應抓一次");
    const offState = await p.evaluate(() => ({ mode: W.pollMode, timer: W.timer, hasWake: W.wakeTimer != null }));
    assert.equal(offState.mode, "offhours");
    assert.equal(offState.timer, null, "非盤中抓一次後不設輪詢計時器");
    assert.equal(offState.hasWake, true, "應設定下一次開盤喚醒計時器");

    // 等待 6.5 秒確認不再輪詢
    await p.waitForTimeout(6500);
    assert.equal(quoteHits, hitsAfterInit, "週末非盤中不應再持續輪詢");

    // 切換到週一 08:30 盤中，模擬喚醒恢復輪詢
    await p.clock.setSystemTime(new Date("2026-10-26T08:30:05+08:00"));
    await p.evaluate(() => kick());
    await p.waitForFunction(() => pollElector.isLeader(), null, { timeout: 5000 });
    await p.waitForTimeout(400);
    assert.ok(quoteHits > hitsAfterInit, "進入盤中應恢復抓報價");
    assert.ok(await p.evaluate(() => W.timer != null && W.pollMode !== "offhours"), "盤中應恢復週期輪詢");
    assert.ok(await noHOverflow(p), "不橫向溢出");
    await ctx.close();
    assert.deepEqual(errs, []);
  });

  test(`多分頁 BroadcastChannel 單一 leader 輪詢與廣播，關閉 leader 自動接手 (${width}px)`, async () => {
    const ctx = await B.newContext({ viewport: { width, height: 1000 }, hasTouch: width < 500, isMobile: width < 500, serviceWorkers: "block" });
    const errs = [];
    await ctx.addInitScript(() => { try { localStorage.setItem("kline:watch:onbOff", "true"); } catch {} });
    await mock(ctx);

    let tickPrice = 1000;
    const reqByPage = new Map();
    await ctx.route("**/api/quote**", r => {
      const url = r.request().url();
      const framePage = r.request().frame()?.page();
      reqByPage.set(framePage, (reqByPage.get(framePage) || 0) + 1);
      const codes = (new URL(url).searchParams.get("codes") || "").split(",").filter(Boolean);
      const px = ++tickPrice;
      r.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          ok: true, source: "t", session: "open", today: "2026-10-27",
          quotes: codes.map(c => ({ code: c, name: "股" + c, price: px, prev: 1000, open: 1000, high: px, low: 999, vol: 5000, chg: px - 1000, chgPct: 0.5, date: "2026-10-27", time: "10:05:00", market: "上市", bids: [], asks: [] })),
        }),
      });
    });

    const p1 = await ctx.newPage();
    p1.on("pageerror", e => errs.push(`p1 ${width} ${e.message}`));
    await p1.clock.install({ time: new Date("2026-10-27T10:00:00+08:00") });
    await p1.goto(`${S.url}/learner/watch.html`);
    await p1.waitForFunction(() => typeof pollElector !== "undefined" && pollElector.isLeader() && W.quotes.get("T00")?.price > 1000, null, { timeout: 10000 });

    // 開啟第二個分頁（同 BroadcastChannel）：應成為 follower，收到廣播報價且不自己發 /api/quote
    const p2 = await ctx.newPage();
    p2.on("pageerror", e => errs.push(`p2 ${width} ${e.message}`));
    await p2.clock.install({ time: new Date("2026-10-27T10:00:00+08:00") });
    await p2.goto(`${S.url}/learner/watch.html`);
    await p2.waitForFunction(() => typeof pollElector !== "undefined" && pollElector.getRole() === "follower", null, { timeout: 5000 });
    await p2.waitForFunction(() => W.quotes.get("T00")?.price > 1000, null, { timeout: 5000 });

    const p2HitsBefore = reqByPage.get(p2) || 0;
    assert.equal(p2HitsBefore, 0, "follower 開啟時應直接吃 leader 廣播，不發 /api/quote");

    // 觸發 leader 更新一次，確認 follower 收到最新廣播價格且依然 0 請求
    const prevP2Price = await p2.evaluate(() => W.quotes.get("T00")?.price);
    await p1.evaluate(() => fastTick());
    await p2.waitForFunction(prev => (W.quotes.get("T00")?.price || 0) > prev, prevP2Price, { timeout: 5000 });
    assert.equal(reqByPage.get(p2) || 0, 0, "follower 收到廣播後仍不應發 /api/quote");
    assert.equal(await p2.evaluate(() => W.timer), null, "follower 不應有輪詢計時器");

    // 關閉 leader（p1）：p2 應自動接手成為 leader 並開始輪詢
    await p1.close();
    await p2.waitForFunction(() => pollElector.isLeader(), null, { timeout: 5000 });
    await p2.waitForFunction(() => W.timer != null, null, { timeout: 5000 });
    assert.ok((reqByPage.get(p2) || 0) >= 1, "leader 關閉後 follower 應接手並發起輪詢");
    assert.ok(await noHOverflow(p2), "不橫向溢出");
    await ctx.close();
    assert.deepEqual(errs, []);
  });
}

test("失敗指數退避 5/10/20/40 秒且保留舊資料顯示 (390px)", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", {
    width: 390,
    touch: true,
    time: new Date("2026-10-27T10:00:00+08:00"),
    tick: true,
  });
  let failMode = false;
  await ctx.route("**/api/quote**", r => {
    if (failMode) return r.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ ok: false, error: "上游暫時異常" }) });
    const codes = (new URL(r.request().url()).searchParams.get("codes") || "").split(",").filter(Boolean);
    r.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        ok: true, source: "t", session: "open", today: "2026-10-27",
        quotes: codes.map(c => ({ code: c, name: "股" + c, price: 888, prev: 880, open: 881, high: 890, low: 879, vol: 3000, chg: 8, chgPct: 0.91, date: "2026-10-27", time: "10:01:00", market: "上市", bids: [], asks: [] })),
      }),
    });
  });

  await p.waitForFunction(() => typeof pollElector !== "undefined" && pollElector.isLeader(), null, { timeout: 5000 });
  await p.evaluate(() => kick());
  await p.waitForFunction(() => W.quotes.get("T00")?.price === 888, null, { timeout: 5000 });

  // 切換為失敗模式，連續測 4 次失敗的退避時間：5s -> 10s -> 20s -> 40s（各含 ±0.5–1s jitter）
  failMode = true;
  const delayOfSchedule = () => p.evaluate(() => {
    const st = window.setTimeout;
    let ms = null;
    window.setTimeout = (f, d, ...a) => { if (ms == null) ms = d; return st(f, d, ...a); };
    try { schedule(); } finally { window.setTimeout = st; }
    return ms;
  });

  const expected = [5000, 10000, 20000, 40000];
  for (let i = 0; i < expected.length; i++) {
    await p.evaluate(() => { W.busy = 0; W.fbusy = 0; return tick(); });
    const ms = await delayOfSchedule();
    assert.ok(ms >= expected[i] - 1000 && ms <= expected[i] + 1000, `第 ${i + 1} 次失敗退避應約 ${expected[i]}ms，實際 ${ms}ms`);
    // 失敗期間舊資料必須保留顯示
    assert.equal(await p.evaluate(() => W.quotes.get("T00")?.price), 888, "失敗期間舊報價不可被清空");
  }

  // 恢復正常後退避歸零
  failMode = false;
  await p.evaluate(() => { W.busy = 0; return tick(); });
  assert.equal(await p.evaluate(() => W.pollFails), 0);
  const recoveredMs = await delayOfSchedule();
  assert.ok(recoveredMs >= 4000 && recoveredMs <= 6000, `恢復後回到 5s±jitter，實際 ${recoveredMs}ms`);
  await p.evaluate(() => { clearTimeout(W.timer); clearTimeout(W.wakeTimer); });
  await ctx.close();
  assert.deepEqual(errs, []);
});
