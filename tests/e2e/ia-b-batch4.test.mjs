// IA-B 1.1 第 4 批（#457）：B-12 股息互連、B-13 回測副標、B-14 手機 AI 助手鈕、B-15 返回鈕不撐高頂列（#455）、
// B-16 展示頁連結、B-19 5 位數加權頂列單列、B-20 新手範例流程、B-21 獨立看盤頁回主站
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, mock, watchFrame, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

const SAMPLE_PF = {
  v: 1, method: "avg", at: "2026-11-01T00:00:00Z",
  transactions: [
    { id: "d1", v: 1, date: "2025-01-02", type: "deposit", market: "tw", currency: "TWD", amount: 500000 },
    { id: "b1", v: 1, date: "2025-01-05", type: "buy", symbol: "2330", market: "tw", currency: "TWD", shares: 1000, price: 500, fee: 0, tax: 0 },
  ],
};
const SAMPLE_HOLD = { 2330: { sh: 1000, cost: 500, d: "2025-01-02" } };

async function openB14(route, { width = 390, height = 844, touch = true, seed = null } = {}) {
  if (!seed) return open(B, S.url, "index.html#" + route, { width, touch });
  const ctx = await B.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, serviceWorkers: "block" });
  await ctx.addInitScript(() => { try { localStorage.setItem("kline:watch:onbOff", "true"); localStorage.setItem("kline:watch:lt:intel", '"money"'); } catch {} });
  await ctx.addInitScript(s => { for (const [k, v] of Object.entries(s)) localStorage.setItem("kline:" + k, JSON.stringify(v)); }, seed);
  await mock(ctx);
  const p = await ctx.newPage(); const errs = [];
  p.on("pageerror", e => errs.push(`${width} ${e.message}`));
  p.on("dialog", d => d.accept());
  await p.goto(`${S.url}/learner/index.html#${route}`, { waitUntil: "domcontentloaded" });
  return { ctx, p, errs };
}

test("B-14（#469）：390／360 手機五主區維持滿版不偏左，底欄只留五區主選單，AI 助手與回到最上面維持懸浮且滑動時自動隱藏；桌機不變", async () => {
  for (const route of ["market/today", "market/tw", "watch/list", "research/supply", "asset/overview"]) {
    const seed = route === "asset/overview" ? { "watch:hold": SAMPLE_HOLD, "pf:v1": SAMPLE_PF } : null;
    const { ctx, p, errs } = await openB14(route, { width: 390, touch: true, seed });
    const f = await watchFrame(p);
    await f.waitForSelector(".w-main .w-list", { timeout: 10000 });
    // Phase 1A/1B 收合頂部區塊使預設短自選變精簡：長頁滑動測試補滿自選檔數以驗證 #toTop 與上滑穿透
    if (route === "watch/list") {
      await f.evaluate(() => { W.groups[W.gi].list = ["2330", "2317", "2454", "2382", "2308", "2303", "2881", "2882", "2412", "0050", "0056", "2603", "3008", "3231", "3711"]; renderList(); });
    }
    await p.waitForTimeout(500);

    // 1. 滿版布局：不對 .w-main 加右側 32px 留白，主內容區左右對稱佔滿 390px
    const layout = await f.evaluate(() => {
      const m = document.querySelector(".w-main"), wl = document.querySelector(".w-list");
      const cs = getComputedStyle(m), wr = wl.getBoundingClientRect();
      return { vw: innerWidth, sw: document.documentElement.scrollWidth, padL: parseFloat(cs.paddingLeft), padR: parseFloat(cs.paddingRight), left: Math.round(wr.left), right: Math.round(wr.right) };
    });
    assert.equal(layout.padL, 0, `${route} .w-main 左側 padding 應為 0`);
    assert.equal(layout.padR, 0, `${route} .w-main 右側 padding 應為 0，不可全頁留白造成偏左`);
    assert.equal(layout.left, 0, `${route} .w-list 左緣應貼齊 0`);
    assert.equal(layout.right, layout.vw, `${route} .w-list 右緣應佔滿視窗寬 ${layout.vw}`);
    assert.ok(layout.sw <= layout.vw, `${route} iframe 不可橫向溢位（${layout.sw} > ${layout.vw}）`);

    // 2. 底欄只保留五區主選單（滿寬 0..390），AI 助手與 #toTop 維持右下懸浮在底欄上方且 ≥ 44×44px
    const chrome = await p.evaluate(() => {
      const fab = $("#chatFab"), fr = fab.getBoundingClientRect(), fcs = getComputedStyle(fab);
      const before = getComputedStyle(fab, "::before");
      const svg = $("#chatFab svg").getBoundingClientRect();
      const tabs = $(".tabs").getBoundingClientRect();
      const tabRects = [...document.querySelectorAll(".tabs [role=tab]")].map(b => b.getBoundingClientRect());
      const topBtn = $("#toTop");
      const wasHidden = topBtn.hidden;
      topBtn.hidden = false;
      const toTopR = topBtn.getBoundingClientRect();
      topBtn.hidden = wasHidden;
      return {
        vw: innerWidth, vh: innerHeight,
        pos: fcs.position,
        fabW: Math.round(fr.width), fabH: Math.round(fr.height),
        fabTop: Math.round(fr.top), fabBottom: Math.round(fr.bottom), fabRight: Math.round(fr.right),
        beforeContent: before.content,
        svgW: svg.width, svgH: svg.height, svgIn: svg.left >= fr.left && svg.right <= fr.right,
        tabsLeft: Math.round(tabs.left), tabsRight: Math.round(tabs.right), tabsTop: Math.round(tabs.top), tabsBottom: Math.round(tabs.bottom),
        tabCount: tabRects.length,
        minTabW: Math.min(...tabRects.map(r => r.width)), minTabH: Math.min(...tabRects.map(r => r.height)),
        toTopBottom: Math.round(toTopR.bottom), toTopW: Math.round(toTopR.width), toTopH: Math.round(toTopR.height),
      };
    });
    assert.equal(chrome.tabsLeft, 0, `${route} 底欄 .tabs 應貼齊左緣`);
    assert.equal(chrome.tabsRight, chrome.vw, `${route} 底欄 .tabs 應滿寬佔滿右緣（不含 AI 助手與 #toTop）`);
    assert.equal(chrome.tabsBottom, chrome.vh, `${route} 底欄 .tabs 應貼齊底部`);
    assert.equal(chrome.tabCount, 5, `${route} 底欄應只包含五區主選單`);
    assert.ok(chrome.minTabW >= 43.5 && chrome.minTabH >= 43.5, `${route} 五區底欄按鈕須 ≥ 44×44px（實測 ${chrome.minTabW}×${chrome.minTabH}）`);
    assert.equal(chrome.pos, "fixed", `${route} AI 助手應維持 fixed 懸浮定位`);
    assert.ok(chrome.fabBottom < chrome.tabsTop, `${route} AI 助手（底緣 ${chrome.fabBottom}）應懸浮於底欄（頂緣 ${chrome.tabsTop}）上方`);
    assert.ok(chrome.fabW >= 44 && chrome.fabH >= 44, `${route} AI 助手熱區 ${chrome.fabW}×${chrome.fabH} 要 ≥ 44×44px`);
    assert.equal(chrome.beforeContent, "none", `${route} AI 助手不可有透明 ::before 外溢點擊區`);
    assert.ok(chrome.svgW >= 18 && chrome.svgH >= 18 && chrome.svgIn, `${route} AI 助手圖示應完整可見`);
    assert.ok(chrome.toTopW >= 44 && chrome.toTopH >= 44, `${route} #toTop 熱區 ${chrome.toTopW}×${chrome.toTopH} 要 ≥ 44×44px`);
    assert.ok(chrome.toTopBottom < chrome.fabTop, `${route} #toTop（底緣 ${chrome.toTopBottom}）應懸浮於 AI 助手（頂緣 ${chrome.fabTop}）上方、不進底欄也不重疊`);

    // 3. 靜止時非懸浮鈕區域的最右側代表性數字不被透明熱區攔截；AI 助手本身可正常開關
    await f.waitForFunction(() => /\d/.test((document.querySelector("#lx")?.textContent || "") + (document.querySelector("#wl")?.textContent || "")), null, { timeout: 10000 });
    const frameBox = await p.evaluate(() => { const r = $("#watchFrame").getBoundingClientRect(); return { left: r.left, top: r.top }; });
    const rightMostPt = await f.evaluate(([fx, fy, safeBottom]) => {
      const sels = [...document.querySelectorAll("#wl li b, #wl li .num, #wl li .pc, #wl li span, #lx b, #lx .num, #lx td, #lx .pc, #lx .val, #lx strong, #lx span, #lx small, #lx button, .w-list b, .w-list .num")];
      let best = null;
      for (const el of sels) {
        if (el.children.length > 0) continue;
        const txt = (el.textContent || "").trim();
        if (!txt || !/\d/.test(txt)) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 4 || r.height < 4) continue;
        const vx = fx + r.left + r.width / 2, vy = fy + r.top + r.height / 2;
        if (vy < 60 || vy > safeBottom - 4 || vx < 0 || vx > 390) continue;
        if (!best || (fx + r.right) > best.right) best = { x: vx, y: vy, right: fx + r.right, text: txt };
      }
      return best;
    }, [frameBox.left, frameBox.top, chrome.fabTop]);
    assert.ok(rightMostPt, `${route} 懸浮鈕上方應有可量測的代表性數字（不可靜默略過）`);
    const hitEl = await p.evaluate(({ x, y }) => {
      const el = document.elementFromPoint(x, y);
      return el ? (el.closest("#chatFab") ? "CHAT_FAB" : el.closest("#toTop") ? "TO_TOP" : el.id || el.tagName) : "NONE";
    }, rightMostPt);
    assert.equal(hitEl, "watchFrame", `${route} 最右側數字「${rightMostPt.text}」應直接命中內容 iframe，不可被懸浮鈕外溢熱區攔截（實測 ${hitEl}）`);
    await p.mouse.click(rightMostPt.x, rightMostPt.y);
    await p.waitForTimeout(150);
    assert.equal(await p.evaluate(() => $("#chatPanel").hidden), true, `${route} 點擊最右側行情數字「${rightMostPt.text}」不應開啟 AI 助手`);

    await p.click("#chatFab");
    await p.waitForFunction(() => !$("#chatPanel").hidden && $("#chatFab").getAttribute("aria-expanded") === "true", null, { timeout: 5000 });
    await p.click("#chatClose");
    await p.waitForFunction(() => $("#chatPanel").hidden && $("#chatFab").getAttribute("aria-expanded") === "false", null, { timeout: 5000 });

    assert.ok(await noHOverflow(p), `${route} 不可橫向溢位`);
    await ctx.close(); assert.deepEqual(errs, []);
  }

  // 4. 長頁滑動時（390px 與 360px）：往下、往上與連續快速滑動皆自動隱藏 AI 助手與 #toTop（pointer-events:none 穿透至 #watchFrame），停下後恢復可點、回頂正常
  for (const [route, width, height] of [["research/supply", 390, 844], ["market/tw", 390, 844], ["watch/list", 360, 680]]) {
    const { ctx, p, errs } = await open(B, S.url, "index.html#" + route, { width, touch: true });
    await p.setViewportSize({ width, height });
    if (route === "watch/list") await p.emulateMedia({ reducedMotion: "reduce" });
    const f = await watchFrame(p);
    await f.waitForSelector(".w-main .w-list", { timeout: 10000 });
    // Phase 1A/1B 收合頂部區塊使預設短自選變精簡：長頁滑動測試補滿自選檔數以驗證 #toTop 與上滑穿透
    if (route === "watch/list") {
      await f.evaluate(() => { W.groups[W.gi].list = ["2330", "2317", "2454", "2382", "2308", "2303", "2881", "2882", "2412", "0050", "0056", "2603", "3008", "3231", "3711"]; renderList(); });
    }
    await p.waitForTimeout(500);
    const maxY = await p.evaluate(() => Math.max(0, document.documentElement.scrollHeight - innerHeight));
    const threshold = Math.min(700, height * 0.8);
    const scrollTarget = Math.min(maxY, 1200);
    assert.ok(scrollTarget > threshold + 60, `${route}（${width}×${height}）文件應足夠長以觸發 #toTop 並保有上滑驗證餘裕（maxY=${maxY}, threshold=${threshold}）`);

    // 往下滑動 → 立即觸發 fab-quiet，懸浮按鈕不攔截點擊並穿透至底層 #watchFrame
    await p.evaluate(y => scrollTo(0, y), scrollTarget);
    await p.waitForFunction(() => !$("#toTop").hidden && document.documentElement.classList.contains("fab-quiet"), null, { timeout: 5000 });
    const duringDown = await p.evaluate(() => {
      const fab = $("#chatFab"), top = $("#toTop"), wf = $("#watchFrame").getBoundingClientRect();
      const fr = fab.getBoundingClientRect(), tr = top.getBoundingClientRect();
      const topCy = tr.top + tr.height / 2;
      const hitFab = document.elementFromPoint(fr.left + fr.width / 2, fr.top + fr.height / 2);
      const hitTop = document.elementFromPoint(tr.left + tr.width / 2, topCy);
      return {
        fabPe: getComputedStyle(fab).pointerEvents,
        topPe: getComputedStyle(top).pointerEvents,
        topOverFrame: topCy >= wf.top && topCy <= wf.bottom,
        hitFabId: hitFab?.closest("#chatFab") ? "CHAT_FAB" : (hitFab?.id || hitFab?.tagName || "NONE"),
        hitTopId: hitTop?.closest("#toTop") ? "TO_TOP" : (hitTop?.id || hitTop?.tagName || "NONE"),
      };
    });
    assert.equal(duringDown.fabPe, "none", `${route}/${width} 下滑時 AI 助手應設為 pointer-events:none`);
    assert.equal(duringDown.topPe, "none", `${route}/${width} 下滑時 #toTop 應設為 pointer-events:none`);
    assert.notEqual(duringDown.hitFabId, "CHAT_FAB", `${route}/${width} 下滑時 AI 助手位置應穿透至底層內容`);
    assert.notEqual(duringDown.hitTopId, "TO_TOP", `${route}/${width} 下滑時 #toTop 位置應穿透至底層內容`);
    assert.notEqual(duringDown.hitTopId, "NONE", `${route}/${width} 下滑時 #toTop 原位置應命中底層元素`);
    if (duringDown.topOverFrame) assert.equal(duringDown.hitTopId, "watchFrame", `${route}/${width} 下滑時 #toTop 原位置應直接命中底層 #watchFrame（實測 ${duringDown.hitTopId}）`);

    // 停下 > 700ms 後恢復顯示並可命中
    await p.waitForFunction(() => !document.documentElement.classList.contains("fab-quiet"), null, { timeout: 3000 });
    await p.waitForTimeout(250); // 等待 0.2s opacity transition
    const afterStop = await p.evaluate(() => {
      const fab = $("#chatFab"), top = $("#toTop"), tabs = $(".tabs").getBoundingClientRect();
      const fr = fab.getBoundingClientRect(), tr = top.getBoundingClientRect();
      return {
        fabOp: parseFloat(getComputedStyle(fab).opacity),
        topOp: parseFloat(getComputedStyle(top).opacity),
        hitFab: !!document.elementFromPoint(fr.left + fr.width / 2, fr.top + fr.height / 2)?.closest("#chatFab"),
        hitTop: !!document.elementFromPoint(tr.left + tr.width / 2, tr.top + tr.height / 2)?.closest("#toTop"),
        tabsRight: Math.round(tabs.right),
        vw: innerWidth,
      };
    });
    assert.ok(afterStop.fabOp > 0.8 && afterStop.topOp > 0.8, `${route}/${width} 停止滑動後兩顆懸浮按鈕應恢復可見（${JSON.stringify(afterStop)}）`);
    assert.equal(afterStop.hitFab, true, `${route}/${width} 停止滑動後應可點擊 AI 助手`);
    assert.equal(afterStop.hitTop, true, `${route}/${width} 停止滑動後應可點擊 #toTop`);
    assert.equal(afterStop.tabsRight, afterStop.vw, `${route}/${width} #toTop 顯示時底欄仍維持滿寬五格`);

    // 往上微滑（確保仍高於 #toTop 出現門檻）＋快速連續上下滑動 → 皆觸發 fab-quiet 隱藏且重設計時器
    const upTarget = Math.max(Math.ceil(threshold) + 30, scrollTarget - 120);
    assert.ok(scrollTarget - upTarget >= 20, `${route}/${width} 上滑距離應 ≥ 20px（scrollTarget=${scrollTarget}, upTarget=${upTarget}）`);
    await p.evaluate(y => scrollTo(0, y), upTarget);
    await p.waitForFunction(() => document.documentElement.classList.contains("fab-quiet"), null, { timeout: 3000 });
    assert.equal(await p.evaluate(() => getComputedStyle($("#chatFab")).pointerEvents), "none", `${route}/${width} 上滑時 AI 助手亦應隱藏穿透`);
    await p.waitForTimeout(200);
    await p.evaluate(y => scrollTo(0, y), scrollTarget);
    await p.waitForTimeout(200);
    await p.evaluate(y => scrollTo(0, y), upTarget);
    assert.equal(await p.evaluate(() => document.documentElement.classList.contains("fab-quiet")), true, `${route}/${width} 快速連續上下滑動期間應維持 fab-quiet`);

    // 停下恢復後確認 #toTop 仍顯示，點 #toTop 可正常捲回最上面並自動隱藏
    await p.waitForFunction(() => !document.documentElement.classList.contains("fab-quiet") && !$("#toTop").hidden, null, { timeout: 3000 });
    await p.click("#toTop");
    await p.waitForFunction(() => scrollY === 0 && $("#toTop").hidden && !document.documentElement.classList.contains("fab-quiet"), null, { timeout: 5000 });
    assert.ok(await noHOverflow(p), `${route}/${width} 捲動後不可橫向溢位`);
    await ctx.close(); assert.deepEqual(errs, []);
  }

  // 1280 桌機確認無回歸：AI 助手為右下角浮動膠囊、#toTop 維持浮動於 AI 助手上方
  const { ctx, p, errs } = await open(B, S.url, "index.html#watch/list", { width: 1280 });
  const f = await watchFrame(p);
  const desk = await p.evaluate(() => {
    const fr = $("#chatFab").getBoundingClientRect();
    const tb = $("#toTop"); const was = tb.hidden; tb.hidden = false; const tr = tb.getBoundingClientRect(); tb.hidden = was;
    return { w: fr.width, h: fr.height, rightGap: Math.round(innerWidth - fr.right), bottomGap: Math.round(innerHeight - fr.bottom), toTopBottom: Math.round(tr.bottom), fabTop: Math.round(fr.top) };
  });
  assert.ok(desk.w > 70 && desk.rightGap >= 16 && desk.bottomGap >= 16, `1280 桌機 AI 助手應維持右下角浮動膠囊（實測 ${JSON.stringify(desk)}）`);
  assert.ok(desk.toTopBottom < desk.fabTop, `1280 桌機 #toTop 應維持浮動於 AI 助手上方（實測 ${JSON.stringify(desk)}）`);
  assert.ok(await noHOverflow(p), "1280 桌機不可橫向溢位");
  assert.ok(await f.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "1280 iframe 不可橫向溢位");
  await ctx.close(); assert.deepEqual(errs, []);
});

test("B-15（#455）：390 觸控手機出現「‹ 返回」時頂列高度不變，返回鈕點擊區仍 ≥ 44px", async () => {
  const { ctx, p, errs } = await open(B, S.url, "index.html#market/tw", { width: 390, touch: true });
  await watchFrame(p);
  const h0 = await p.evaluate(() => $(".top").getBoundingClientRect().height);
  // 透過外層搜尋深入課程觸發「‹ 返回」（平級點 #tab-btn-school 不再誤出返回）
  await p.click("#gsTop");
  await p.waitForFunction(() => $("#gsDlg")?.open === true, null, { timeout: 5000 });
  await p.fill("#gsDlgInput", "蠟燭");
  await p.waitForSelector('#gsDlgList [data-gsles="kline"]', { timeout: 5000 });
  await p.click('#gsDlgList [data-gsles="kline"]');
  await p.waitForFunction(() => CUR_ZONE === "school" && !$("#navBackFab")?.hidden, null, { timeout: 10000 });
  const h1 = await p.evaluate(() => $(".top").getBoundingClientRect().height);
  assert.equal(h1, h0, `頂列高度 ${h0} → ${h1}，不可跳動`);
  const hit = await p.evaluate(() => { const r = $("#navBackFab").getBoundingClientRect(); return { h: r.height, w: r.width }; });
  assert.ok(hit.h >= 44 && hit.w >= 44, `返回鈕點擊區 ${hit.w}×${hit.h} 要 ≥ 44`);
  await p.click("#navBackFab");
  await p.waitForFunction(() => CUR_ZONE === "market", null, { timeout: 10000 });
  assert.equal(await p.evaluate(() => $(".top").getBoundingClientRect().height), h0);
  await ctx.close(); assert.deepEqual(errs, []);
});

test("B-19：加權 5 位數（23,450）時，1280／1366 頂列維持單列", async () => {
  for (const width of [1280, 1366]) for (const style of ["lab", "layout"]) {
    const { ctx, p, errs } = await open(B, S.url, "index.html#market/tw", { width });
    await p.evaluate(s => localStorage.setItem("kline:style", JSON.stringify(s)), style); await p.reload();
    await watchFrame(p);
    await p.waitForSelector("#mktChip:not([hidden])", { timeout: 10000 });
    assert.match(await p.textContent("#mktChip"), /23,450/);
    const rows = await p.evaluate(() => { const L = [...$(".top-inner").children].filter(el => el.getBoundingClientRect().height > 0 && getComputedStyle(el).display !== "none").map(el => el.getBoundingClientRect()); return Math.max(...L.map(r => r.top)) < Math.min(...L.map(r => r.bottom)); });
    assert.ok(rows, `${width}／${style} 頂列各區塊要在同一列`);
    assert.ok(await p.evaluate(() => $(".top").getBoundingClientRect().height) <= 64, `${width}／${style} 頂列不可換行撐高`);
    await ctx.close(); assert.deepEqual(errs, []);
  }
});

test("B-20：範例自選留在原頁；「到資產載入範例組合」與空帳本總覽都看得到範例按鈕，載入後到持股損益", async () => {
  // 範例自選：在「市場 → 今日市場」展開新手指引並點載入範例，留在今日市場不跳財報（研究區不再重複顯示新手指引）
  let { ctx, p, errs } = await open(B, S.url, "index.html#market/today", { width: 390, touch: true, onboard: true });
  let f = await watchFrame(p);
  await f.waitForSelector('#onbBar:not([hidden]) [data-onb="toggle"]', { timeout: 10000 });
  await f.click('#onbBar [data-onb="toggle"]');
  await f.waitForSelector('#onbBar [data-onb="demo"]', { state: "visible", timeout: 10000 });
  await f.click('#onbBar [data-onb="demo"]');
  await f.waitForFunction(() => W.mine === true && W.groups?.length > 0, null, { timeout: 5000 });
  await p.waitForTimeout(400);
  assert.equal(await f.evaluate(() => W.lt), "today", "不再強制跳到財報");
  assert.equal(await p.evaluate(() => CUR_SUB), "today");
  await ctx.close(); assert.deepEqual(errs, []);

  // 三步條的「到資產」：在「自選 → 自選清單」展開後點擊，沒有持股時落在持股損益，看得到範例按鈕
  ({ ctx, p, errs } = await open(B, S.url, "index.html#watch/list", { width: 390, touch: true, onboard: true }));
  f = await watchFrame(p);
  await f.waitForSelector('#onbBar:not([hidden]) [data-onb="toggle"]', { timeout: 10000 });
  await f.click('#onbBar [data-onb="toggle"]');
  await f.waitForSelector('#onbBar [data-onb="hold"]', { state: "visible", timeout: 10000 });
  await f.click('#onbBar [data-onb="hold"]');
  await f.waitForFunction(() => W.lt === "hold" && W.holdView === "pnl" && !!document.querySelector('#lx [data-hdemo="load"]'), null, { timeout: 10000 });
  await ctx.close(); assert.deepEqual(errs, []);

  // 空帳本總覽：補範例入口，點了以後到持股損益、看得到範例部位
  for (const width of [390, 1280]) {
    ({ ctx, p, errs } = await open(B, S.url, "index.html#asset/overview", { width, touch: width < 500 }));
    f = await watchFrame(p);
    await f.waitForSelector('#lx .lgintro [data-hdemo="load"]', { timeout: 10000 });
    assert.equal(await f.evaluate(() => W.holdView), "tx");
    await f.click('#lx .lgintro [data-hdemo="load"]');
    await f.waitForFunction(() => W.holdView === "pnl" && Object.values(W.hold).some(h => h.demo) && !!document.querySelector('#lx [data-hdemo="clear"]'), null, { timeout: 10000 });
    assert.ok(await f.evaluate(() => Object.keys(JSON.parse(localStorage.getItem("kline:watch:hold"))).length) > 0);
    assert.ok(await noHOverflow(p), `${width} 不可橫向溢位`);
    await ctx.close(); assert.deepEqual(errs, []);
  }
});

test("B-12：存股「我的庫存股息」與資產「股利現金流」互相連結，註明同一份持股與資料來源", async () => {
  const { ctx, p, errs } = await open(B, S.url, "index.html#asset/savings", { width: 390, touch: true });
  const sf = await (await p.waitForSelector("#savingsFrame")).contentFrame();
  await sf.waitForSelector("#sec-hold a[data-sxnav]", { state: "attached", timeout: 10000 });
  assert.match(await sf.textContent("#sec-hold .lead"), /同一份持股、同一個配息資料來源/);
  await sf.evaluate(() => document.querySelector("#sec-hold a[data-sxnav]").click());
  await p.waitForFunction(() => CUR_ZONE === "asset" && CUR_SUB === "dividend", null, { timeout: 10000 });
  const f = await watchFrame(p);
  await f.waitForFunction(() => W.lt === "hold" && W.lg?.view === "div", null, { timeout: 10000 });
  // 反方向：股利現金流（新訪客、還沒建帳本的空卡片也要有）按鈕列有「我的庫存股息（存股規劃）」（沿用 data-gosav 開存股；Antigravity 驗證 #461 P2）
  await f.waitForSelector('#lx [data-gosav="hold"]', { timeout: 10000 });
  assert.match(await f.textContent('#lx [data-gosav="hold"]'), /我的庫存股息（存股規劃）›/);
  // 外層只接受資產區路由
  await sf.evaluate(() => parent.postMessage({ type: "savings-nav", route: "research/earnings" }, location.origin));
  await p.waitForTimeout(300);
  assert.equal(await p.evaluate(() => CUR_ZONE), "asset");
  await ctx.close(); assert.deepEqual(errs.filter(e => !/Failed to load resource/.test(e)), []);
  // 有持股時的股利頁（pf-divcal）也一樣
  const src = await import("node:fs").then(fs => fs.readFileSync(new URL("../../learner/pf-divcal.js", import.meta.url), "utf8"));
  assert.match(src, /data-gosav="hold"[^>]*>我的庫存股息（存股規劃）›/);
});

test("B-13：訊號回測、申報後回測、策略實驗室都有副標說清楚測什麼，並互相連得到", async () => {
  const { ctx, p, errs } = await open(B, S.url, "index.html#research/screen/sig", { width: 390, touch: true });
  for (const r of ["research/screen/sig", "research/congress/backtest", "lab"]) assert.ok(await p.evaluate(r => !!resolveRoute(r), r), `${r} 要是有效路由`);
  const f = await watchFrame(p);
  await f.waitForSelector("#lx .bt-scope", { timeout: 10000 });
  assert.match(await f.textContent("#lx .bt-scope"), /這裡回測：全市場的同一種訊號/);
  assert.ok(await noHOverflow(p));
  await f.click('#lx .bt-scope [data-iago="research/congress/backtest"]');
  await p.waitForFunction(() => CUR_ZONE === "research" && CUR_SUB === "congress", null, { timeout: 10000 });
  await f.waitForFunction(() => /這裡回測：跟著國會議員的申報買進/.test(document.querySelector("#lx .bt-scope")?.textContent || ""), null, { timeout: 10000 });
  await f.click('#lx .bt-scope [data-iago="lab"]');
  await p.waitForFunction(() => CUR_ZONE === "lab" || CUR_SUB === "lab", null, { timeout: 10000 });
  await p.waitForSelector(".bt-scope", { timeout: 10000 });
  assert.match(await p.textContent(".bt-scope"), /單一股票照策略的買賣訊號進出/);
  await p.click('.bt-scope [data-btgo="research/screen/sig"]');
  await p.waitForFunction(() => CUR_ZONE === "research" && CUR_SUB === "screen", null, { timeout: 10000 });
  await ctx.close(); assert.deepEqual(errs, []);
});

test("B-16：資金籌碼矩陣說明有低調連到 demo-matrix.html（另開分頁），不進導覽", async () => {
  const { ctx, p, errs } = await open(B, S.url, "index.html#market/flow", { width: 390, touch: true });
  const f = await watchFrame(p);
  await f.evaluate(() => { // 假資料照 matrix-zoom.test.mjs：外部法人資料在測試裡不連線
    const A = [{ id: "s1", name: "半導體", kind: "產業", n: 2, q: "up", q1: "up", net1: 1e8, prev1: 0, accel1: 1e8, net5: 5e9, prev5: 0, accel: 1e9, pct1: 1, pct5: 2, f1: 0, tr1: 0, f5: 0, tr5: 0, buy1: 2, buy5: 2 }];
    const mem = c => ({ code: c, name: "股" + c, pct: [1], px: [100], amt: [3], f: [1], tr: [1] });
    W.mf.days = [{ date: "2026-10-16", rows: [] }];
    W.mf.model = { T: 1, dates: ["2026-10-16"], secs: [{ id: "s1", name: "半導體", kind: "產業", mem: [mem("2330"), mem("2454")] }] };
    window.flowAt = () => A; window.flowStocks = () => []; window.flowMood = () => null;
    W.mf.view = "bubble"; W.mf.bw = "5"; renderList();
  });
  await f.waitForSelector("a[data-mfdemo]", { timeout: 10000 });
  assert.equal(await f.getAttribute("a[data-mfdemo]", "href"), "demo-matrix.html");
  assert.equal(await f.getAttribute("a[data-mfdemo]", "target"), "_blank");
  assert.ok(await noHOverflow(p));
  assert.equal(await p.locator('#zoneNav a[href*="demo-matrix"], #zoneNav [data-zsub*="matrix"]').count(), 0, "不進導覽");
  await ctx.close(); assert.deepEqual(errs, []);
});

test("B-21：獨立開 watch.html 有「全部功能」回主站（桌機在頂列、手機在快捷選單）；嵌在主站時不顯示", async () => {
  for (const width of [390, 1280]) {
    const { ctx, p, errs } = await open(B, S.url, "watch.html", { width, touch: width < 500 });
    await p.waitForSelector("#menuBtn", { timeout: 10000 });
    if (width > 480) assert.equal(await p.evaluate(() => { const a = document.querySelector(".w-home"); return !!a.offsetParent && a.getAttribute("href"); }), "./#market/today");
    else {
      assert.equal(await p.evaluate(() => !!document.querySelector(".w-home").offsetParent), false, "手機頂列留給指數列");
      await p.click("#menuBtn");
      assert.equal(await p.evaluate(() => { const a = document.querySelector("#sheet .m-home"); return !!a.offsetParent && a.getAttribute("href"); }), "./#market/today");
    }
    assert.ok(await noHOverflow(p), `${width} 不可橫向溢位`);
    await ctx.close(); assert.deepEqual(errs, []);
  }
  const { ctx, p } = await open(B, S.url, "index.html#watch/list", { width: 1280 });
  const f = await watchFrame(p);
  assert.equal(await f.evaluate(() => !!document.querySelector(".w-home")?.offsetParent), false);
  await f.evaluate(() => openSheet());
  assert.equal(await f.evaluate(() => !!document.querySelector("#sheet .m-home")?.offsetParent), false);
  await ctx.close();
});
