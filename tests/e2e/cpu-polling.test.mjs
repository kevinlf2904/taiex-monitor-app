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

test("R3-P2：watch.html offhours 切 us / mkt-us 時 kick 恢復輪詢與重排開盤喚醒 (390px)", async () => {
  // 1. 美股盤中（2026-10-27 21:35 台北）：原本只有台股自選 → offhours；切到 mkt-us（session open）立即 kick 恢復 live
  {
    const ctx = await B.newContext({ viewport: { width: 390, height: 1000 }, hasTouch: true, isMobile: true, serviceWorkers: "block" });
    const errs = [];
    await ctx.addInitScript(() => {
      try {
        localStorage.setItem("kline:watch:onbOff", "true");
        localStorage.setItem("kline:watch:groups", JSON.stringify([{ name: "台股", list: ["2330"] }]));
      } catch {}
    });
    await mock(ctx);
    await ctx.route("**/api/usmarket**", r => {
      r.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ ok: true, source: "t", session: "open", date: "2026-10-27", indices: [{ code: "^GSPC", name: "S&P 500", price: 5800, chg: 20, chgPct: 0.35 }], groups: [], futures: [] }),
      });
    });
    const p = await ctx.newPage();
    p.on("pageerror", e => errs.push(e.message));
    await p.clock.install({ time: new Date("2026-10-27T21:35:00+08:00") });
    await p.goto(`${S.url}/learner/watch.html`);
    await p.waitForFunction(() => W.pollInitDone === true && W.pollMode === "offhours", null, { timeout: 10000 });

    await p.evaluate(() => { W.mkReg = "us"; setLt("mkt"); });
    await p.waitForFunction(() => W.usm?.session === "open" && W.pollMode === "live" && W.timer != null, null, { timeout: 5000 });
    await ctx.close();
    assert.deepEqual(errs, []);
  }

  // 2. 美股開盤前（2026-10-27 21:27 台北）：原本只有台股自選 → offhours 排台股開盤；切到 us 分頁觸發 kick 重排 wakeTimer 到 21:30 美股開盤並自動喚醒
  {
    const ctx = await B.newContext({ viewport: { width: 390, height: 1000 }, hasTouch: true, isMobile: true, serviceWorkers: "block" });
    const errs = [];
    await ctx.addInitScript(() => {
      try {
        localStorage.setItem("kline:watch:onbOff", "true");
        localStorage.setItem("kline:watch:groups", JSON.stringify([{ name: "台股", list: ["2330"] }]));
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
          quotes: codes.map(c => ({ code: c, name: "股" + c, price: 200, prev: 200, chg: 0, chgPct: 0, date: "2026-10-27", time: "13:30:00", market: "上市", bids: [], asks: [] })),
        }),
      });
    });
    await ctx.route("**/api/usmarket**", r => {
      r.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ ok: true, source: "t", session: usOpenNow ? "open" : "pre", date: "2026-10-27", indices: [], groups: [], futures: [] }),
      });
    });
    const p = await ctx.newPage();
    p.on("pageerror", e => errs.push(e.message));
    await p.clock.install({ time: new Date("2026-10-27T21:27:00+08:00") });
    await p.goto(`${S.url}/learner/watch.html`);
    await p.waitForFunction(() => W.pollInitDone === true && W.pollMode === "offhours", null, { timeout: 10000 });

    const twOnlyWake = await p.evaluate(() => pollNextOpenMs());
    assert.ok(twOnlyWake > 60 * 60e3, "未切到美股前應排到隔日台股開盤");

    await p.evaluate(() => setLt("us"));
    await p.waitForFunction(() => pollWatchingUs() === true && pollNextOpenMs() <= 5 * 60e3, null, { timeout: 5000 });
    const usWake = await p.evaluate(() => pollNextOpenMs());
    assert.ok(usWake <= 3 * 60e3 + 1000, "切到 us 分頁後 kick 應重排 wakeTimer 至 21:30 美股開盤");

    // 再測試從 us 切到 mkt-us 並於開盤時喚醒
    await p.evaluate(() => { W.mkReg = "us"; setLt("mkt"); });
    await p.clock.runFor(175000); // 21:29:55
    usOpenNow = true;
    await p.clock.runFor(10000); // 21:30:05
    await p.waitForFunction(() => W.pollMode === "live" && W.timer != null, null, { timeout: 5000 });

    await ctx.close();
    assert.deepEqual(errs, []);
  }
});

test("R3-P1 / R3-P3：index.html 依監控標的決定 wake，且 pollFollowerMissing busy/節流不重疊發送 (1280px)", async () => {
  // 1. index.html 依監控標的決定 wake（純台股 vs 載入美股/期貨）
  {
    const { ctx, p, errs } = await open(B, S.url, "index.html", {
      width: 1280,
      time: new Date("2026-10-27T21:20:00+08:00"), // 週二晚間美股 21:30 開盤前 10 分鐘
      tick: true,
    });
    await p.waitForFunction(() => typeof liveNextOpenMs === "function", null, { timeout: 5000 });

    const twWake = await p.evaluate(() => ({ us: liveWatchingUs(), fut: liveWatchingFut(), ms: liveNextOpenMs() }));
    assert.equal(twWake.us, false);
    assert.equal(twWake.fut, false);
    assert.ok(twWake.ms > 10 * 3600e3, "純台股時應排到隔日 08:30 台股開盤");

    const usWake = await p.evaluate(() => {
      shot.src = "real";
      REAL.cur = { code: "NVDA", name: "NVIDIA", data: [{ d: "2026-10-26", o: 140, h: 145, l: 139, c: 144, v: 1000 }] };
      const before = Date.now(), r = { us: liveWatchingUs(), fut: liveWatchingFut(), ms: liveNextOpenMs() };
      return { ...r, before, after: Date.now() };
    });
    assert.equal(usWake.us, true);
    // 時鐘從 21:20 起照常往前走，高負載下開頁到這裡可能已過了 20 秒以上；
    // 所以不比固定的「580–600 秒」，改比「離 21:30 還剩多少」（取值前後的現在時間夾住）。
    const usOpenAt = Date.parse("2026-10-27T21:30:00+08:00");
    assert.ok(usWake.ms >= usOpenAt - usWake.after - 1 && usWake.ms <= usOpenAt - usWake.before + 1 && usWake.ms > 0 && usWake.ms <= 600e3, `監控美股時應喚醒於 21:30（約 10 分鐘後）：${JSON.stringify(usWake)}`);

    const futWake = await p.evaluate(() => {
      REAL.cur = { code: "TXF", name: "台指期近月", data: [{ d: "2026-10-27", o: 23000, h: 23100, l: 22950, c: 23050, v: 1000 }] };
      return { us: liveWatchingUs(), fut: liveWatchingFut(), ms: liveNextOpenMs() };
    });
    assert.equal(futWake.fut, true);
    assert.ok(futWake.ms > 10 * 3600e3, "監控 TXF 於 21:20 已在夜盤/收盤後，應取隔日日盤 08:45");

    await ctx.close();
    assert.deepEqual(errs, []);
  }

  // 2. watch.html follower pollFollowerMissing busy 與節流不重疊發送
  {
    const leaderCodes = Array.from({ length: 38 }, (_, i) => String(2301 + i));
    const ctx = await B.newContext({ viewport: { width: 1280, height: 1000 }, serviceWorkers: "block" });
    const errs = [];
    await ctx.addInitScript(codes => {
      try {
        localStorage.setItem("kline:watch:onbOff", "true");
        localStorage.setItem("kline:watch:groups", JSON.stringify([{ name: "L", list: codes }]));
      } catch {}
    }, leaderCodes);
    await mock(ctx);

    const waitUntil = async (fn, msg, ms = 5000) => {
      const t0 = Date.now();
      while (!fn()) { if (Date.now() - t0 > ms) assert.fail(msg); await new Promise(r => setTimeout(r, 25)); }
    };
    let holdFollower = false;
    let releaseFollower = null;
    let p2MissingHits = 0;
    let p2Ref = null;
    await ctx.route("**/api/quote**", async r => {
      const page = r.request().frame()?.page();
      const codes = (new URL(r.request().url()).searchParams.get("codes") || "").split(",").filter(Boolean);
      if (page === p2Ref && codes.includes("2454")) {
        p2MissingHits++;
        if (holdFollower) await new Promise(res => { releaseFollower = res; });
      }
      r.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          ok: true, source: "t", session: "open", today: "2026-10-27",
          quotes: codes.map(c => ({ code: c, name: "股" + c, price: 250, prev: 250, chg: 0, chgPct: 0, date: "2026-10-27", time: "10:20:00", market: "上市", bids: [], asks: [] })),
        }),
      });
    });

    const p1 = await ctx.newPage();
    p1.on("pageerror", e => errs.push(`p1 ${e.message}`));
    await p1.clock.install({ time: new Date("2026-10-27T10:00:00+08:00") });
    await p1.goto(`${S.url}/learner/watch.html`);
    await p1.waitForFunction(() => typeof pollElector !== "undefined" && pollElector.isLeader(), null, { timeout: 10000 });

    const p2 = await ctx.newPage();
    p2Ref = p2;
    p2.on("pageerror", e => errs.push(`p2 ${e.message}`));
    await p2.clock.install({ time: new Date("2026-10-27T10:00:00+08:00") });
    await p2.goto(`${S.url}/learner/watch.html`);
    await p2.waitForFunction(() => typeof pollElector !== "undefined" && pollElector.getRole() === "follower", null, { timeout: 5000 });

    await p2.evaluate(() => {
      W.groups = [{ name: "F", list: ["2454"] }];
      W.gi = 0;
      W.quotes.delete("2454");
      W.leaderPolledCodes = new Set(["T00", "O00"]);
      W.followMissingAt = 0;
    });

    // 屏障：同一頁在「被測呼叫」之後再發一個不含 2454 的請求並等它回來。
    // CDP 依發出順序通知攔截器，屏障回來時，前面若有請求就一定已被 p2MissingHits 記到；
    // 否則「呼叫後立刻檢查次數」會在請求尚未到達攔截器時假通過。
    const barrier = () => p2.evaluate(() => fetch("/api/quote?codes=BARRIER_ZZ").then(r => r.text()));
    const waitHits = n => waitUntil(() => p2MissingHits >= n, `p2MissingHits 應達 ${n}（實際 ${p2MissingHits}）`);

    // A. 飛行中不得並發：第 1 個請求被攔截器扣住（busy=true）
    holdFollower = true;
    await p2.evaluate(() => {
      pollFollowerMissing();
      pollFollowerMissing();
      pollFollowerMissing(true);
    });
    await p2.waitForFunction(() => W.followMissingBusy === true, null, { timeout: 5000 });
    await waitHits(1);
    await barrier();
    assert.equal(p2MissingHits, 1, "進行中（busy=true）時連叫不得並發第 2 次請求");

    // 即使飛行超過 15 秒（節流早已過期），也不得重疊發送：靠 busy 而非節流擋。
    // 頁面計時器要真的前進 16 秒（才抓得到「busy 被 setTimeout 解除」「請求逾時縮短後中止重送」這類改動）。
    // 但一次 runFor(16000) 會讓 p2 的 leader 租約（8 秒）在 p1 心跳送到前過期，p2 合法接手當 leader，
    // 改走 pollList 自己抓 2454，被誤算成補抓重複發送（高負載下約 1/17 紅燈）。
    // 所以分小段（每段 ≤5 秒＜租約）推進，每段前先等 p1 的心跳確實送達 p2（租約剛續過），推進前後都斷言 p2 仍是 follower。
    const nextHeartbeat = () => p2.evaluate(() => new Promise((res, rej) => {
      const ch = new BroadcastChannel("klinelab-watch-poll-v1"), mc = new MessageChannel();
      const to = setTimeout(() => { ch.close(); rej(new Error("20 秒內沒等到 p1 的心跳")); }, 20000);
      ch.onmessage = e => { if (e.data?.type !== "HEARTBEAT") return; clearTimeout(to); ch.close(); mc.port1.onmessage = () => res(); mc.port2.postMessage(0); };
    }));
    const assertFollowerBusy = async tag => {
      const st = await p2.evaluate(() => ({ role: pollElector.getRole(), busy: W.followMissingBusy }));
      assert.deepEqual(st, { role: "follower", busy: true }, `${tag}：p2 應仍是 follower 且請求仍在飛行`);
    };
    await assertFollowerBusy("快轉前");
    for (const step of [5000, 5000, 5000, 1000]) {
      await nextHeartbeat();
      await p2.clock.runFor(step);
      await assertFollowerBusy(`快轉 ${step}ms 後`);
      await p2.evaluate(() => { pollFollowerMissing(); });
      await barrier();
      assert.equal(p2MissingHits, 1, "飛行超過 15 秒仍不得並發第 2 次請求");
    }
    // 補充：把「上次送出時間」再往前挪，單獨驗證節流過期時只剩 busy 在擋
    await p2.evaluate(() => { W.followMissingAt = Date.now() - 16000; pollFollowerMissing(); });
    await barrier();
    assert.equal(p2MissingHits, 1, "節流過期、飛行中仍不得並發第 2 次請求");

    holdFollower = false;
    if (releaseFollower) releaseFollower();
    await p2.waitForFunction(() => W.followMissingBusy === false, null, { timeout: 5000 });

    // B. 節流從「送出那一刻」起算（followMissingAt），不是從完成起算：
    // 上面第 1 次送出已超過 16 秒，節流早已過期，所以此時再叫必須能送出第 2 次（正向）。
    await p2.evaluate(() => { pollFollowerMissing(); });
    await waitHits(2);
    await p2.waitForFunction(() => W.followMissingBusy === false, null, { timeout: 5000 });
    // 凍結頁面時間到「送出後 100ms」，之後的經過時間完全由測試決定，不受機器負載影響
    const sentAt = await p2.evaluate(() => W.followMissingAt);
    await p2.clock.setFixedTime(sentAt + 100);
    await barrier();
    const base = p2MissingHits;
    await p2.evaluate(() => { pollFollowerMissing(); });
    await barrier();
    assert.equal(p2MissingHits, base, "節流期間內（送出後 0.1 秒）不得重複發送");
    await p2.clock.setFixedTime(sentAt + 4900);
    await p2.evaluate(() => { pollFollowerMissing(); });
    await barrier();
    assert.equal(p2MissingHits, base, "節流期間內（距送出 4.9 秒）不得重複發送");

    // 正向：超過節流時間（距送出 5.1 秒）應可再送，且只送 1 次
    await p2.clock.setFixedTime(sentAt + 5100);
    await p2.evaluate(() => { pollFollowerMissing(); });
    await waitHits(base + 1);
    await p2.waitForFunction(() => W.followMissingBusy === false, null, { timeout: 5000 });
    await barrier();
    assert.equal(p2MissingHits, base + 1, "超過節流時間後應再送出 1 次");

    await ctx.close();
    assert.deepEqual(errs, []);
  }
});
