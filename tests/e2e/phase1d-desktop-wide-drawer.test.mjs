// PR1-D（Phase 1D）回歸測試：
// 1. Vercel CPU 守門：未選股進入自選／市場／研究／資產時單檔 /api/quote 請求數為 0、空白 #detail 隱藏；選股後才請求；關閉後清空 W.sel 並停止單檔輪詢
// 2. 1280×800 / 1440×900 自選寬版報價表（7 欄並列、無數字截斷如 300.16、首屏露 >= 7 檔）與點股左 360px＋右個股面板＋「✕ 回到寬表」／ESC 關閉保留捲動位置
// 3. 1280×800 市場／研究（含 #research/congress 三級分頁不截斷）／資產 與 1024×768 窄桌機全區：600–640px 覆蓋式抽屜、遮罩／ESC／✕ 關閉不擠壓底層且保留捲動；1024 抽屜操作鈕與「分時／CDP／放大」單排不折行
// 4. 市場今日頁（#market/today）桌機 KPI 單行緊湊化、首屏露法人資金流向雙欄長條圖，以及桌機滾輪無回歸與 390 手機／獨立 watch.html 相容
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, mock, watchFrame, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

const TEN_STOCKS = ["2330", "2317", "2454", "0050", "2603", "2881", "2308", "2382", "2412", "2882"];

function isSingleDetailQuote(url) {
  try {
    const u = new URL(url);
    if (!/\/api\/quote$/.test(u.pathname)) return false;
    if (u.searchParams.get("src") === "mis") return false;
    const codes = (u.searchParams.get("codes") || "").split(",").filter(Boolean);
    return codes.length === 1;
  } catch { return false; }
}

async function openIa(path, { width = 1280, height = 800, touch = false, seed = null, time = null, quoteOverride = null } = {}) {
  const ctx = await B.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, serviceWorkers: "block" });
  await ctx.addInitScript(() => { try { localStorage.setItem("kline:watch:onbOff", "true"); } catch {} });
  if (seed) await ctx.addInitScript(s => { for (const [k, v] of Object.entries(s)) localStorage.setItem("kline:" + k, JSON.stringify(v)); }, seed);
  await mock(ctx);
  if (quoteOverride) await ctx.route("**/api/quote**", quoteOverride);
  const p = await ctx.newPage();
  const errs = [];
  const singleQuoteReqs = [];
  p.on("pageerror", e => errs.push(e.message));
  p.on("request", req => {
    const u = req.url();
    const fromWatch = req.frame()?.url()?.includes("watch.html");
    if (fromWatch && isSingleDetailQuote(u)) singleQuoteReqs.push(u);
  });
  if (time) await p.clock.setFixedTime(time);
  await p.goto(`${S.url}/learner/${path}`, { waitUntil: "domcontentloaded" });
  return { ctx, p, errs, singleQuoteReqs };
}

test("PR1-D CPU 守門：未選股四區零單檔 /api/quote 請求且空白 #detail 隱藏；點股才觸發、關閉清空 W.sel 停輪詢", async () => {
  const { ctx, p, errs, singleQuoteReqs } = await openIa("index.html#watch/list", {
    width: 1280,
    height: 800,
    time: new Date("2026-10-27T10:00:00+08:00"),
    seed: { "watch:last": "2330" },
  });
  const f = await watchFrame(p);
  await f.waitForFunction(() => W.lt === "watch" && document.querySelectorAll("#wl .row").length >= 6, null, { timeout: 10000 });
  await p.waitForTimeout(500);

  // 未選股巡檢四區：自選／市場／研究／資產，全程單檔 /api/quote = 0、W.sel = null、#detail 不可見
  for (const [route, wantLt] of [
    ["watch/list", "watch"],
    ["market/today", "today"],
    ["research/congress", "cong"],
    ["asset/overview", "hold"],
  ]) {
    if (route !== "watch/list") {
      await p.evaluate(r => goTab(r), route);
      await f.waitForFunction(lt => W.lt === lt, wantLt, { timeout: 10000 });
      await p.waitForTimeout(300);
    }
    const st = await f.evaluate(() => {
      const d = document.getElementById("detail");
      const r = d ? d.getBoundingClientRect() : { width: 0, height: 0 };
      return { sel: W.sel, disp: d ? getComputedStyle(d).display : "none", w: Math.round(r.width), h: Math.round(r.height) };
    });
    assert.equal(st.sel, null, `${route} 未選股時 W.sel 必須為 null`);
    assert.ok(st.disp === "none" || st.w === 0, `${route} 未選股時空白 #detail 必須隱藏（${JSON.stringify(st)}）`);
    assert.equal(singleQuoteReqs.length, 0, `${route} 未選股時單檔 /api/quote 必須為 0（實測：${singleQuoteReqs.join(", ")}）`);
  }

  // 回到自選點選 2330：此時才發出單檔 /api/quote?codes=2330
  await p.evaluate(() => goTab("watch/list"));
  await f.waitForFunction(() => W.lt === "watch", null, { timeout: 10000 });
  await f.click('#wl [data-sel="2330"]');
  await f.waitForFunction(() => W.sel === "2330" && document.getElementById("main").classList.contains("show-detail"), null, { timeout: 10000 });
  await p.waitForTimeout(400);
  const hitsAfterSelect = singleQuoteReqs.filter(u => /codes=2330\b/.test(u)).length;
  assert.ok(hitsAfterSelect >= 1, `點選 2330 後應觸發單檔 /api/quote?codes=2330（實測 ${hitsAfterSelect}）`);

  // 點「✕ 回到寬表」關閉面板：W.sel 立即清空，且後續 tick() 不再發出單檔輪詢
  await f.click("#dCloseBtn");
  await f.waitForFunction(() => W.sel === null && !document.getElementById("main").classList.contains("show-detail"), null, { timeout: 5000 });
  const hitsAtClose = singleQuoteReqs.length;
  await f.evaluate(() => { W.busy = 0; return tick(); });
  await p.waitForTimeout(400);
  assert.equal(singleQuoteReqs.length, hitsAtClose, `關閉個股面板後 tick() 不得再發單檔 /api/quote（${hitsAtClose} -> ${singleQuoteReqs.length}）`);
  assert.equal(await f.evaluate(() => W.sel), null);

  await ctx.close();
  assert.deepEqual(errs, []);
});

test("PR1-D 1280×800 / 1440×900 自選寬版報價表（>=7 檔首屏、300.16 不截斷）與左 360px 分欄＋回到寬表／ESC 保留捲動", async () => {
  for (const [width, height] of [[1280, 800], [1440, 900]]) {
    const { ctx, p, errs } = await openIa("index.html#watch/list", {
      width,
      height,
      seed: { "watch:groups": [{ name: "自選", list: ["NVDA", ...TEN_STOCKS.slice(0, 9)] }], "watch:gi": 0 },
      quoteOverride: r => {
        const codes = (new URL(r.request().url()).searchParams.get("codes") || "").split(",").filter(Boolean);
        r.fulfill({
          contentType: "application/json",
          body: JSON.stringify({
            ok: true, source: "t", session: "open", today: "2026-10-05",
            quotes: codes.map((c, i) => c === "NVDA"
              ? { code: c, name: "NVIDIA", us: true, price: 300.16, prev: 295.0, open: 296.0, high: 305.0, low: 294.5, vol: 28500000, chg: 5.16, chgPct: 1.75, date: "2026-10-05", time: "10:30:05", market: "NASDAQ", currency: "USD", bids: [], asks: [] }
              : { code: c, name: "股" + c, price: 100 + i * 10.25, prev: 100 + i * 10, open: 100 + i * 10, high: 102 + i * 10, low: 98 + i * 10, vol: 3200 + i * 100, chg: 0.25, chgPct: 0.25, date: "2026-10-05", time: "10:30:05", market: "上市", bids: [], asks: [] }),
          }),
        });
      },
    });
    const f = await watchFrame(p);
    await f.waitForFunction(() => W.lt === "watch" && document.querySelector('#wl .row.wrow[data-sel="NVDA"] .px')?.textContent?.trim() === "300.16" && document.querySelectorAll("#wl .row.wrow").length >= 10, null, { timeout: 10000 });
    await p.waitForTimeout(200);

    // 1. 寬表檢查：7 欄橫向排列、表頭可見、300.16 完整呈現不截斷、首屏露出 >= 7 檔
    const tableInfo = await f.evaluate(() => {
      const head = document.getElementById("wlHead");
      const first = document.querySelector('#wl .row.wrow[data-sel="NVDA"]');
      const pxEl = first?.querySelector(".px");
      const chgEl = first?.querySelector(".chg");
      const pcEl = first?.querySelector(".pc");
      const volEl = first?.querySelector(".vol");
      const rngEl = first?.querySelector(".wrng .rng");
      const metEl = first?.querySelector(".wmet");
      const rows = [...document.querySelectorAll("#wl > li")];
      return {
        headVis: !!head && !head.hidden && head.getBoundingClientRect().height > 0,
        headCols: head ? head.children.length : 0,
        pxText: pxEl?.textContent?.trim(),
        pxClipped: pxEl ? pxEl.scrollWidth > pxEl.clientWidth + 1 : true,
        hasChg: !!chgEl?.textContent?.trim(),
        hasPc: !!pcEl?.textContent?.trim(),
        hasVol: !!volEl?.textContent?.trim(),
        hasRng: !!rngEl && rngEl.getBoundingClientRect().width > 20,
        hasMet: !!metEl,
        listW: Math.round(document.getElementById("listPane").getBoundingClientRect().width),
        rowBoxes: rows.map(li => { const r = li.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: r.height }; }),
      };
    });
    const outer = await p.evaluate(() => ({ frameTop: document.getElementById("watchFrame").getBoundingClientRect().top, H: innerHeight }));
    const visRows = tableInfo.rowBoxes.filter(r => r.h > 0 && outer.frameTop + r.top >= 0 && outer.frameTop + r.bottom <= outer.H + 2).length;

    assert.equal(tableInfo.headVis, true, `${width}×${height} 寬表表頭須可見`);
    assert.equal(tableInfo.headCols, 7, `${width}×${height} 寬表須並列 7 欄`);
    assert.equal(tableInfo.pxText, "300.16", `${width}×${height} 數字 300.16 須完整呈現不可截斷`);
    assert.equal(tableInfo.pxClipped, false, `${width}×${height} 現價欄不可被裁切`);
    assert.ok(tableInfo.hasChg && tableInfo.hasPc && tableInfo.hasVol && tableInfo.hasRng && tableInfo.hasMet, `${width}×${height} 須包含漲跌／漲跌幅／成交量／日內區間／估值籌碼欄`);
    assert.ok(tableInfo.listW > 900, `${width}×${height} 未選股自選清單須全寬展開（實測 ${tableInfo.listW}px）`);
    assert.ok(visRows >= 7, `${width}×${height} 首屏不捲動須露出 >= 7 檔（實測 ${visRows} 檔）`);
    assert.ok(await noHOverflow(p), `${width}×${height} 寬表不可橫向溢位`);

    // 2. 捲動清單後點選個股：收斂為左 360px 清單＋右個股面板＋「✕ 回到寬表」
    await p.evaluate(() => { document.body.style.minHeight = "2400px"; scrollTo(0, 220); });
    await p.waitForTimeout(150);
    await f.click('#wl [data-sel="2330"]');
    await f.waitForFunction(() => document.getElementById("main").classList.contains("ia-watch-split") && W.sel === "2330", null, { timeout: 10000 });
    const splitInfo = await f.evaluate(() => {
      const lp = document.getElementById("listPane").getBoundingClientRect();
      const det = document.getElementById("detail").getBoundingClientRect();
      const btn = document.getElementById("dCloseBtn");
      const br = btn?.getBoundingClientRect();
      const dbg = document.getElementById("dbg");
      return {
        listW: Math.round(lp.width),
        detW: Math.round(det.width),
        detPos: getComputedStyle(document.getElementById("detail")).position,
        closeTxt: btn?.textContent?.trim(),
        closeVis: !!btn && br.width > 0 && br.height > 0,
        dbgHidden: dbg?.hidden,
      };
    });
    assert.ok(splitInfo.listW >= 350 && splitInfo.listW <= 370, `${width}×${height} 分欄左側清單須為 360px（實測 ${splitInfo.listW}px）`);
    assert.ok(splitInfo.detW > 450 && splitInfo.detPos === "static", `${width}×${height} 分欄右側個股面板須並排展開（${JSON.stringify(splitInfo)}）`);
    assert.equal(splitInfo.closeVis, true, `${width}×${height} 須顯示「✕ 回到寬表」按鈕`);
    assert.match(splitInfo.closeTxt, /回到寬表/);
    assert.equal(splitInfo.dbgHidden, true, `${width}×${height} 自選分欄模式不應顯示遮罩`);
    assert.ok(await noHOverflow(p), `${width}×${height} 分欄模式不可橫向溢位`);

    // 3. 點「✕ 回到寬表」回復寬表、清空 W.sel 並保留捲動位置
    await f.click("#dCloseBtn");
    await f.waitForFunction(() => document.getElementById("main").classList.contains("ia-watch-wide") && W.sel === null, null, { timeout: 5000 });
    await p.waitForTimeout(300);
    const yAfterBtn = await p.evaluate(() => window.scrollY);
    assert.ok(Math.abs(yAfterBtn - 220) <= 25, `${width}×${height} 回到寬表須保留捲動位置（預期 ~220，實測 ${yAfterBtn}）`);

    // 4. 再點個股並按 ESC 關閉，同樣清空 W.sel 並回到寬表
    await f.click('#wl [data-sel="2317"]');
    await f.waitForFunction(() => document.getElementById("main").classList.contains("ia-watch-split") && W.sel === "2317", null, { timeout: 10000 });
    await f.evaluate(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await f.waitForFunction(() => document.getElementById("main").classList.contains("ia-watch-wide") && W.sel === null, null, { timeout: 5000 });

    await ctx.close();
    assert.deepEqual(errs, []);
  }
});

test("PR1-D 1280×800 市場／研究（含 #research/congress）／資產 與 1024×768 窄桌機全區：600–640px 抽屜與 1024 單排不折行", async () => {
  // A. 1280×800：#research/congress 三級分頁展開不截斷、市場／研究／資產未選股全寬、點股滑出 600–640px 抽屜並可遮罩／ESC 關閉保留捲動
  {
    const { ctx, p, errs } = await openIa("index.html#research/congress", { width: 1280, height: 800 });
    await ctx.route("**/api/hot**", r => {
      const u = new URL(r.request().url());
      if (u.searchParams.get("type") === "rows") return r.fallback();
      r.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          ok: true, live: true, date: "2026-10-05", source: "測試排行",
          rows: Array.from({ length: 25 }, (_, i) => ({
            code: i === 0 ? "2330" : String(2300 + i),
            name: i === 0 ? "台積電" : "測試股" + i,
            price: 100 + i * 5, chg: 1.5, chgPct: 1.2, vol: 5000 + i * 100, value: 80 - i,
          })),
        }),
      });
    });
    const f = await watchFrame(p);
    await f.waitForFunction(() => W.lt === "cong" && !!document.getElementById("congSeg"), null, { timeout: 10000 });

    const congInfo = await f.evaluate(() => {
      const seg = document.getElementById("congSeg");
      const det = document.getElementById("detail");
      const lp = document.getElementById("listPane").getBoundingClientRect();
      return {
        listW: Math.round(lp.width),
        detDisp: getComputedStyle(det).display,
        segOverflow: seg ? seg.scrollWidth - seg.clientWidth : 999,
        btnCount: seg ? seg.querySelectorAll("button").length : 0,
      };
    });
    assert.ok(congInfo.listW > 950, `1280 #research/congress 須全寬（實測 ${congInfo.listW}px）`);
    assert.equal(congInfo.detDisp, "none", "1280 #research/congress 未選股須隱藏空白 #detail");
    assert.ok(congInfo.btnCount >= 7 && congInfo.segOverflow <= 2, `1280 #research/congress 三級分頁須完整展開不截斷（${JSON.stringify(congInfo)}）`);
    assert.ok(await noHOverflow(p), "1280 #research/congress 不可橫向溢位");

    // 切到市場排行（有 25 檔清單，確保頁面可捲動），確認點股開 600–640px 覆蓋式抽屜、遮罩關閉且保留捲動位置
    await p.evaluate(() => goTab("market/rank"));
    await f.waitForFunction(() => W.lt === "rank" && document.querySelectorAll("#wl .row").length >= 20, null, { timeout: 10000 });
    await p.waitForFunction(() => document.documentElement.scrollHeight > innerHeight + 300, null, { timeout: 10000 });
    await p.evaluate(() => scrollTo(0, 260));
    await p.waitForTimeout(150);
    await f.click('#wl [data-sel="2330"]');
    await f.waitForFunction(() => document.getElementById("main").classList.contains("show-detail") && W.sel === "2330", null, { timeout: 10000 });
    const drw = await f.evaluate(() => {
      const det = document.getElementById("detail");
      const r = det.getBoundingClientRect();
      return {
        pos: getComputedStyle(det).position,
        w: Math.round(r.width),
        dbgVis: !document.getElementById("dbg").hidden,
        listW: Math.round(document.getElementById("listPane").getBoundingClientRect().width),
      };
    });
    assert.equal(drw.pos, "fixed", "1280 市場區個股須為覆蓋式抽屜");
    assert.ok(drw.w >= 600 && drw.w <= 640, `1280 抽屜寬度須為 600–640px（實測 ${drw.w}px）`);
    assert.equal(drw.dbgVis, true, "1280 抽屜須附半透明遮罩");
    assert.ok(drw.listW > 950, `抽屜不可擠壓底層表格（實測 ${drw.listW}px）`);

    // 點遮罩關閉並保留捲動位置、清空 W.sel
    await f.click("#dbg", { position: { x: 40, y: 180 } });
    await f.waitForFunction(() => !document.getElementById("main").classList.contains("show-detail") && W.sel === null, null, { timeout: 5000 });
    await p.waitForTimeout(250);
    const yAfterBg = await p.evaluate(() => window.scrollY);
    assert.ok(Math.abs(yAfterBg - 260) <= 25, `點遮罩關閉須保留捲動位置（預期 ~260，實測 ${yAfterBg}）`);

    await ctx.close();
    assert.deepEqual(errs, []);
  }

  // B. 1024×768 窄桌機全區（含自選頁）：未選股寬表全寬；點股滑出 600–640px 抽屜不擠壓底層；抽屜內操作按鈕與「分時／CDP／放大」不可折成兩排
  {
    const { ctx, p, errs } = await openIa("index.html#watch/list", {
      width: 1024,
      height: 768,
      seed: { "watch:groups": [{ name: "自選", list: TEN_STOCKS }], "watch:gi": 0 },
    });
    const f = await watchFrame(p);
    await f.waitForFunction(() => W.lt === "watch" && document.querySelectorAll("#wl .row.wrow").length >= 10, null, { timeout: 10000 });
    const listBefore = await f.evaluate(() => Math.round(document.getElementById("listPane").getBoundingClientRect().width));
    assert.ok(listBefore > 900, `1024 自選未選股須全寬（實測 ${listBefore}px）`);
    assert.ok(await noHOverflow(p), "1024 自選寬表不可橫向溢位");

    await p.evaluate(() => { document.body.style.minHeight = "2200px"; scrollTo(0, 180); });
    await p.waitForTimeout(150);
    await f.click('#wl [data-sel="2330"]');
    await f.waitForFunction(() => document.getElementById("main").classList.contains("show-detail") && W.sel === "2330", null, { timeout: 10000 });
    await p.waitForTimeout(300);

    const d1024 = await f.evaluate(() => {
      const det = document.getElementById("detail");
      const dr = det.getBoundingClientRect();
      const actBtns = [...document.querySelectorAll("#secQuote .d-act .btn")].filter(b => !b.hidden && getComputedStyle(b).display !== "none" && b.getBoundingClientRect().width > 0);
      const actTops = actBtns.map(b => Math.round(b.getBoundingClientRect().top));
      const tsRow = [...document.querySelectorAll("#secTs .ph h2, #secTs #tsSeg button, #secTs #cdpBtn, #secTs #tsExpandBtn")].filter(el => !el.hidden && getComputedStyle(el).display !== "none" && el.getBoundingClientRect().width > 0);
      const tsTops = tsRow.map(el => Math.round(el.getBoundingClientRect().top));
      return {
        pos: getComputedStyle(det).position,
        w: Math.round(dr.width),
        listAfter: Math.round(document.getElementById("listPane").getBoundingClientRect().width),
        dbgVis: !document.getElementById("dbg").hidden,
        actCount: actBtns.length,
        actSpread: actTops.length ? Math.max(...actTops) - Math.min(...actTops) : 0,
        tsCount: tsRow.length,
        tsSpread: tsTops.length ? Math.max(...tsTops) - Math.min(...tsTops) : 0,
      };
    });
    assert.equal(d1024.pos, "fixed", "1024 自選點股須開啟覆蓋式抽屜");
    assert.ok(d1024.w >= 600 && d1024.w <= 640, `1024 抽屜寬度須在 600–640px（實測 ${d1024.w}px）`);
    assert.equal(d1024.dbgVis, true, "1024 抽屜須顯示半透明遮罩");
    assert.ok(Math.abs(d1024.listAfter - listBefore) <= 4, `1024 開抽屜不可擠壓底層寬表（${listBefore} -> ${d1024.listAfter}）`);
    assert.ok(d1024.actCount >= 6 && d1024.actSpread <= 4, `1024 抽屜操作按鈕列不可折成兩排（count=${d1024.actCount}, topSpread=${d1024.actSpread}px）`);
    assert.ok(d1024.tsCount >= 5 && d1024.tsSpread <= 6, `1024 抽屜「分時／CDP／放大」不可折成兩排（count=${d1024.tsCount}, topSpread=${d1024.tsSpread}px）`);
    assert.ok(await noHOverflow(p), "1024 抽屜開啟時不可橫向溢位");

    // 按 ESC 關閉抽屜、清空 W.sel 並保留底層捲動位置
    await f.evaluate(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await f.waitForFunction(() => !document.getElementById("main").classList.contains("show-detail") && W.sel === null, null, { timeout: 5000 });
    await p.waitForTimeout(250);
    const yAfterEsc = await p.evaluate(() => window.scrollY);
    assert.ok(Math.abs(yAfterEsc - 180) <= 25, `1024 ESC 關閉抽屜須保留捲動位置（預期 ~180，實測 ${yAfterEsc}）`);

    await ctx.close();
    assert.deepEqual(errs, []);
  }
});

test("PR1-D 市場今日 KPI 單行緊湊化、首屏露出法人資金流向雙欄長條圖與桌機滾輪無回歸", async () => {
  for (const [width, height] of [[1280, 800], [1440, 900]]) {
    const { ctx, p, errs } = await openIa("index.html#market/today", {
      width,
      height,
      seed: { heroOpen: false },
      time: new Date("2026-10-26T15:30:00+08:00"), // 盤後：預設進入資金工作區，呈現法人資金流向雙欄長條圖
    });
    const f = await watchFrame(p);
    await f.waitForFunction(() => W.lt === "today" && !!document.querySelector("#lx .td-kpi-row"), null, { timeout: 10000 });
    await f.evaluate(() => {
      // 注入一筆法人資金流向假資料以驗證雙欄長條圖直接露於首屏
      W.mf.days = [{
        date: "2026-10-26",
        tpex: true,
        rows: [
          ["2330", "台積電", 1050, 1.5, 12000, 1800, 300],
          ["2454", "聯發科", 1320, 2.1, 4500, 600, 100],
          ["2603", "長榮", 205, -2.4, -8500, -1200, -300],
          ["2881", "富邦金", 88, -1.2, -9200, -800, -200],
        ],
      }];
      W.mf.model = null;
      W.marketCenter = { workspace: "capital", auto: false };
      renderList();
    });
    await f.waitForSelector("#lx .mc-flow-columns", { timeout: 10000 });
    await p.waitForTimeout(250);

    const kpi = await f.evaluate(() => {
      const row = document.querySelector("#lx .td-kpi-row");
      const sbLeft = document.querySelector("#lx .dh-sb-left");
      const btns = document.querySelector("#lx .dh-title-btns");
      const items = [...document.querySelectorAll("#lx .td-market-summary .td-ms-item")];
      const flowCols = document.querySelector("#lx .mc-flow-columns");
      const rRow = row.getBoundingClientRect();
      const rLeft = sbLeft.getBoundingClientRect();
      const rBtns = btns.getBoundingClientRect();
      const rFlow = flowCols.getBoundingClientRect();
      const kids = [...document.querySelectorAll("#lx .td-page > *")].map(el => {
        const r = el.getBoundingClientRect();
        return `${el.tagName}.${el.className}(h=${Math.round(r.height)},top=${Math.round(r.top)},hid=${el.hidden})`;
      });
      return {
        kids,
        kpiH: Math.round(rRow.height),
        btnGapFromLeft: Math.round(rBtns.left - rLeft.right),
        sameLine: Math.abs(rBtns.top - rLeft.top) <= 10,
        maxItemW: Math.max(...items.map(el => Math.round(el.getBoundingClientRect().width))),
        flowTop: Math.round(rFlow.top),
        flowColsCount: flowCols.children.length,
        flowSideBySide: flowCols.children.length === 2 && Math.abs(flowCols.children[0].getBoundingClientRect().top - flowCols.children[1].getBoundingClientRect().top) <= 6,
      };
    });
    const outer = await p.evaluate(() => ({ frameTop: document.getElementById("watchFrame").getBoundingClientRect().top, H: innerHeight }));
    const flowViewportTop = outer.frameTop + kpi.flowTop;

    assert.ok(kpi.kpiH > 0 && kpi.kpiH <= 56, `${width}×${height} 市場今日 KPI 條須單行緊湊 <= 56px（實測 ${kpi.kpiH}px）`);
    assert.ok(kpi.sameLine && kpi.btnGapFromLeft >= 0 && kpi.btnGapFromLeft <= 40, `${width}×${height} 操作鈕須緊貼狀態列左側分組而非飄在右側（gap=${kpi.btnGapFromLeft}px）`);
    assert.ok(kpi.maxItemW < 420, `${width}×${height} 今日摘要項目不可為 560px 巨型空卡（實測最大 ${kpi.maxItemW}px）`);
    assert.equal(kpi.flowSideBySide, true, `${width}×${height} 法人資金流向須為雙欄並排長條圖`);
    assert.ok(flowViewportTop < outer.H - 120, `${width}×${height} 首屏須直接露出法人資金流向雙欄長條圖（viewportTop=${Math.round(flowViewportTop)}px / H=${outer.H}px, frameTop=${Math.round(outer.frameTop)}, flowTop=${kpi.flowTop}, kids=${kpi.kids.join(" | ")}）`);
    assert.ok(await noHOverflow(p), `${width}×${height} #market/today 不可橫向溢位`);

    // 桌機中央滾輪無回歸：仍可帶動外層頁面捲動
    if (width === 1280) {
      await p.evaluate(() => { document.body.style.minHeight = "2400px"; scrollTo(0, 0); });
      const box = await p.locator("#watchFrame").boundingBox();
      await p.mouse.move(box.x + box.width / 2, Math.min(box.y + 260, 480));
      await p.mouse.wheel(0, 450);
      await p.waitForFunction(() => window.scrollY > 0, null, { timeout: 5000 });
    }

    await ctx.close();
    assert.deepEqual(errs, []);
  }
});

test("PR1-D 相容保護：390×844 手機維持單頁切換與 >= 4 檔首屏；獨立 watch.html 維持既有雙欄", async () => {
  // 390×844 手機 IA-B
  {
    const { ctx, p, errs } = await openIa("index.html#watch/list", {
      width: 390,
      height: 844,
      touch: true,
      seed: { "watch:groups": [{ name: "自選", list: TEN_STOCKS }], "watch:gi": 0 },
    });
    const f = await watchFrame(p);
    await f.waitForFunction(() => W.lt === "watch" && document.querySelectorAll("#wl .row").length >= 10, null, { timeout: 10000 });
    const mob = await f.evaluate(() => ({
      wideHeadHidden: document.getElementById("wlHead").hidden,
      hasWideRow: document.querySelectorAll("#wl .row.wrow").length,
      sel: W.sel,
      rowBoxes: [...document.querySelectorAll("#wl > li")].map(li => { const r = li.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: r.height }; }),
    }));
    const outer = await p.evaluate(() => {
      const wf = document.getElementById("watchFrame").getBoundingClientRect();
      const tb = document.querySelector(".tabbar");
      const tbTop = tb && getComputedStyle(tb).display !== "none" ? tb.getBoundingClientRect().top : innerHeight;
      return { frameTop: wf.top, visBottom: Math.min(innerHeight, tbTop) };
    });
    const vis = mob.rowBoxes.filter(r => r.h > 0 && outer.frameTop + r.top >= 0 && outer.frameTop + r.bottom <= outer.visBottom + 2).length;
    assert.equal(mob.wideHeadHidden, true, "390 手機不啟用桌機寬表表頭");
    assert.equal(mob.hasWideRow, 0, "390 手機維持既有手機列");
    assert.equal(mob.sel, null, "390 手機未選股不自動設定 W.sel");
    assert.ok(vis >= 4, `390×844 首屏須維持露出 >= 4 檔（實測 ${vis} 檔）`);
    assert.ok(await noHOverflow(p), "390 手機不可橫向溢位");

    await f.click('#wl [data-sel="2330"]');
    await f.waitForFunction(() => W.sel === "2330" && document.getElementById("main").classList.contains("show-detail"), null, { timeout: 10000 });
    await f.click("#backBtn");
    await f.waitForFunction(() => !document.getElementById("main").classList.contains("show-detail"), null, { timeout: 5000 });
    await ctx.close();
    assert.deepEqual(errs, []);
  }

  // 獨立 watch.html（非 ia=b）相容保護
  {
    const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 1280 });
    const sa = await p.evaluate(() => ({
      iaB: IA_B,
      sel: W.sel,
      detDisp: getComputedStyle(document.getElementById("detail")).display,
      wide: document.getElementById("main").classList.contains("wide"),
    }));
    assert.equal(sa.iaB, false);
    assert.ok(!!sa.sel, "獨立 watch.html 桌面維持自動選股相容");
    assert.notEqual(sa.detDisp, "none", "獨立 watch.html 桌面維持右側個股面板可見");
    assert.equal(sa.wide, false, "獨立 watch.html 自選維持雙欄");
    await ctx.close();
    assert.deepEqual(errs, []);
  }
});
