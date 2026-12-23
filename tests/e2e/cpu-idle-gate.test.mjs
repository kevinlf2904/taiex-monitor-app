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

// ===== #552 審查 P2 修正（P2-1 follower 補抓受閘門管控、P2-2 政策到期自動恢復、P2-3 停詢／預覽時 kick 不偷打）＋政策 5xx、#toTop 間距 =====
const reqCounter = (p, re = /\/api\//, skip = null) => { const st = { n: 0, urls: [] }; p.on("request", q => { if (re.test(q.url()) && !(skip && skip.test(q.url()))) { st.n++; st.urls.push(q.url()); } }); return st; };
// 不屬於本 PR 輪詢閘門的請求：/api/stocks 是看盤頁開頁載一次的股票清單；首頁市場中心（market-center.js，本 PR 不改）切回前景會重抓迷你走勢（spark）
const NOT_POLL = /\/api\/stocks(\?|$)|\/api\/intraday\?.*spark=1|\/api\/futures\?.*bars=spark/;
// 首頁內嵌的看盤框（#watchFrame）載入較晚時，它的開頁請求（報價、期貨、迷你走勢、行事曆）會落進之後才開始的計數而被算成「首頁」打的。
// 計數前先等：內嵌框載入完成（WATCH_READY）＋框內第一次輪詢完成（pollInitDone）＋這段期間所有 /api/ 請求都已結束。
// 都用事件與頁面狀態判斷，不靠加長固定等待，也不把框的請求從計數裡濾掉（切回前景後框若真的多打，仍要被抓到）。
async function embeddedWatchSettled(p) {
  const pending = new Set(), add = q => { if (/\/api\//.test(q.url())) pending.add(q); }, del = q => pending.delete(q);
  p.on("request", add); p.on("requestfinished", del); p.on("requestfailed", del);
  try {
    await p.waitForFunction(() => typeof WATCH_READY !== "undefined" && WATCH_READY === true, null, { timeout: 20000 });
    const f = await watchFrame(p);
    await f.waitForFunction(() => W.pollInitDone === true, null, { timeout: 20000 });
    for (const t0 = Date.now(); pending.size; await p.waitForTimeout(25)) if (Date.now() - t0 > 20000) assert.fail(`內嵌看盤框的請求遲遲未結束：${[...pending].map(q => q.url()).join(" ")}`);
  } finally { p.off("request", add); p.off("requestfinished", del); p.off("requestfailed", del); }
}
const policyRoute = (ctx, body, status = 200) => ctx.route("**/data/poll-policy.json", r => r.fulfill({ status, contentType: "application/json", body: typeof body === "string" ? body : JSON.stringify(body) }));

for (const width of [390, 1280]) {
  test(`P2-1 follower 有提醒（slow）＋有未覆蓋代號：補抓降為 ≥60 秒；閒置無提醒時完全不補抓 (${width}px)`, async () => {
    const { ctx, p, errs } = await open(B, S.url, "watch.html", { width, touch: width < 500, time: T0, tick: true });
    await countQuotes(ctx);
    await watchLive(p); // 第一頁當 leader
    const p2 = await ctx.newPage();
    p2.on("pageerror", e => errs.push(`p2 ${e.message}`));
    await p2.clock.setSystemTime(T0);
    await p2.goto(`${S.url}/learner/watch.html`);
    await p2.waitForFunction(() => typeof pollElector !== "undefined" && pollElector.getRole() === "follower", null, { timeout: 8000 });
    const miss = reqCounter(p2, /\/api\/quote\?.*2454/);
    await p2.evaluate(() => { W.alerts = { 2330: { up: 9999, dn: null, name: "台積電" } }; W.groups = [{ name: "F", list: ["2454"] }]; W.gi = 0; });
    await p2.clock.setSystemTime(new Date(T0.getTime() + IDLE_JUMP));
    assert.equal(await p2.evaluate(() => pollGuard.gate.check()), true);
    assert.equal(await p2.evaluate(() => pollGuard.state().mode), "slow");
    assert.equal(await p2.evaluate(() => pollFollowGap()), 60000, "slow 時補抓間隔跟閘門（60 秒）");
    // 上次補抓 10 秒前：舊行為（5 秒節流）會再打，現在要擋下（廣播進來與直接呼叫兩條路都要擋）
    await p2.evaluate(() => { W.leaderPolledCodes = new Set(["T00"]); W.followMissingAt = Date.now() - 10000; W.followMissingBusy = false; });
    await p2.evaluate(() => { applyPollBroadcast({ polledCodes: ["T00"], quotes: [] }); pollFollowerMissing(); });
    await p2.waitForTimeout(800);
    assert.equal(miss.n, 0, `slow 時 10 秒前才補抓過不可再打 /api/quote：${miss.urls.join(" ")}`);
    // 超過 60 秒才補抓一次
    await p2.evaluate(() => { W.followMissingAt = Date.now() - 61000; pollFollowerMissing(); });
    await p2.waitForFunction(() => W.followMissingBusy === false && Date.now() - W.followMissingAt < 5000, null, { timeout: 5000 });
    assert.equal(miss.n, 1, "超過 60 秒補抓一次");
    // follower 的低頻自抓計時器也用 60 秒
    assert.equal(await p2.evaluate(() => pollGuard.delay(30000)), 60000);
    // 規則取消：閒置無提醒 → 閘門 null，連強制補抓與排程都不做
    await p2.evaluate(() => { W.alerts = {}; W.irules = []; W.followMissingAt = 0; pollFollowerMissing(true); scheduleFollowerRefresh(); });
    await p2.waitForTimeout(800);
    assert.equal(await p2.evaluate(() => pollFollowGap()), null);
    assert.equal(miss.n, 1, "閒置無提醒的 follower 不可自己補抓");
    assert.equal(await p2.evaluate(() => W.followTimer), null, "閒置無提醒的 follower 不排自抓計時器");
    await p2.evaluate(() => pausePolling("test-end"));
    await p.evaluate(() => pausePolling("test-end"));
    await ctx.close();
    assert.deepEqual(errs, []);
  });

  test(`P2-2 停詢政策 until 到期後自動恢復輪詢、提示條收起 (${width}px)`, async () => {
    const { ctx, p, errs } = await open(B, S.url, "watch.html", { width, touch: width < 500, time: T0, tick: true, lazy: false });
    const q = await countQuotes(ctx);
    await policyRoute(ctx, { stop: true, until: "2026-10-27T02:10:00Z" }); // 台北 10:10
    await p.evaluate(() => { W.policyAt = 0; return pollPolicyLoad(); });
    await p.waitForFunction(() => W.pollMode === "policy" && W.timer == null, null, { timeout: 5000 });
    assert.equal((await barState(p))?.mode, "policy");
    const hits = q.hits;
    // 10:10 之前：30 秒檢查仍維持暫停
    await p.clock.setSystemTime(new Date("2026-10-27T10:09:30+08:00"));
    await p.evaluate(() => pollGuardTick());
    assert.equal(await p.evaluate(() => W.pollMode), "policy");
    // 過了 until：下一次 30 秒檢查就自動恢復（不必等 10 分鐘重讀政策）
    await p.clock.setSystemTime(new Date("2026-10-27T10:10:30+08:00"));
    await p.evaluate(() => { W.policyAt = Date.now(); pollGuardTick(); }); // 不重讀政策檔，只靠 until 到期
    await p.waitForFunction(() => W.pollMode === "live" && W.timer != null, null, { timeout: 5000 });
    assert.ok(q.hits > hits, "到期恢復時要立即補抓");
    assert.equal(await barState(p), null, "恢復後提示條收起");
    await p.evaluate(() => pausePolling("test-end"));
    await ctx.close();
    assert.deepEqual(errs, []);
  });

  test(`P2-3 政策暫停中切回前景（visibilitychange）、kick、剛當上 leader 都不打 /api/ (${width}px)`, async () => {
    const { ctx, p, errs } = await open(B, S.url, "watch.html", { width, touch: width < 500, time: T0, tick: true, lazy: false });
    await countQuotes(ctx);
    await policyRoute(ctx, { stop: true });
    await p.evaluate(() => { W.policyAt = 0; return pollPolicyLoad(); });
    await p.waitForFunction(() => W.pollMode === "policy" && W.timer == null, null, { timeout: 5000 });
    await p.waitForTimeout(500);
    const api = reqCounter(p, /\/api\//, NOT_POLL);
    await p.evaluate(() => { Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" }); document.dispatchEvent(new Event("visibilitychange")); });
    await p.evaluate(() => { Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" }); document.dispatchEvent(new Event("visibilitychange")); });
    await p.evaluate(() => { kick(); dispatchEvent(new Event("online")); });
    await p.waitForTimeout(2500); // 選舉（約 0.3–1 秒）結束後也不可補打
    assert.equal(api.n, 0, `政策暫停中不可打 /api/：${api.urls.join(" ")}`);
    assert.equal(await p.evaluate(() => W.timer), null);
    assert.notEqual(await p.evaluate(() => pollElector.getRole()), "leader", "暫停中不參加 leader 選舉");
    // 手動「更新一次」（force）照常抓一次
    await p.click("#pollHoldBar .poll-hold-b");
    await p.waitForTimeout(1500);
    assert.ok(api.n >= 1, "「更新一次」仍可手動抓");
    assert.equal(await p.evaluate(() => W.pollMode), "policy");
    await ctx.close();
    assert.deepEqual(errs, []);
  });

  test(`政策檔 5xx 保留生效中的 stop；404 才清掉並自動恢復；首頁政策暫停切回前景不打 /api/ (${width}px)`, async () => {
    const { ctx, p, errs } = await open(B, S.url, "index.html", { width, touch: width < 500, time: T0, tick: true });
    await countQuotes(ctx);
    await p.evaluate(() => { LIVE.off = false; LIVE.fails = 0; liveKick(); });
    await p.waitForFunction(() => liveElector.isLeader() && LIVE.timer != null, null, { timeout: 8000 });
    await policyRoute(ctx, { stop: true });
    await p.evaluate(() => { LIVE.policyAt = 0; return livePolicyLoad(); });
    await p.waitForFunction(() => LIVE.mode === "policy" && LIVE.timer == null, null, { timeout: 5000 });
    // 5xx：暫時錯誤，保留 stop
    await ctx.unroute("**/data/poll-policy.json");
    await policyRoute(ctx, "err", 503);
    await p.evaluate(() => { LIVE.policyAt = 0; return livePolicyLoad(); });
    assert.equal(await p.evaluate(() => liveGuard.state().mode), "policy", "5xx 不可把生效中的 stop 清掉");
    assert.equal(await p.evaluate(() => LIVE.mode), "policy");
    // 首頁政策暫停中切回前景、liveKick 不打 /api/（先等內嵌看盤框的開頁請求結束，才開始計數）
    await embeddedWatchSettled(p);
    const api = reqCounter(p, /\/api\//, NOT_POLL);
    await p.evaluate(() => { Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" }); document.dispatchEvent(new Event("visibilitychange")); liveKick(); });
    await p.waitForTimeout(2500);
    assert.equal(api.n, 0, `首頁政策暫停中不可打 /api/：${api.urls.join(" ")}`);
    // 404（沒有政策檔）：清掉政策並自動恢復
    await ctx.unroute("**/data/poll-policy.json");
    await policyRoute(ctx, "nf", 404);
    await p.evaluate(() => { LIVE.policyAt = 0; return livePolicyLoad(); });
    await p.waitForFunction(() => LIVE.mode === "live" && LIVE.timer != null, null, { timeout: 8000 });
    await p.evaluate(() => { livePause("test-end"); LIVE.off = true; });
    await ctx.close();
    assert.deepEqual(errs, []);
  });
}

test("390 手機：長頁捲動出現「回到最上面」時，提示條不與 #toTop、AI 助手重疊", async () => {
  const { ctx, p, errs } = await open(B, S.url, "index.html#learn", { width: 390, touch: true, time: T0, tick: true });
  await p.setViewportSize({ width: 390, height: 844 });
  await countQuotes(ctx);
  await p.evaluate(() => { LIVE.off = false; liveKick(); });
  await p.waitForFunction(() => liveElector.isLeader(), null, { timeout: 8000 });
  await p.evaluate(() => scrollTo(0, 3000));
  await p.waitForFunction(() => { const b = document.getElementById("toTop"); return b && !b.hidden; }, null, { timeout: 5000 });
  await p.waitForTimeout(1000); // 滑動後懸浮按鈕恢復顯示
  await p.clock.setSystemTime(new Date(T0.getTime() + IDLE_JUMP));
  await p.evaluate(() => liveGuard.gate.check());
  const r = await p.evaluate(() => { const box = id => { const e = document.getElementById(id); if (!e) return null; const x = e.getBoundingClientRect(); return { l: x.left, r: x.right, t: x.top, b: x.bottom }; }; return { bar: box("pollHoldBar"), top: box("toTop"), chat: box("chatFab") }; });
  assert.ok(r.bar && r.top, JSON.stringify(r));
  const hit = (a, b) => a && b && a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
  assert.equal(hit(r.bar, r.top), false, `提示條與 #toTop 重疊：${JSON.stringify(r)}`);
  assert.equal(hit(r.bar, r.chat), false, `提示條與 AI 助手重疊：${JSON.stringify(r)}`);
  assert.ok(r.bar.b <= 844, "提示條在畫面內");
  await p.screenshot({ path: process.env.KL_SHOT_DIR ? `${process.env.KL_SHOT_DIR}/totop-390.png` : undefined }).catch(() => {});
  await p.evaluate(() => { livePause("test-end"); LIVE.off = true; });
  await ctx.close();
  assert.deepEqual(errs, []);
});

// 預覽網址：用不在白名單的主機名稱（解析到本機測試伺服器）開頁，開頁抓一次後不輪詢；切回前景、kick 都不打 /api/（#552 P2-3）
const PREVIEW_HOST = "preview.klinelab.example";
for (const width of [390, 1280]) test(`P2-3 預覽網址：開頁只抓一次、不參加 leader；切回前景／kick 不打 /api/ (${width}px)`, async () => {
  const PB = await (await chromium()).launch({ args: [`--host-resolver-rules=MAP ${PREVIEW_HOST} 127.0.0.1`] });
  try {
    const base = S.url.replace("localhost", PREVIEW_HOST);
    const { ctx, p, errs } = await open(PB, base, "watch.html", { width, touch: width < 500, time: T0, tick: true, lazy: false });
    await countQuotes(ctx);
    assert.equal(await p.evaluate(() => location.hostname), PREVIEW_HOST);
    assert.equal(await p.evaluate(() => pollGuard.liveOk), false);
    await p.waitForFunction(() => W.pollMode === "preview" && W.timer == null, null, { timeout: 8000 });
    assert.ok(await p.evaluate(() => W.quotes.size > 0), "預覽網址開頁仍抓一次報價（畫面有資料）");
    assert.notEqual(await p.evaluate(() => pollElector.getRole()), "leader");
    const bar = await barState(p);
    assert.equal(bar?.mode, "preview");
    assert.equal(bar.btn, "更新一次");
    assertBarInView(bar, width);
    await p.waitForTimeout(500);
    const api = reqCounter(p, /\/api\//, NOT_POLL);
    await p.evaluate(() => { Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" }); document.dispatchEvent(new Event("visibilitychange")); });
    await p.evaluate(() => { Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" }); document.dispatchEvent(new Event("visibilitychange")); });
    await p.evaluate(() => { kick(); dispatchEvent(new Event("online")); });
    await p.waitForTimeout(2500);
    assert.equal(api.n, 0, `預覽網址切回前景不可打 /api/：${api.urls.join(" ")}`);
    assert.equal(await p.evaluate(() => W.timer), null);
    await ctx.close();
    assert.deepEqual(errs, []);
  } finally { await PB.close(); }
});
// ===== #552 P2-1：政策暫停／預覽網址＋已閒置時，點一次「更新一次」要恰好抓 1 輪，之後仍不自動輪詢；一般閒置喚醒也只抓 1 輪 =====
// 點一次提示條按鈕，回傳這段時間打出的 /api/quote 網址（top：最上層頁面；sub：嵌入的 iframe）
async function clickOnce(p, { settle = 1500 } = {}) {
  await p.waitForTimeout(500);
  const got = { top: [], sub: [] }, on = r => { if (/\/api\/quote(\?|$)/.test(r.url())) got[r.frame() === p.mainFrame() ? "top" : "sub"].push(r.url()); };
  p.on("request", on);
  await p.click("#pollHoldBar .poll-hold-b");
  await p.waitForTimeout(settle);
  p.off("request", on);
  return got;
}
// 看盤頁一輪更新＝清單 1 次（pollList，含 T00）＋有開個股明細時再加明細 1 次（1280 桌面版有）；同一網址不可重複打
function assertOneWatchRound(urls, msg) {
  assert.equal(urls.filter(u => /codes=T00(,|%2C)O00/.test(u)).length, 1, `${msg}：清單要恰好抓 1 次：${urls.join(" ")}`);
  assert.equal(new Set(urls).size, urls.length, `${msg}：不可重複抓：${urls.join(" ")}`);
}
async function assertStillHeld(p, q, expr, mode) {
  const after = q.hits;
  await p.waitForTimeout(6000);
  assert.equal(q.hits, after, `${mode} 中點過「更新一次」後不可恢復自動輪詢`);
  assert.deepEqual(await p.evaluate(expr), { mode, timer: null });
}
const watchHeld = () => ({ mode: W.pollMode, timer: W.timer });
const indexHeld = () => ({ mode: LIVE.mode, timer: LIVE.timer });

for (const width of [390, 1280]) {
  test(`P2-1 看盤頁政策暫停＋閒置：「更新一次」恰好抓 1 輪，之後仍暫停 (${width}px)`, async () => {
    const { ctx, p, errs } = await open(B, S.url, "watch.html", { width, touch: width < 500, time: T0, tick: true, lazy: false });
    const q = await countQuotes(ctx);
    await watchLive(p);
    await policyRoute(ctx, { stop: true });
    await p.evaluate(() => { W.policyAt = 0; return pollPolicyLoad(); });
    await p.waitForFunction(() => W.pollMode === "policy" && W.timer == null, null, { timeout: 5000 });
    await p.clock.setSystemTime(new Date(T0.getTime() + IDLE_JUMP));
    assert.equal(await p.evaluate(() => pollGuard.gate.check()), true);
    assert.deepEqual(await p.evaluate(() => ({ idle: pollGuard.gate.isIdle(), mode: pollGuard.state().mode })), { idle: true, mode: "policy" });
    assert.equal((await barState(p))?.mode, "policy");
    assertOneWatchRound((await clickOnce(p)).top, "政策暫停＋閒置：第一次點「更新一次」");
    await assertStillHeld(p, q, watchHeld, "policy");
    await ctx.close();
    assert.deepEqual(errs, []);
  });

  test(`P2-1 看盤頁一般閒置：「恢復輪詢」只補抓 1 輪（不重複抓） (${width}px)`, async () => {
    const { ctx, p, errs } = await open(B, S.url, "watch.html", { width, touch: width < 500, time: T0, tick: true, lazy: false });
    await countQuotes(ctx);
    await watchLive(p);
    await p.clock.setSystemTime(new Date(T0.getTime() + IDLE_JUMP));
    assert.equal(await p.evaluate(() => pollGuard.gate.check()), true);
    assert.equal((await barState(p))?.mode, "idle");
    assertOneWatchRound((await clickOnce(p, { settle: 1000 })).top, "一般閒置按「恢復輪詢」"); // 正常輪詢間隔遠大於 1 秒，這段時間只會有喚醒那一輪
    await p.waitForFunction(() => W.pollMode === "live" && W.timer != null, null, { timeout: 5000 });
    await p.evaluate(() => pausePolling("test-end"));
    await ctx.close();
    assert.deepEqual(errs, []);
  });

  test(`P2-1 首頁政策暫停＋閒置：「更新一次」恰好抓 1 次，之後仍暫停 (${width}px)`, async () => {
    const { ctx, p, errs } = await open(B, S.url, "index.html", { width, touch: width < 500, time: T0, tick: true });
    const q = await countQuotes(ctx);
    await p.evaluate(() => { LIVE.off = false; LIVE.fails = 0; liveKick(); });
    await p.waitForFunction(() => liveElector.isLeader() && LIVE.timer != null, null, { timeout: 8000 });
    await policyRoute(ctx, { stop: true });
    await p.evaluate(() => { LIVE.policyAt = 0; return livePolicyLoad(); });
    await p.waitForFunction(() => LIVE.mode === "policy" && LIVE.timer == null, null, { timeout: 5000 });
    const f = await watchFrame(p); // 嵌入的看盤頁實際上也讀同一份政策檔；它與首頁共用提示條，按鈕會各叫一次自己的 onResume
    await f.evaluate(() => { W.policyAt = 0; return pollPolicyLoad(); });
    await f.waitForFunction(() => W.pollMode === "policy" && W.timer == null, null, { timeout: 5000 });
    await p.clock.setSystemTime(new Date(T0.getTime() + IDLE_JUMP));
    assert.equal(await p.evaluate(() => liveGuard.gate.check()), true);
    assert.equal(await f.evaluate(() => pollGuard.gate.check()), true);
    assert.deepEqual(await p.evaluate(() => ({ idle: liveGuard.gate.isIdle(), mode: liveGuard.state().mode })), { idle: true, mode: "policy" });
    assert.equal((await barState(p))?.mode, "policy");
    const got = await clickOnce(p);
    assert.equal(got.top.length, 1, `首頁政策暫停＋閒置：第一次點「更新一次」首頁要恰好抓 1 次：${got.top.join(" ")}`);
    assertOneWatchRound(got.sub, "同一次點擊，嵌入的看盤頁（也在政策暫停）");
    await assertStillHeld(p, q, indexHeld, "policy");
    assert.deepEqual(await f.evaluate(watchHeld), { mode: "policy", timer: null });
    await p.evaluate(() => { livePause("test-end"); LIVE.off = true; });
    await ctx.close();
    assert.deepEqual(errs, []);
  });

  test(`P2-1 預覽網址＋閒置：看盤頁與首頁「更新一次」各恰好抓 1 輪，之後仍不輪詢 (${width}px)`, async () => {
    const PB = await (await chromium()).launch({ args: [`--host-resolver-rules=MAP ${PREVIEW_HOST} 127.0.0.1`] });
    try {
      const base = S.url.replace("localhost", PREVIEW_HOST);
      { // 看盤頁
        const { ctx, p, errs } = await open(PB, base, "watch.html", { width, touch: width < 500, time: T0, tick: true, lazy: false });
        const q = await countQuotes(ctx);
        await p.waitForFunction(() => W.pollMode === "preview" && W.timer == null, null, { timeout: 8000 });
        await p.clock.setSystemTime(new Date(T0.getTime() + IDLE_JUMP));
        assert.equal(await p.evaluate(() => pollGuard.gate.check()), true);
        assert.deepEqual(await p.evaluate(() => ({ idle: pollGuard.gate.isIdle(), mode: pollGuard.state().mode })), { idle: true, mode: "preview" });
        assert.equal((await barState(p))?.mode, "preview");
        assertOneWatchRound((await clickOnce(p)).top, "預覽網址＋閒置（看盤頁）：第一次點「更新一次」");
        await assertStillHeld(p, q, watchHeld, "preview");
        await ctx.close();
        assert.deepEqual(errs, []);
      }
      { // 首頁（嵌入的看盤頁同為預覽網址）
        const { ctx, p, errs } = await open(PB, base, "index.html", { width, touch: width < 500, time: T0, tick: true });
        const q = await countQuotes(ctx);
        await p.evaluate(() => { LIVE.off = false; LIVE.fails = 0; });
        await p.waitForFunction(() => liveGuard.liveOk === false && liveGuard.state().mode === "preview", null, { timeout: 8000 });
        await p.clock.setSystemTime(new Date(T0.getTime() + IDLE_JUMP));
        assert.equal(await p.evaluate(() => liveGuard.gate.check()), true);
        assert.equal(await p.evaluate(() => liveGuard.gate.isIdle()), true);
        await p.waitForFunction(() => LIVE.mode === "preview" && LIVE.timer == null, null, { timeout: 5000 });
        assert.equal((await barState(p))?.mode, "preview");
        const got = await clickOnce(p);
        assert.equal(got.top.length, 1, `預覽網址＋閒置（首頁）：第一次點「更新一次」首頁要恰好抓 1 次：${got.top.join(" ")}`);
        if (got.sub.length) assertOneWatchRound(got.sub, "同一次點擊，嵌入的看盤頁（預覽網址）");
        await assertStillHeld(p, q, indexHeld, "preview");
        await p.evaluate(() => { livePause("test-end"); LIVE.off = true; });
        await ctx.close();
        assert.deepEqual(errs, []);
      }
    } finally { await PB.close(); }
  });
}
