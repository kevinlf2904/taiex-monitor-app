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

test("P1-1：美股盤中與台指期夜盤（非台股時段）維持輪詢不進入 offhours (390px)", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", {
    width: 390,
    touch: true,
    time: new Date("2026-10-27T22:00:00+08:00"), // 台北週二晚間 22:00（台股已收盤、美股與台指期夜盤開盤）
    tick: true,
  });
  await ctx.route("**/api/quote**", r => {
    const codes = (new URL(r.request().url()).searchParams.get("codes") || "").split(",").filter(Boolean);
    r.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        ok: true, source: "t", session: "closed", today: "2026-10-27",
        quotes: codes.map(c => c === "NVDA"
          ? { code: "NVDA", name: "NVIDIA", us: true, price: 145, prev: 140, chg: 5, chgPct: 3.57, date: "2026-10-27", time: "10:00:00", session: { state: "open" }, market: "US", bids: [], asks: [] }
          : { code: c, name: "股" + c, price: 200, prev: 200, chg: 0, chgPct: 0, date: "2026-10-27", time: "13:30:00", market: "上市", bids: [], asks: [] }),
      }),
    });
  });

  // 模擬自選含美股 NVDA 且美股開盤中
  await p.evaluate(() => {
    W.quotes.set("NVDA", { code: "NVDA", name: "NVIDIA", us: true, price: 145, prev: 140, session: { state: "open" } });
    kick();
  });
  await p.waitForFunction(() => typeof pollElector !== "undefined" && pollElector.isLeader() && W.timer != null, null, { timeout: 5000 });
  const usState = await p.evaluate(() => ({ mode: W.pollMode, hasTimer: W.timer != null, inWin: pollWindowOpen() }));
  assert.equal(usState.inWin, true, "美股開盤時 pollWindowOpen 應為 true");
  assert.equal(usState.mode, "live", "美股開盤時不應進入 offhours");
  assert.equal(usState.hasTimer, true, "美股開盤時應維持輪詢計時器");

  // 切換為只看台指期夜盤（無美股開盤）：選中 TXF 且 fsession = "night"
  await p.evaluate(() => {
    W.quotes.delete("NVDA");
    W.sel = "TXF";
    W.quotes.set("TXF", { code: "TXF", name: "台指期近月", price: 23000, prev: 22900, fsession: "night", session: "night" });
    schedule();
  });
  const futState = await p.evaluate(() => ({ mode: W.pollMode, hasTimer: W.timer != null, inWin: pollWindowOpen() }));
  assert.equal(futState.inWin, true, "台指期夜盤選中時 pollWindowOpen 應為 true");
  assert.equal(futState.mode, "live", "台指期夜盤不應進入 offhours");
  assert.equal(futState.hasTimer, true, "台指期夜盤應維持輪詢計時器");

  await p.evaluate(() => pausePolling("test-end"));
  await ctx.close();
  assert.deepEqual(errs, []);
});

test("P1-2：beforeunload 與 pageshow(persisted) bfcache 恢復後重建輪詢與 leader (390px)", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", {
    width: 390,
    touch: true,
    time: new Date("2026-10-27T10:00:00+08:00"),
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
        quotes: codes.map(c => ({ code: c, name: "股" + c, price: 500 + quoteHits, prev: 500, chg: quoteHits, chgPct: 0.2, date: "2026-10-27", time: "10:05:00", market: "上市", bids: [], asks: [] })),
      }),
    });
  });

  await p.waitForFunction(() => typeof pollElector !== "undefined" && pollElector.isLeader(), null, { timeout: 5000 });
  await p.evaluate(() => kick());
  await p.waitForFunction(() => W.timer != null, null, { timeout: 5000 });

  // 模擬瀏覽器離開頁面（beforeunload + pagehide）後從 bfcache 恢復（pageshow persisted: true）
  await p.evaluate(() => {
    window.dispatchEvent(new Event("beforeunload"));
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
  });
  const afterHide = await p.evaluate(() => ({ role: pollElector.getRole(), timer: W.timer }));
  assert.equal(afterHide.role, "idle", "離開頁面時應暫停並讓出 leader");
  assert.equal(afterHide.timer, null, "離開頁面時應清除計時器");

  const hitsBeforeRestore = quoteHits;
  await p.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  });
  await p.waitForFunction(() => pollElector.isLeader() && W.timer != null, null, { timeout: 5000 });
  await p.waitForTimeout(300);
  assert.ok(quoteHits > hitsBeforeRestore, "bfcache pageshow(persisted) 恢復後應重新抓報價");
  await p.evaluate(() => pausePolling("test-end"));
  await ctx.close();
  assert.deepEqual(errs, []);
});

test("P1-4 / P2-5：W.off 讓出 leader，且 leader 失敗時錯誤狀態同步給 follower (1280px)", async () => {
  const ctx = await B.newContext({ viewport: { width: 1280, height: 1000 }, serviceWorkers: "block" });
  const errs = [];
  await ctx.addInitScript(() => { try { localStorage.setItem("kline:watch:onbOff", "true"); } catch {} });
  await mock(ctx);

  let failMode = false;
  await ctx.route("**/api/quote**", r => {
    if (failMode) return r.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ ok: false, error: "模擬上游故障" }) });
    const codes = (new URL(r.request().url()).searchParams.get("codes") || "").split(",").filter(Boolean);
    r.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        ok: true, source: "t", session: "open", today: "2026-10-27",
        quotes: codes.map(c => ({ code: c, name: "股" + c, price: 600, prev: 600, chg: 0, chgPct: 0, date: "2026-10-27", time: "10:10:00", market: "上市", bids: [], asks: [] })),
      }),
    });
  });

  const p1 = await ctx.newPage();
  p1.on("pageerror", e => errs.push(`p1 ${e.message}`));
  await p1.clock.install({ time: new Date("2026-10-27T10:00:00+08:00") });
  await p1.goto(`${S.url}/learner/watch.html`);
  await p1.waitForFunction(() => typeof pollElector !== "undefined" && pollElector.isLeader(), null, { timeout: 10000 });

  const p2 = await ctx.newPage();
  p2.on("pageerror", e => errs.push(`p2 ${e.message}`));
  await p2.clock.install({ time: new Date("2026-10-27T10:00:00+08:00") });
  await p2.goto(`${S.url}/learner/watch.html`);
  await p2.waitForFunction(() => typeof pollElector !== "undefined" && pollElector.getRole() === "follower", null, { timeout: 5000 });

  // P2-5：leader 輪詢失敗，follower 應同步收到 W.err
  failMode = true;
  await p1.evaluate(() => { W.busy = 0; W.fbusy = 0; return tick(); });
  await p2.waitForFunction(() => !!W.err && W.err.includes("模擬上游故障"), null, { timeout: 5000 });
  assert.ok((await p2.evaluate(() => W.err)).includes("模擬上游故障"), "follower 應同步顯示 leader 錯誤");

  // leader 恢復後，follower 錯誤應清除
  failMode = false;
  await p1.evaluate(() => { W.busy = 0; W.fbusy = 0; return tick(); });
  await p2.waitForFunction(() => W.err === null, null, { timeout: 5000 });

  // P1-4：p1 進入 W.off = true，呼叫 schedule() 應讓出 leader，p2 接手
  await p1.evaluate(() => { W.off = true; schedule(); });
  assert.equal(await p1.evaluate(() => pollElector.getRole()), "idle", "W.off 時應讓出 leader 變為 idle");
  await p2.waitForFunction(() => pollElector.isLeader(), null, { timeout: 5000 });

  await ctx.close();
  assert.deepEqual(errs, []);
});

test("P2-4 / P1-4：index.html 多分頁 peer codes 彙整與 LIVE.off 讓出 leader (1280px)", async () => {
  const ctx = await B.newContext({ viewport: { width: 1280, height: 1000 }, serviceWorkers: "block" });
  const errs = [];
  await mock(ctx);

  const requestedSets = [];
  await ctx.route("**/api/quote**", r => {
    const codes = (new URL(r.request().url()).searchParams.get("codes") || "").split(",").filter(Boolean);
    requestedSets.push(codes);
    r.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        ok: true, source: "t", session: "open", today: "2026-10-27",
        quotes: codes.map(c => ({ code: c, name: "股" + c, price: 900, prev: 890, chg: 10, chgPct: 1.12, date: "2026-10-27", time: "10:15:00" })),
      }),
    });
  });

  const p1 = await ctx.newPage();
  p1.on("pageerror", e => errs.push(`p1 ${e.message}`));
  await p1.clock.install({ time: new Date("2026-10-27T10:00:00+08:00") });
  await p1.goto(`${S.url}/learner/index.html`);
  await p1.evaluate(() => { LIVE.off = false; liveKick(); });
  await p1.waitForFunction(() => typeof liveElector !== "undefined" && liveElector.isLeader(), null, { timeout: 5000 });

  const p2 = await ctx.newPage();
  p2.on("pageerror", e => errs.push(`p2 ${e.message}`));
  await p2.clock.install({ time: new Date("2026-10-27T10:00:00+08:00") });
  await p2.goto(`${S.url}/learner/index.html`);
  await p2.evaluate(() => {
    LIVE.off = false;
    REAL.cur = { code: "2330", data: [] };
    shot.src = "real";
    liveKick();
  });
  await p2.waitForFunction(() => typeof liveElector !== "undefined" && liveElector.getRole() === "follower", null, { timeout: 5000 });
  await p1.waitForFunction(() => liveElector.getPeerCodes().includes("2330"), null, { timeout: 5000 });

  requestedSets.length = 0;
  await p1.evaluate(() => liveTick());
  assert.ok(requestedSets.some(s => s.includes("T00") && s.includes("2330")), `index leader 應彙整 follower 的 2330，實際請求 ${JSON.stringify(requestedSets)}`);

  // P1-4：LIVE.off 時 liveSchedule() 讓出 leader，p2 接手
  await p1.evaluate(() => { LIVE.off = true; liveSchedule(); });
  assert.equal(await p1.evaluate(() => liveElector.getRole()), "idle", "LIVE.off 時應讓出 leader");
  await p2.waitForFunction(() => liveElector.isLeader(), null, { timeout: 5000 });

  await ctx.close();
  assert.deepEqual(errs, []);
});

test("R2-P2：offhours 週末靜止不重打 API，且台股開盤自動喚醒恢復輪詢 (390px)", async () => {
  // 1. 週日遠離盤中：排下一次開盤喚醒，5 分鐘內不應重打 /api/quote
  {
    const ctx = await B.newContext({ viewport: { width: 390, height: 1000 }, hasTouch: true, isMobile: true, serviceWorkers: "block" });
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
          quotes: codes.map(c => ({ code: c, name: "股" + c, price: 300, prev: 300, chg: 0, chgPct: 0, date: "2026-10-23", time: "13:30:00", market: "上市", bids: [], asks: [] })),
        }),
      });
    });
    const p = await ctx.newPage();
    p.on("pageerror", e => errs.push(e.message));
    await p.clock.install({ time: new Date("2026-10-25T10:00:00+08:00") });
    await p.goto(`${S.url}/learner/watch.html`);
    await p.waitForFunction(() => W.pollInitDone === true && W.pollMode === "offhours", null, { timeout: 10000 });
    const hitsInit = quoteHits;
    await p.clock.runFor(305000); // 推進 5 分 05 秒
    assert.equal(quoteHits, hitsInit, "週末非盤中推進 5 分鐘不應再打 /api/quote");
    assert.equal(await p.evaluate(() => W.pollMode === "offhours" && W.wakeTimer != null), true);
    await ctx.close();
    assert.deepEqual(errs, []);
  }

  // 2. 週二 08:28 開盤前 2 分鐘進入 offhours，時間推進過 08:30 自動喚醒恢復輪詢
  {
    const ctx = await B.newContext({ viewport: { width: 390, height: 1000 }, hasTouch: true, isMobile: true, serviceWorkers: "block" });
    const errs = [];
    await ctx.addInitScript(() => { try { localStorage.setItem("kline:watch:onbOff", "true"); } catch {} });
    await mock(ctx);
    let twOpenNow = false;
    let quoteHits = 0;
    await ctx.route("**/api/quote**", r => {
      quoteHits++;
      const codes = (new URL(r.request().url()).searchParams.get("codes") || "").split(",").filter(Boolean);
      r.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          ok: true, source: "t", session: twOpenNow ? "pre" : "closed", today: "2026-10-27",
          quotes: codes.map(c => ({ code: c, name: "股" + c, price: 320, prev: 320, chg: 0, chgPct: 0, date: twOpenNow ? "2026-10-27" : "2026-10-26", time: twOpenNow ? "08:30:05" : "13:30:00", market: "上市", bids: [], asks: [] })),
        }),
      });
    });
    const p = await ctx.newPage();
    p.on("pageerror", e => errs.push(e.message));
    await p.clock.install({ time: new Date("2026-10-27T08:28:00+08:00") });
    await p.goto(`${S.url}/learner/watch.html`);
    await p.waitForFunction(() => W.pollInitDone === true && W.pollMode === "offhours", null, { timeout: 10000 });
    await p.clock.runFor(115000); // 08:29:55
    twOpenNow = true;
    const hitsBefore = quoteHits;
    await p.clock.runFor(10000); // 08:30:05，wakeTimer 自動喚醒
    await p.waitForFunction(() => pollElector.isLeader() && W.pollMode !== "offhours" && W.timer != null, null, { timeout: 5000 });
    assert.ok(quoteHits > hitsBefore, "台股開盤轉場應自動喚醒並抓報價");
    await ctx.close();
    assert.deepEqual(errs, []);
  }
});

test("R2-P2：offhours 自動喚醒美股開盤（21:30 EDT）與台指期夜盤（15:00）(390px)", async () => {
  // 1. 美股開盤轉場：21:27 EDT 休市 → 21:30 EDT 自動喚醒進入 live
  {
    const ctx = await B.newContext({ viewport: { width: 390, height: 1000 }, hasTouch: true, isMobile: true, serviceWorkers: "block" });
    const errs = [];
    await ctx.addInitScript(() => {
      try {
        localStorage.setItem("kline:watch:onbOff", "true");
        localStorage.setItem("kline:watch:groups", JSON.stringify([{ name: "美股", list: ["NVDA"] }]));
      } catch {}
    });
    await mock(ctx);
    let usOpenNow = false;
    await ctx.route("**/api/quote**", r => {
      const codes = (new URL(r.request().url()).searchParams.get("codes") || "").split(",").filter(Boolean);
      r.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          ok: true, source: "t", session: "closed", today: "2026-10-27",
          quotes: codes.map(c => c === "NVDA"
            ? { code: "NVDA", name: "NVIDIA", us: true, price: usOpenNow ? 148 : 145, prev: 145, chg: usOpenNow ? 3 : 0, chgPct: usOpenNow ? 2.07 : 0, date: "2026-10-27", time: usOpenNow ? "09:30:05" : "09:27:00", session: { state: usOpenNow ? "open" : "pre" }, market: "US", bids: [], asks: [] }
            : { code: c, name: "股" + c, price: 200, prev: 200, chg: 0, chgPct: 0, date: "2026-10-27", time: "13:30:00", market: "上市", bids: [], asks: [] }),
        }),
      });
    });
    const p = await ctx.newPage();
    p.on("pageerror", e => errs.push(e.message));
    await p.clock.install({ time: new Date("2026-10-27T21:27:00+08:00") });
    await p.goto(`${S.url}/learner/watch.html`);
    await p.waitForFunction(() => W.pollInitDone === true && W.pollMode === "offhours", null, { timeout: 10000 });
    await p.clock.runFor(175000); // 21:29:55
    usOpenNow = true;
    await p.clock.runFor(10000); // 21:30:05，wakeTimer 自動喚醒
    await p.waitForFunction(() => pollElector.isLeader() && W.pollMode === "live" && W.timer != null, null, { timeout: 5000 });
    await ctx.close();
    assert.deepEqual(errs, []);
  }

  // 2. 台指期夜盤開盤轉場：14:57 closed → 15:00 自動喚醒進入 live
  {
    const ctx = await B.newContext({ viewport: { width: 390, height: 1000 }, hasTouch: true, isMobile: true, serviceWorkers: "block" });
    const errs = [];
    await ctx.addInitScript(() => { try { localStorage.setItem("kline:watch:onbOff", "true"); } catch {} });
    await mock(ctx);
    let futSession = "closed";
    await ctx.route("**/api/futures**", r => {
      r.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          ok: true, symbol: "TXFL6", session: futSession, source: "t",
          quote: { price: futSession === "night" ? 23100 : 23000, prev: 23000, chg: futSession === "night" ? 100 : 0, chgPct: 0.43, date: "2026-10-27", time: futSession === "night" ? "15:00:05" : "13:45:00", session: futSession },
          bars: [],
        }),
      });
    });
    const p = await ctx.newPage();
    p.on("pageerror", e => errs.push(e.message));
    await p.clock.install({ time: new Date("2026-10-27T14:57:00+08:00") });
    await p.goto(`${S.url}/learner/watch.html#TXF`);
    await p.waitForFunction(() => W.pollInitDone === true && W.pollMode === "offhours", null, { timeout: 10000 });
    await p.clock.runFor(175000); // 14:59:55
    futSession = "night";
    await p.clock.runFor(10000); // 15:00:05，wakeTimer 自動喚醒
    await p.waitForFunction(() => pollElector.isLeader() && W.pollMode === "live" && W.timer != null, null, { timeout: 5000 });
    await ctx.close();
    assert.deepEqual(errs, []);
  }
});

test("R2-P3：snapshot 只帶需求代號，且 peer codes 超過 40 檔時 follower 自抓未覆蓋代號 (1280px)", async () => {
  const leaderCodes = Array.from({ length: 38 }, (_, i) => String(2301 + i)); // + T00, O00 = 40 檔

  // p1（leader）擁有 40 檔自選；p2（follower）在獨立 storage context? 同 context 才能互通 BroadcastChannel，透過 W.groups 各自設定
  const ctx = await B.newContext({ viewport: { width: 1280, height: 1000 }, serviceWorkers: "block" });
  const errs = [];
  await ctx.addInitScript(codes => {
    try {
      localStorage.setItem("kline:watch:onbOff", "true");
      localStorage.setItem("kline:watch:groups", JSON.stringify([{ name: "L", list: codes }]));
    } catch {}
  }, leaderCodes);
  await mock(ctx);

  const reqByPage = new Map();
  await ctx.route("**/api/quote**", r => {
    const page = r.request().frame()?.page();
    reqByPage.set(page, (reqByPage.get(page) || 0) + 1);
    const codes = (new URL(r.request().url()).searchParams.get("codes") || "").split(",").filter(Boolean);
    r.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        ok: true, source: "t", session: "open", today: "2026-10-27",
        quotes: codes.map(c => ({ code: c, name: "股" + c, price: c === "2454" ? 1350 : 250, prev: 250, chg: 0, chgPct: 0, date: "2026-10-27", time: "10:20:00", market: "上市", bids: [], asks: [] })),
      }),
    });
  });

  const p1 = await ctx.newPage();
  p1.on("pageerror", e => errs.push(`p1 ${e.message}`));
  await p1.clock.install({ time: new Date("2026-10-27T10:00:00+08:00") });
  await p1.goto(`${S.url}/learner/watch.html`);
  await p1.waitForFunction(() => typeof pollElector !== "undefined" && pollElector.isLeader() && W.quotes.has("2301"), null, { timeout: 10000 });

  // 在 p1 注入一筆非需求代號 9999，驗證 pollSnapshot().quotes 只帶需求代號
  const snapHasExtra = await p1.evaluate(() => {
    W.quotes.set("9999", { code: "9999", name: "非需求", price: 99, date: "2026-10-27", time: "10:00:00" });
    return pollSnapshot().quotes.some(q => q.code === "9999");
  });
  assert.equal(snapHasExtra, false, "pollSnapshot() 不得夾帶非需求代號 9999");

  // p2 加入成為 follower，改寫記憶體清單為 2454（leader 已滿 40 檔無法納入 2454）
  const p2 = await ctx.newPage();
  p2.on("pageerror", e => errs.push(`p2 ${e.message}`));
  await p2.clock.install({ time: new Date("2026-10-27T10:00:00+08:00") });
  await p2.goto(`${S.url}/learner/watch.html`);
  await p2.waitForFunction(() => typeof pollElector !== "undefined" && pollElector.getRole() === "follower", null, { timeout: 5000 });

  await p2.evaluate(() => {
    W.groups = [{ name: "F", list: ["2454"] }];
    W.gi = 0;
    W.quotes.delete("2454");
    pollElector.reportCodes(pollWantedCodes());
  });
  reqByPage.set(p2, 0);

  // p1 廣播一次（polledCodes 僅 40 檔，不含 2454）→ p2 偵測 2454 未被覆蓋並自抓
  await p1.evaluate(() => { W.busy = 0; W.fbusy = 0; return fastTick(); });
  await p2.waitForFunction(() => W.quotes.get("2454")?.price === 1350, null, { timeout: 5000 });
  assert.equal(await p2.evaluate(() => pollElector.getRole()), "follower", "自抓未覆蓋代號後 p2 仍保持 follower");
  assert.ok((reqByPage.get(p2) || 0) >= 1, "peer codes 超 40 時 follower 應自抓未覆蓋的 2454");

  await ctx.close();
  assert.deepEqual(errs, []);
});
