// 稽核修正 A 批（Gemini Spark／Antigravity 報告查證後）：資金雷達空資料、盤前資料標示、快捷選單焦點、圖表讀螢幕說明、
// 搜尋清除鈕、離線提示可關、雲端同步入口、圖表實驗室資料來源標示、課後去實驗室、存股 A／B 相同時的說明
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

test("資金雷達：載完卻沒有任何交易日資料時，說找不到並給「重新載入」，不會一直顯示載入中", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 390, touch: true });
  await ctx.route("**/api/daily?date=**", r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, empty: true, rows: [] }) }));
  await p.evaluate(() => { W.mf.days = []; W.mf.tried = new Set(); W.mf.model = null; W.mf.err = null; W.mf.loading = false; setLt("money"); });
  await p.waitForFunction(() => /找不到最近交易日的法人資料/.test(document.querySelector("#lx")?.textContent || ""), null, { timeout: 15000 });
  assert.ok(await p.$('#lx [data-gx="mfRefresh"]'), "有重新載入鈕");
  await p.evaluate(() => { W.mf.err = "HTTP 500"; renderList(); });
  assert.match(await p.textContent("#lx"), /法人資料載入失敗：HTTP 500/);
  assert.ok(await p.$('#lx [data-gx="mfRefresh"]'), "失敗時也有重新載入鈕");
  await ctx.close(); assert.deepEqual(errs, []);
});

test("盤前：加權是前一交易日收盤時標示「前一交易日收盤」，更舊才是「過期資料」", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 1280 });
  const r = await p.evaluate(() => { const tx = d => ({ market: { taiex: { price: 23000, close: 23000, high: 23100, low: 22900, chgPct: 0.5, date: d, source: "twse" } }, session: "pre", tradeDate: "2026-10-27", now: Date.parse("2026-10-27T08:00:00+08:00") });
    const a = evaluateDataStatus(tx("2026-10-26")), b = evaluateDataStatus(tx("2026-10-21")), h = evaluateDataStatus({ ...tx("2026-10-23"), tradeDate: "2026-10-27", holidays: [{ date: "2026-10-26" }] });
    return [a.dataStatusLabel, a.dataStatus, b.dataStatusLabel, h.dataStatusLabel]; });
  assert.deepEqual(r, ["前一交易日收盤", "stale", "過期資料", "前一交易日收盤"]);
  await ctx.close(); assert.deepEqual(errs, []);
});

test("快捷選單：Tab 只在選單裡繞，Esc 關掉後焦點回到「選單」按鈕；選單有備份與雲端同步入口", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 1280 });
  await p.focus("#menuBtn"); await p.keyboard.press("Enter"); await p.waitForSelector("#sheet:not([hidden])");
  const inSheet = () => p.evaluate(() => $("#sheet").contains(document.activeElement));
  await p.keyboard.press("Shift+Tab"); assert.equal(await inSheet(), true, "從第一個往回到最後一個");
  for (let i = 0; i < 25; i++) { await p.keyboard.press("Tab"); assert.equal(await inSheet(), true, "Tab 第 " + (i + 1) + " 次還在選單裡"); }
  await p.keyboard.press("Escape");
  assert.equal(await p.evaluate(() => document.activeElement?.id), "menuBtn");
  await p.click("#menuBtn"); await p.click('#sheet [data-m="sync"]');
  assert.deepEqual(await p.evaluate(() => [W.lt, W.tv, $("#sheet").hidden]), ["tools", "sync", true]);
  await ctx.close(); assert.deepEqual(errs, []);
});

test("個股圖表：分時圖與 K 線圖的讀螢幕說明含股票名稱", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 1280 });
  await p.evaluate(() => select("2330")); await p.waitForTimeout(1200);
  const ts = await p.getAttribute("#tsCanvas", "aria-label"); assert.match(ts, /當日分時走勢/); assert.ok(ts.includes(await p.evaluate(() => nameOf("2330"))), ts);
  await p.evaluate(() => setDtab?.("tech")); await p.waitForTimeout(1200);
  const k = await p.evaluate(() => document.querySelector("#kChart canvas[aria-label]")?.getAttribute("aria-label"));
  assert.match(k, /2330.*K線圖|K線圖/); assert.ok(k.includes(await p.evaluate(() => nameOf("2330"))), k);
  await ctx.close(); assert.deepEqual(errs, []);
});

test("搜尋：有字才出現清除鈕，按了清空並留在輸入框", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 390, touch: true });
  await p.evaluate(() => gsOpen()); await p.waitForSelector("#gsearch:not([hidden])");
  assert.equal(await p.isVisible("#gsClear"), false);
  await p.fill("#gsInput", "台積"); assert.equal(await p.isVisible("#gsClear"), true);
  const box = await p.$eval("#gsClear", b => { const r = b.getBoundingClientRect(); return [r.width, r.height]; }); assert.ok(box[0] >= 36 && box[1] >= 36, "清除鈕夠大：" + box);
  await p.click("#gsClear");
  assert.deepEqual(await p.evaluate(() => [$("#gsInput").value, document.activeElement?.id, $("#gsClear").hidden]), ["", "gsInput", true]);
  await ctx.close(); assert.deepEqual(errs, []);
});

test("離線提示：可以按 × 關掉，這次離線期間不再跳出；連回網路後下次離線會再提示", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 390, touch: true });
  await ctx.setOffline(true); await p.waitForSelector("#netBar", { timeout: 6000 });
  await p.click('#netBar button[aria-label="關閉離線提示"]'); assert.equal(await p.$("#netBar"), null);
  await p.evaluate(() => dispatchEvent(new Event("offline"))); await p.waitForTimeout(3500); assert.equal(await p.$("#netBar"), null, "關掉後同一段離線不再跳");
  await ctx.setOffline(false); await p.waitForTimeout(300);
  await ctx.setOffline(true); await p.waitForSelector("#netBar", { timeout: 6000 });
  await ctx.setOffline(false); await ctx.close(); assert.deepEqual(errs, []);
});

test("K線學堂：圖表實驗室的圖上方標出模擬或真實資料；每課最後有「去圖表實驗室試試」", async () => {
  const { ctx, p, errs } = await open(B, S.url, "index.html", { width: 390, touch: true });
  await p.evaluate(() => goTab("lab")); await p.waitForSelector("#view-lab:not([hidden])");
  assert.match(await p.textContent("#labSrcNote"), /模擬走勢（電腦隨機產生，不是真實股價）/);
  const order = await p.evaluate(() => !!($("#labSrcNote").compareDocumentPosition($("#labChart")) & Node.DOCUMENT_POSITION_FOLLOWING)); assert.equal(order, true);
  await p.evaluate(() => goTab("learn")); await p.waitForSelector("#view-learn:not([hidden])");
  await p.click("#lessonLab"); await p.waitForSelector("#view-lab:not([hidden])");
  await ctx.close(); assert.deepEqual(errs, []);
});

test("存股：A 和 B 的假設年化都一樣時，畫面說明為什麼結果相同；改了衛星年化就不顯示", async () => {
  const { ctx, p, errs } = await open(B, S.url, "savings.html", { width: 390, touch: true }); await p.waitForTimeout(500);
  assert.match(await p.textContent("#ledger-lead"), /A 和 B 結果一樣，是因為.*假設年化都是 8%/);
  await p.evaluate(() => { const a = ASSETS.find(x => x.id === G.sat); a.r = 12; renderAll(); });
  assert.equal(await p.$("#sav-same"), null);
  await ctx.close(); assert.deepEqual(errs.filter(e => !/Failed to load resource/.test(e)), []);
});

// #9 PR-B3-1：「有新版本」#updBar、「離線中」#netBar、輪詢暫停 #pollHoldBar、分享圖卡提示 .sc-toast 同時出現時，
// 都在共用堆疊槽 #klFloatStack 裡由下往上排：彼此 0 重疊、不蓋底部分頁列 .tabs／AI 助手／回到最上面，也不超出畫面
const FS_T0 = new Date("2026-10-05T02:30:00Z");
for (const width of [390, 1280]) test(`浮動提示條共用堆疊槽：新版本＋離線＋輪詢暫停＋圖卡提示同時出現不重疊 (${width}px)`, async () => {
  const { ctx, p, errs } = await open(B, S.url, "index.html", { width, touch: width < 500, time: FS_T0, tick: true });
  await p.setViewportSize({ width, height: width < 500 ? 844 : 800 });
  await ctx.route("**/learner/version.json*", r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ v: "9999.01.01-1" }) }));
  await p.clock.fastForward(16000); // 開頁 15 秒後第一次檢查版本；1 分鐘內有操作過，不直接重新載入，改顯示 #updBar
  await p.waitForSelector("#updBar", { timeout: 6000 });
  await ctx.setOffline(true); await p.evaluate(() => dispatchEvent(new Event("offline")));
  await p.clock.fastForward(3500); await p.waitForSelector("#netBar", { timeout: 6000 });
  await p.evaluate(() => { KL_POLL.holdBar(window, "klFloatStackTest", { mode: "idle" }, () => {}); scToast("已下載圖卡", 0); });
  const r = await p.evaluate(() => {
    const box = e => { if (!e) return null; const x = e.getBoundingClientRect(); return { l: x.left, r: x.right, t: x.top, b: x.bottom }; };
    const bars = ["#updBar", "#netBar", "#pollHoldBar", ".sc-toast"].map(s => { const e = document.querySelector(s); return { s, in: !!e?.closest("#klFloatStack"), shown: !!e && getComputedStyle(e).display !== "none", box: box(e) }; });
    const tabs = document.querySelector(".tabs"), fixedTabs = tabs && getComputedStyle(tabs).position === "fixed";
    return { bars, avoid: { tabs: fixedTabs ? box(tabs) : null, chat: box(document.getElementById("chatFab")), top: box(document.getElementById("toTop")) }, vw: innerWidth, vh: innerHeight };
  });
  const hit = (a, b) => !!(a && b && a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b), J = JSON.stringify(r);
  for (const x of r.bars) { assert.ok(x.in && x.shown, `${x.s} 在 #klFloatStack 裡且看得到：${J}`); assert.ok(x.box.l >= 0 && x.box.r <= r.vw && x.box.t >= 0 && x.box.b <= r.vh, `${x.s} 在畫面內：${J}`); }
  for (let i = 0; i < r.bars.length; i++) for (let j = i + 1; j < r.bars.length; j++) assert.equal(hit(r.bars[i].box, r.bars[j].box), false, `${r.bars[i].s} 與 ${r.bars[j].s} 重疊：${J}`);
  for (const x of r.bars) for (const [k, b] of Object.entries(r.avoid)) assert.equal(hit(x.box, b), false, `${x.s} 蓋到 ${k}：${J}`);
  if (width < 500) assert.ok(r.avoid.tabs, "手機底部分頁列是固定在下方的 .tabs");
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 1, true, "沒有水平溢出");
  // 容器不吃點擊：提示條以外的地方點得到下面的內容；提示條本身可以點（離線提示的 ×）
  assert.equal(await p.evaluate(() => getComputedStyle(document.getElementById("klFloatStack")).pointerEvents), "none");
  if (process.env.KL_SHOT_DIR) await p.screenshot({ path: `${process.env.KL_SHOT_DIR}/float-stack-${width}.png` }).catch(() => {});
  await p.click('#netBar button[aria-label="關閉離線提示"]'); assert.equal(await p.$("#netBar"), null);
  await ctx.setOffline(false); await ctx.close();
  assert.deepEqual(errs, []);
});

// #13 PR-B3-1：分享圖卡提示 .sc-toast 跟著主題換色（--ink 底、--bg 字），淺色與深色主題文字對比都 ≥ 4.5:1
test("分享圖卡提示 .sc-toast：淺色、深色主題都跟著主題換色且對比 ≥ 4.5:1", async () => {
  const { ctx, p, errs } = await open(B, S.url, "index.html", { width: 390, touch: true });
  const lum = c => { const [r, g, b] = c.match(/[\d.]+/g).slice(0, 3).map(Number).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const seen = {};
  for (const theme of ["light", "dark"]) {
    await p.emulateMedia({ colorScheme: theme });
    const c = await p.evaluate(th => { document.documentElement.dataset.theme = th; document.querySelectorAll(".sc-toast").forEach(e => e.remove()); const d = scToast("已下載圖卡", 0), s = getComputedStyle(d), cs = getComputedStyle(document.documentElement);
      return { bg: s.backgroundColor, fg: s.color, radius: s.borderTopLeftRadius, ink: cs.getPropertyValue("--ink").trim(), pageBg: cs.getPropertyValue("--bg").trim() }; }, theme);
    assert.ok(ratio(c.bg, c.fg) >= 4.5, `${theme} 對比不足：${JSON.stringify(c)}`);
    seen[theme] = c;
    if (process.env.KL_SHOT_DIR) await p.screenshot({ path: `${process.env.KL_SHOT_DIR}/sc-toast-${theme}.png` }).catch(() => {});
  }
  assert.notEqual(seen.light.bg, seen.dark.bg, `.sc-toast 背景跟著主題換：${JSON.stringify(seen)}`);
  assert.notEqual(seen.light.bg, "rgb(39, 39, 42)", "淺色主題不再寫死 #27272A");
  await ctx.close(); assert.deepEqual(errs, []);
});
