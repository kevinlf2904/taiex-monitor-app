// CPU 止血 P0-C（閒置閘門接線）E2E（390px 手機＋1280px 桌面），都用假資料與固定盤中時間：
// 1. 看盤頁閒置 15 分鐘且沒有提醒／監控 → 真停輪詢（不排計時器、讓出 leader）、顯示提示條；按「恢復輪詢」立即恢復，醒來後不會馬上又閒置（#543 P3-1）
// 2. 有到價提醒時閒置只降成每 60 秒一次，不完全停（Owner 拍板）
// 3. 遠端停詢政策 stop → 停止自動輪詢並顯示提示條，「更新一次」只抓一次
// 4. 首頁頂部加權指數閒置停詢；按鍵等操作立即恢復；嵌入的看盤 iframe 與首頁共用操作時間與同一條提示條
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, noHOverflow, watchFrame } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

const T0 = new Date("2026-10-27T10:00:00+08:00"); // 週二盤中
const IDLE_JUMP = 16 * 60e3;

async function countQuotes(ctx) {
  const st = { hits: 0 };
  await ctx.route("**/api/quote**", r => {
    st.hits++;
    const codes = (new URL(r.request().url()).searchParams.get("codes") || "").split(",").filter(Boolean);
    r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, source: "t", session: "open", today: "2026-10-27",
      quotes: codes.map(c => ({ code: c, name: "股" + c, price: 200 + st.hits, prev: 200, open: 200, high: 205, low: 199, vol: 1000, chg: 1, chgPct: 0.5, date: "2026-10-27", time: "10:00:05", market: "上市", bids: [], asks: [] })) }) });
  });
  return st;
}
const barState = (t) => t.evaluate(() => { const b = document.getElementById("pollHoldBar"); if (!b || b.hidden || getComputedStyle(b).display === "none") return null; const r = b.getBoundingClientRect(); return { mode: b.dataset.mode, text: b.querySelector(".poll-hold-t").textContent, btn: b.querySelector(".poll-hold-b").textContent, left: r.left, right: r.right, top: r.top, bottom: r.bottom, vw: innerWidth, vh: innerHeight }; });
function assertBarInView(bar, width) {
  assert.ok(bar.left >= 0 && bar.right <= Math.min(width, bar.vw) + 0.5, `提示條不可超出畫面寬度：${JSON.stringify(bar)}`);
  assert.ok(bar.top >= 0 && bar.bottom <= bar.vh + 0.5, `提示條要在畫面內：${JSON.stringify(bar)}`);
}
async function watchLive(p) {
  await p.waitForFunction(() => typeof pollElector !== "undefined" && pollElector.isLeader(), null, { timeout: 5000 });
  await p.evaluate(() => kick());
  await p.waitForFunction(() => W.pollMode === "live" && W.timer != null, null, { timeout: 5000 });
}

for (const width of [390, 1280]) {
  test(`P0-C 看盤頁閒置 15 分鐘無提醒：停止輪詢＋提示條，恢復輪詢後不會馬上又閒置 (${width}px)`, async () => {
    const { ctx, p, errs } = await open(B, S.url, "watch.html", { width, touch: width < 500, time: T0, tick: true });
    const q = await countQuotes(ctx);
    await watchLive(p);
    assert.equal(await p.evaluate(() => pollGuard.state().mode), "live");
    assert.equal(await barState(p), null, "正常輪詢時不顯示提示條");

    await p.clock.setSystemTime(new Date(T0.getTime() + IDLE_JUMP));
    assert.equal(await p.evaluate(() => pollGuard.gate.check()), true, "16 分鐘沒操作應判定閒置");
    const st = await p.evaluate(() => ({ mode: W.pollMode, timer: W.timer, mon: W.monTimer, follow: W.followTimer, role: pollElector.getRole() }));
    assert.deepEqual(st, { mode: "idle", timer: null, mon: null, follow: null, role: "idle" }, "閒置無提醒要真停：清計時器、讓出 leader");
    const bar = await barState(p);
    assert.equal(bar?.mode, "idle");
    assert.match(bar.text, /閒置超過 15 分鐘/);
    assert.equal(bar.btn, "恢復輪詢");
    assertBarInView(bar, width);
    assert.ok(await noHOverflow(p), "提示條不可造成水平溢出");

    const hits = q.hits;
    await p.waitForTimeout(6500);
    assert.equal(q.hits, hits, "閒置停止後 6.5 秒內不可再打 /api/quote");

    await p.click("#pollHoldBar .poll-hold-b");
    await p.waitForFunction(() => W.pollMode === "live" && W.timer != null, null, { timeout: 5000 });
    assert.ok(q.hits > hits, "恢復輪詢要立即補抓一次");
    assert.equal(await barState(p), null, "恢復後提示條收起");
    // P3-1：醒來後下一次 30 秒檢查不可立刻又判閒置
    await p.clock.setSystemTime(new Date(T0.getTime() + IDLE_JUMP + 30e3));
    assert.equal(await p.evaluate(() => pollGuard.gate.check()), false);
    assert.equal(await p.evaluate(() => pollGuard.gate.isIdle()), false);

    // 閒置後切到背景再回前景，也算一次操作並恢復
    await p.clock.setSystemTime(new Date(T0.getTime() + 2 * IDLE_JUMP + 60e3));
    assert.equal(await p.evaluate(() => pollGuard.gate.check()), true);
    await p.evaluate(() => { Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" }); document.dispatchEvent(new Event("visibilitychange")); });
    await p.waitForFunction(() => W.pollMode === "live" && W.timer != null, null, { timeout: 5000 });

    await p.evaluate(() => pausePolling("test-end"));
    await ctx.close();
    assert.deepEqual(errs, []);
  });

  test(`P0-C 看盤頁有到價提醒：閒置只降成每 60 秒，不完全停 (${width}px)`, async () => {
    const { ctx, p, errs } = await open(B, S.url, "watch.html", { width, touch: width < 500, time: T0, tick: true });
    await countQuotes(ctx);
    await p.evaluate(() => { W.alerts = { 2330: { up: 9999, dn: null, name: "台積電" } }; });
    await watchLive(p);
    await p.clock.setSystemTime(new Date(T0.getTime() + IDLE_JUMP));
    await p.evaluate(() => { pollGuard.gate.check(); });
    await p.evaluate(() => schedule()); // 下一輪排程
    const st = await p.evaluate(() => ({ mode: W.pollMode, timer: W.timer != null, role: pollElector.getRole(), delay: pollGuard.delay(5000) }));
    assert.deepEqual(st, { mode: "slow", timer: true, role: "leader", delay: 60000 }, "有提醒的閒置分頁要維持 60 秒低頻");
    const bar = await barState(p);
    assert.equal(bar?.mode, "slow");
    assert.match(bar.text, /60 秒/);
    assert.equal(bar.btn, "恢復即時");
    assertBarInView(bar, width);
    assert.ok(await noHOverflow(p));
    // 規則全部取消後，閒置就停
    await p.evaluate(() => { W.alerts = {}; W.irules = []; schedule(); });
    assert.equal(await p.evaluate(() => W.pollMode), "idle");
    assert.equal(await p.evaluate(() => W.timer), null);
    // 操作（按鍵）立即恢復
    await p.keyboard.press("Shift");
    await p.waitForFunction(() => W.pollMode === "live" && W.timer != null, null, { timeout: 5000 });
    await p.evaluate(() => pausePolling("test-end"));
    await ctx.close();
    assert.deepEqual(errs, []);
  });

  test(`P0-C 遠端停詢政策 stop：停止自動輪詢、提示條「更新一次」只抓一次 (${width}px)`, async () => {
    const { ctx, p, errs } = await open(B, S.url, "watch.html", { width, touch: width < 500, time: T0, tick: true, lazy: false });
    const q = await countQuotes(ctx);
    await ctx.route("**/data/poll-policy.json", r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ stop: true, until: "2026-10-27T05:00:00Z" }) }));
    await p.evaluate(() => { W.policyAt = 0; return pollPolicyLoad(); });
    await p.waitForFunction(() => W.pollMode === "policy" && W.timer == null, null, { timeout: 5000 });
    const bar = await barState(p);
    assert.equal(bar?.mode, "policy");
    assert.equal(bar.text, "網站暫停自動更新報價（到 10-27 13:00）。");
    assert.equal(bar.btn, "更新一次");
    assertBarInView(bar, width);
    const hits = q.hits;
    await p.click("#pollHoldBar .poll-hold-b");
    await p.waitForTimeout(1500);
    assert.ok(q.hits > hits, "「更新一次」要抓一次");
    const afterOnce = q.hits;
    await p.waitForTimeout(6000);
    assert.equal(q.hits, afterOnce, "政策暫停中不可恢復自動輪詢");
    assert.equal(await p.evaluate(() => W.pollMode), "policy");
    await ctx.close();
    assert.deepEqual(errs, []);
  });

  test(`P0-C 首頁頂部加權指數閒置停詢；嵌入看盤頁共用操作時間與同一條提示條 (${width}px)`, async () => {
    const { ctx, p, errs } = await open(B, S.url, "index.html#watch/list", { width, touch: width < 500, time: T0, tick: true });
    await countQuotes(ctx);
    const f = await watchFrame(p);
    await p.evaluate(() => { LIVE.off = false; LIVE.fails = 0; liveKick(); });
    await p.waitForFunction(() => liveElector.isLeader() && LIVE.timer != null, null, { timeout: 8000 });
    await f.waitForFunction(() => typeof pollElector !== "undefined" && pollElector.isLeader(), null, { timeout: 8000 });
    await f.evaluate(() => kick());
    await f.waitForFunction(() => W.pollMode === "live" && W.timer != null, null, { timeout: 5000 });

    await p.clock.setSystemTime(new Date(T0.getTime() + IDLE_JUMP));
    assert.equal(await p.evaluate(() => liveGuard.gate.check()), true);
    assert.equal(await f.evaluate(() => pollGuard.gate.check()), true);
    assert.deepEqual(await p.evaluate(() => ({ mode: LIVE.mode, timer: LIVE.timer, role: liveElector.getRole() })), { mode: "idle", timer: null, role: "idle" });
    assert.equal(await f.evaluate(() => W.pollMode), "idle");
    assert.equal(await p.evaluate(() => document.querySelectorAll("#pollHoldBar").length), 1, "首頁與看盤 iframe 共用一條提示條");
    assert.equal(await f.evaluate(() => document.getElementById("pollHoldBar")), null, "iframe 內不另外放提示條");
    const bar = await barState(p);
    assert.equal(bar?.mode, "idle");
    assertBarInView(bar, width);
    assert.ok(await noHOverflow(p));

    // 在看盤 iframe 裡操作 → 首頁也一起醒（共用操作時間）
    await f.evaluate(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift", bubbles: true })));
    await p.waitForFunction(() => LIVE.mode === "live" && LIVE.timer != null, null, { timeout: 5000 });
    await f.waitForFunction(() => W.pollMode === "live" && W.timer != null, null, { timeout: 5000 });
    assert.equal(await barState(p), null);

    await p.evaluate(() => { livePause("test-end"); LIVE.off = true; });
    await f.evaluate(() => pausePolling("test-end"));
    await ctx.close();
    assert.deepEqual(errs, []);
  });
}
