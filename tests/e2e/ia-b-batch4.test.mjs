// IA-B 1.1 第 4 批（#457）：B-12 股息互連、B-13 回測副標、B-14 手機 AI 助手鈕、B-15 返回鈕不撐高頂列（#455）、
// B-16 展示頁連結、B-19 5 位數加權頂列單列、B-20 新手範例流程、B-21 獨立看盤頁回主站
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, watchFrame, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

test("B-14：390 手機四主區維持滿版不偏左，AI 助手純浮動貼邊且往下捲淡出；桌機不變", async () => {
  for (const route of ["market/today", "market/tw", "watch/list", "research/supply", "asset/overview"]) {
    const { ctx, p, errs } = await open(B, S.url, "index.html#" + route, { width: 390, touch: true });
    const f = await watchFrame(p);
    await f.waitForSelector(".w-main .w-list", { timeout: 10000 }); await p.waitForTimeout(500);
    assert.equal(await p.evaluate(() => document.documentElement.classList.contains("fab-dock")), true);
    // 滿版布局：不對 .w-main 加右側 32px 留白，主內容區左右對稱佔滿 390px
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
    // AI 助手純浮動貼右緣：外觀 24px 窄條＋::before 往左撐合計 ≥ 44px，圖示清楚可見
    const fab = await p.evaluate(() => {
      const el = $("#chatFab"), r = el.getBoundingClientRect(), cs = getComputedStyle(el), a = getComputedStyle(el, "::before");
      return { pos: cs.position, rightGap: Math.round(innerWidth - r.right), visualW: Math.round(r.width), hitW: r.width - parseFloat(a.left) };
    });
    assert.equal(fab.pos, "fixed", `${route} AI 助手鈕應維持 fixed 浮動定位`);
    assert.equal(fab.rightGap, 0, `${route} AI 助手鈕應貼齊右緣`);
    assert.equal(fab.visualW, 24, `${route} AI 助手鈕外觀寬度應為 24px 窄條`);
    assert.ok(fab.hitW >= 44, `AI 助手鈕點擊寬度 ${fab.hitW} 要 ≥ 44`);
    // 窄條裡的圖示要看得到（後面 .chat-fab 的 padding 會把內容寬壓成 0；Antigravity 驗證 #461 P1）
    const ico = await p.evaluate(() => { const r = $("#chatFab svg").getBoundingClientRect(), b = $("#chatFab").getBoundingClientRect(); return { w: r.width, h: r.height, l: r.left - b.left, r: b.right - r.right }; });
    assert.ok(ico.w >= 16 && ico.h >= 16, `AI 助手鈕圖示 ${ico.w}×${ico.h} 要看得到`);
    assert.ok(ico.l >= 0 && ico.r >= 0, "圖示在窄條裡面");
    // 沿用 fab-quiet 淡出機制：加上 fab-quiet 後（待 0.2s transition）透明且不可點，不干擾捲動瀏覽
    await p.evaluate(() => document.documentElement.classList.add("fab-quiet"));
    await p.waitForFunction(() => { const cs = getComputedStyle($("#chatFab")); return cs.opacity === "0" && cs.pointerEvents === "none"; }, null, { timeout: 2000 });
    await p.evaluate(() => document.documentElement.classList.remove("fab-quiet"));
    assert.ok(await noHOverflow(p), `${route} 不可橫向溢位`);
    await ctx.close(); assert.deepEqual(errs, []);
  }
  const { ctx, p, errs } = await open(B, S.url, "index.html#watch/list", { width: 1280 });
  const f = await watchFrame(p);
  assert.ok(await p.evaluate(() => $("#chatFab").getBoundingClientRect().width) > 40, "桌機維持原本大小");
  assert.ok(await noHOverflow(p), "1280 桌機不可橫向溢位");
  assert.ok(await f.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "1280 iframe 不可橫向溢位");
  await ctx.close(); assert.deepEqual(errs, []);
});

test("B-15（#455）：390 觸控手機出現「‹ 返回」時頂列高度不變，返回鈕點擊區仍 ≥ 44px", async () => {
  const { ctx, p, errs } = await open(B, S.url, "index.html#market/tw", { width: 390, touch: true });
  await watchFrame(p);
  const h0 = await p.evaluate(() => $(".top").getBoundingClientRect().height);
  await p.click("#tab-btn-school");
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
  // 範例自選：在供應鏈點，留在供應鏈
  let { ctx, p, errs } = await open(B, S.url, "index.html#research/supply", { width: 390, touch: true, onboard: true });
  let f = await watchFrame(p);
  await f.waitForSelector('#onbBar [data-onb="demo"]', { state: "attached", timeout: 10000 });
  await f.evaluate(() => document.querySelector('#onbBar [data-onb="demo"]').click());
  await f.waitForFunction(() => W.mine === true && W.groups?.length > 0, null, { timeout: 5000 });
  await p.waitForTimeout(400);
  assert.equal(await f.evaluate(() => W.lt), "ind", "不再強制跳到財報");
  assert.equal(await p.evaluate(() => CUR_SUB), "supply");
  await ctx.close(); assert.deepEqual(errs, []);

  // 三步條的「到資產」：沒有持股時落在持股損益，看得到範例按鈕
  ({ ctx, p, errs } = await open(B, S.url, "index.html#watch/rank", { width: 390, touch: true, onboard: true }));
  f = await watchFrame(p);
  await f.waitForSelector('#onbBar [data-onb="hold"]', { state: "attached", timeout: 10000 });
  await f.evaluate(() => document.querySelector('#onbBar [data-onb="hold"]').click());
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
