// Phase 1C（PR1-C）回歸測試：
// (a) 在學堂／存股按 #gsTop 與 / 開啟外層覆蓋式 #gsDlg 時，#watchFrame src 仍為空（零輪詢啟動），#view-watch 維持 [hidden]，按 ESC／取消／點遮罩原地保留（不跳頁、捲動位置不變）
// (b) #gsDlg 選個股正確打開該股，且「‹ 回學堂」可回原處；空狀態快捷膠囊（13F 機構、預測市場、財報比較、供應鏈、台美前 20 大）皆可直達
// (c) 平級切換五主分頁與學堂內平級切換 3 次，#navBackFab 保持 hidden（手機品牌字標不被擠掉）且瀏覽器上一頁可退回
// (d) kline:watch:stocks2 不存在時只打 1 次 /api/stocks，有快取時打 0 次
// (e) 外層 KLGsCore 與內層 watch.html 的 gsHits / gsNavHits 結果一致；內層放大鏡／/ 送 gs-open，＋加股維持 gsAdd，獨立 watch.html?gs=1 相容
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, watchFrame, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

test("PR1-C (a)：學堂與存股開 #gsDlg 不載入 #watchFrame、零輪詢，ESC／取消／遮罩原地保留捲動位置（390／1280）", async () => {
  for (const [width, touch] of [[390, true], [1280, false]]) {
    const { ctx, p, errs } = await open(B, S.url, "index.html#learn", { width, touch });
    await p.waitForSelector("#gsTop", { state: "visible", timeout: 10000 });

    // 先在頁首點 #gsTop 開啟外層 #gsDlg，再點「取消」關閉
    await p.click("#gsTop");
    await p.waitForFunction(() => $("#gsDlg")?.open === true, null, { timeout: 5000 });

    const st1 = await p.evaluate(() => ({
      zone: CUR_ZONE,
      sub: CUR_SUB,
      watchSrc: $("#watchFrame")?.getAttribute("src") || "",
      watchInited: !!inited.watch,
      watchHidden: $("#view-watch")?.hidden === true,
      zIndex: Number(getComputedStyle($("#gsDlg")).zIndex || 0),
    }));
    assert.equal(st1.zone, "school", `${width}px 開搜尋不可切離學堂`);
    assert.equal(st1.sub, "learn", `${width}px 開搜尋不可切離課程`);
    assert.equal(st1.watchSrc, "", `${width}px #watchFrame src 必須為空（零輪詢）`);
    assert.equal(st1.watchInited, false, `${width}px inited.watch 必須為 false`);
    assert.equal(st1.watchHidden, true, `${width}px #view-watch 必須維持 [hidden]`);
    assert.ok(st1.zIndex >= 60, `${width}px #gsDlg z-index 須 >= 60（實測 ${st1.zIndex}）`);
    assert.ok(await noHOverflow(p), `${width}px 開啟 #gsDlg 不可橫向溢位`);

    await p.click("#gsDlgClose");
    await p.waitForFunction(() => $("#gsDlg")?.open === false, null, { timeout: 5000 });
    assert.equal(await p.evaluate(() => $("#watchFrame")?.getAttribute("src") || ""), "", `${width}px 點取消後仍不得載入 #watchFrame`);

    // 捲動一段距離後按 / 開啟（桌機另外也驗 sticky #gsTop 點擊），按 ESC 關閉：原地保留捲動位置
    const scrollTarget = await p.evaluate(() => {
      window.scrollTo(0, 320);
      return Math.round(window.scrollY);
    });
    assert.ok(scrollTarget >= 200, `${width}px 學堂應可向下捲動（實測 ${scrollTarget}）`);

    await p.keyboard.press("/");
    await p.waitForFunction(() => $("#gsDlg")?.open === true, null, { timeout: 5000 });
    await p.keyboard.press("Escape");
    await p.waitForFunction(() => $("#gsDlg")?.open === false, null, { timeout: 5000 });
    assert.deepEqual(
      await p.evaluate(() => [CUR_ZONE, CUR_SUB, $("#watchFrame")?.getAttribute("src") || "", Math.round(window.scrollY)]),
      ["school", "learn", "", scrollTarget],
      `${width}px / + ESC 關閉後須留在學堂、原捲動位置不變、#watchFrame 仍未載入`
    );

    if (width >= 641) {
      await p.click("#gsTop");
      await p.waitForFunction(() => $("#gsDlg")?.open === true, null, { timeout: 5000 });
      await p.keyboard.press("Escape");
      await p.waitForFunction(() => $("#gsDlg")?.open === false, null, { timeout: 5000 });
      assert.equal(await p.evaluate(() => Math.round(window.scrollY)), scrollTarget, `${width}px 桌機捲動後點 sticky #gsTop 再 ESC 捲動位置不變`);
    }

    await ctx.close(); assert.deepEqual(errs, []);

    const sav = await open(B, S.url, "index.html#asset/savings", { width, touch });
    await sav.p.waitForSelector("#savingsFrame", { timeout: 10000 });
    await sav.p.click("#gsTop");
    await sav.p.waitForFunction(() => $("#gsDlg")?.open === true, null, { timeout: 5000 });
    assert.deepEqual(
      await sav.p.evaluate(() => [CUR_ZONE, CUR_SUB, $("#watchFrame")?.getAttribute("src") || "", !!inited.watch, $("#view-watch").hidden]),
      ["asset", "savings", "", false, true],
      `${width}px 存股開搜尋嚴禁初始化 #watchFrame`
    );
    // 點遮罩關閉（桌機點左上角；手機點最下方遮罩區）
    const clickPt = width >= 641 ? [8, 8] : [Math.round(width / 2), 820];
    await sav.p.mouse.click(clickPt[0], clickPt[1]);
    await sav.p.waitForFunction(() => $("#gsDlg")?.open === false, null, { timeout: 5000 });
    assert.deepEqual(
      await sav.p.evaluate(() => [CUR_ZONE, CUR_SUB, $("#watchFrame")?.getAttribute("src") || ""]),
      ["asset", "savings", ""],
      `${width}px 點遮罩關閉後留在存股且未載入 #watchFrame`
    );
    await sav.ctx.close(); assert.deepEqual(sav.errs, []);
  }
});

test("PR1-C (b)：#gsDlg 選個股打開該股並可「‹ 回學堂」回原位；空狀態 5 顆快捷膠囊全可直達", async () => {
  const { ctx, p, errs } = await open(B, S.url, "index.html#learn", { width: 390, touch: true });
  await p.evaluate(() => window.scrollTo(0, 260));
  const y0 = await p.evaluate(() => Math.round(window.scrollY));
  assert.ok(y0 >= 200, `學堂應已捲動至 ${y0}`);

  // 以 / 鍵開啟搜尋（不觸發 Playwright 把 static #gsTop 捲回 y=0），驗證選股後回學堂還原捲動位置
  await p.keyboard.press("/");
  await p.waitForFunction(() => $("#gsDlg")?.open === true, null, { timeout: 5000 });

  // 驗證空狀態 5 顆快捷膠囊都存在
  const quickLabels = await p.evaluate(() => [...$("#gsDlgQuick").querySelectorAll(".gs-dlg-pill")].map(b => b.textContent.trim()));
  assert.deepEqual(quickLabels, ["13F 機構", "預測市場", "財報比較", "供應鏈", "台美前 20 大"]);

  // 輸入 2330 並選取
  await p.fill("#gsDlgInput", "2330");
  await p.waitForSelector('#gsDlgList [data-gs="2330"]', { timeout: 5000 });
  await p.click('#gsDlgList [data-gs="2330"]');
  await p.waitForFunction(() => $("#gsDlg")?.open === false, null, { timeout: 5000 });

  const f = await watchFrame(p);
  await f.waitForFunction(() => W.sel === "2330" && $("#main").classList.contains("show-detail"), null, { timeout: 10000 });
  await p.waitForFunction(() => !$("#navBackFab")?.hidden && /回學堂/.test($("#navBackFab").textContent), null, { timeout: 5000 });

  // 點「‹ 回學堂」回到學堂且 #navBackFab 收起、捲動回到原位
  await p.click("#navBackFab");
  await p.waitForFunction(() => CUR_ZONE === "school" && CUR_SUB === "learn" && $("#navBackFab").hidden, null, { timeout: 10000 });
  if (y0 > 0) {
    await p.waitForFunction(target => Math.abs(window.scrollY - target) <= 40, y0, { timeout: 3000 });
  }

  // 驗證 5 顆空狀態快捷膠囊逐一直達
  const quickChecks = [
    ["13F 機構", "research", "congress", () => W.lt === "cong"],
    ["預測市場", "market", "global", () => W.lt === "mkt" && W.mkReg === "poly"],
    ["財報比較", "research", "earnings", () => W.lt === "earn"],
    ["供應鏈", "research", "supply", () => W.lt === "ind"],
  ];
  for (const [label, z, s, frameCheck] of quickChecks) {
    await p.click("#gsTop");
    await p.waitForFunction(() => $("#gsDlg")?.open === true, null, { timeout: 5000 });
    await p.click(`#gsDlgQuick button:has-text("${label}")`);
    await p.waitForFunction(() => $("#gsDlg")?.open === false, null, { timeout: 5000 });
    await p.waitForFunction(([zz, ss]) => CUR_ZONE === zz && CUR_SUB === ss, [z, s], { timeout: 10000 });
    await f.waitForFunction(frameCheck, null, { timeout: 10000 });
  }

  // 台美前 20 大：直達市場排行並開啟 #top20Sheet
  await p.click("#gsTop");
  await p.waitForFunction(() => $("#gsDlg")?.open === true, null, { timeout: 5000 });
  await p.click('#gsDlgQuick button:has-text("台美前 20 大")');
  await p.waitForFunction(() => $("#gsDlg")?.open === false && CUR_ZONE === "market" && CUR_SUB === "rank", null, { timeout: 10000 });
  await f.waitForFunction(() => !$("#top20Sheet").hidden, null, { timeout: 10000 });
  await f.click("[data-t20-close]");
  await f.waitForFunction(() => $("#top20Sheet").hidden, null, { timeout: 5000 });

  await ctx.close(); assert.deepEqual(errs, []);
});

test("PR1-C (c)：平級切換五主分頁與學堂子分頁 3 次不出現 #navBackFab、手機品牌字標不隱藏且瀏覽器上一頁可退回", async () => {
  for (const [width, touch] of [[390, true], [1280, false]]) {
    const { ctx, p, errs } = await open(B, S.url, "index.html#market/today", { width, touch });
    await watchFrame(p);

    const assertNoBack = async step => {
      const st = await p.evaluate(() => ({
        backShown: !!$("#navBackFab") && !$("#navBackFab").hidden,
        navbackOn: $(".top-inner").classList.contains("navback-on"),
        brandVis: getComputedStyle($(".brand .bl-t")).display !== "none",
      }));
      assert.equal(st.backShown, false, `${width}px ${step} 平級切換不可顯示 #navBackFab`);
      assert.equal(st.navbackOn, false, `${width}px ${step} 平級切換不可加 .navback-on`);
      assert.equal(st.brandVis, true, `${width}px ${step} 品牌字標不可被擠掉`);
    };

    // 平級切換五主分頁
    for (const tab of ["watch", "research", "asset", "school"]) {
      await p.click(`#tab-btn-${tab}`);
      await p.waitForFunction(z => CUR_ZONE === z, tab, { timeout: 10000 });
      await assertNoBack(`tabs->${tab}`);
    }

    // 學堂內平級切換 3 次子分頁
    for (const sub of ["lab", "shot", "practice"]) {
      await p.click(`#schoolNav [data-tab="${sub}"]`);
      await p.waitForFunction(s => (s === "practice" ? ["challenge", "quiz", "draw"].includes(CUR_SUB) : CUR_SUB === s), sub, { timeout: 10000 });
      await assertNoBack(`schoolNav->${sub}`);
    }

    // 驗證瀏覽器上一頁仍可逐層退回（practice -> shot -> lab -> learn）
    await p.goBack();
    await p.waitForFunction(() => CUR_SUB === "shot", null, { timeout: 5000 });
    await assertNoBack("goBack->shot");

    await p.goBack();
    await p.waitForFunction(() => CUR_SUB === "lab", null, { timeout: 5000 });
    await assertNoBack("goBack->lab");

    await p.goBack();
    await p.waitForFunction(() => CUR_SUB === "learn", null, { timeout: 5000 });
    await assertNoBack("goBack->learn");

    // 深入操作（點「到圖表實驗室」按鈕 #lessonLab）仍維持 d+1 並顯示「‹ 返回」
    await p.click("#lessonLab");
    await p.waitForFunction(() => CUR_SUB === "lab" && !$("#navBackFab")?.hidden, null, { timeout: 5000 });
    await p.click("#navBackFab");
    await p.waitForFunction(() => CUR_SUB === "learn" && $("#navBackFab").hidden, null, { timeout: 5000 });

    await ctx.close(); assert.deepEqual(errs, []);
  }
});

test("PR1-C (d)：kline:watch:stocks2 缺快取只打 1 次 /api/stocks 並寫回共用格式；有快取時打 0 次", async () => {
  const MOCK_STOCKS = [["2330", "台積電", "上市"], ["2317", "鴻海", "上市"], ["0050", "元大台灣50", "上市"]];
  // 情況 1：無快取 -> 只打 1 次 /api/stocks，後續再開與進 watch.html 都共用快取（0 次新增）
  {
    const { ctx, p, errs } = await open(B, S.url, "index.html#learn", { width: 1280 });
    await ctx.route("**/api/stocks", r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, list: MOCK_STOCKS }) }));
    let stocksReqs = 0;
    p.on("request", req => { if (/\/api\/stocks(\?|$)/.test(req.url())) stocksReqs++; });
    await p.evaluate(() => { localStorage.removeItem("kline:watch:stocks2"); GS_STOCKS = null; });

    await p.click("#gsTop");
    await p.waitForFunction(() => $("#gsDlg")?.open === true, null, { timeout: 5000 });
    await p.waitForFunction(() => {
      try { const v = JSON.parse(localStorage.getItem("kline:watch:stocks2") || "null"); return Array.isArray(v?.list) && v.list.length > 0 && typeof v.at === "number"; }
      catch { return false; }
    }, null, { timeout: 5000 });
    assert.equal(stocksReqs, 1, "無快取時開啟 #gsDlg 應只呼叫 /api/stocks 1 次");

    // 關閉再開 #gsDlg：仍為 1 次
    await p.keyboard.press("Escape");
    await p.click("#gsTop");
    await p.waitForFunction(() => $("#gsDlg")?.open === true, null, { timeout: 5000 });
    await p.waitForTimeout(200);
    assert.equal(stocksReqs, 1, "同工作階段再開 #gsDlg 不應重打 /api/stocks");

    // 切到 watch/list 載入 watch.html：應直接讀共用快取，不重打 /api/stocks
    await p.keyboard.press("Escape");
    await p.click("#tab-btn-watch");
    await watchFrame(p);
    await p.waitForTimeout(400);
    assert.equal(stocksReqs, 1, "watch.html 載入時應共用 kline:watch:stocks2（0 次額外 /api/stocks）");
    await ctx.close(); assert.deepEqual(errs, []);
  }

  // 情況 2：已有 24 小時內有效快取 -> 打 0 次 /api/stocks
  {
    const { ctx, p, errs } = await open(B, S.url, "index.html#learn", { width: 1280 });
    await ctx.route("**/api/stocks", r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, list: MOCK_STOCKS }) }));
    let stocksReqs = 0;
    p.on("request", req => { if (/\/api\/stocks(\?|$)/.test(req.url())) stocksReqs++; });
    await p.evaluate(list => {
      localStorage.setItem("kline:watch:stocks2", JSON.stringify({ at: Date.now(), list }));
      GS_STOCKS = null;
    }, MOCK_STOCKS);

    await p.click("#gsTop");
    await p.waitForFunction(() => $("#gsDlg")?.open === true, null, { timeout: 5000 });
    await p.fill("#gsDlgInput", "台積");
    await p.waitForSelector('#gsDlgList [data-gs="2330"]', { timeout: 5000 });
    await p.waitForTimeout(200);
    assert.equal(stocksReqs, 0, "有有效 kline:watch:stocks2 快取時應打 0 次 /api/stocks");
    await ctx.close(); assert.deepEqual(errs, []);
  }
});

test("PR1-C (e)：外層與 watch.html 共用比對結果一致；內層放大鏡叫起外層 #gsDlg；獨立 watch.html?gs=1 相容", async () => {
  const { ctx, p, errs } = await open(B, S.url, "index.html#watch/list", { width: 1280 });
  await ctx.route("**/api/stocks", r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, list: [["2330", "台積電", "上市"], ["2317", "鴻海", "上市"], ["0050", "元大台灣50", "上市"]] }) }));
  const f = await watchFrame(p);
  await f.evaluate(() => { W.stocks = null; return loadStocks(); });
  await f.waitForFunction(() => Array.isArray(W.stocks) && Array.isArray(W.iaIdx) && W.iaIdx.length > 20, null, { timeout: 10000 });

  // 驗證兩邊對多組查詢的比對結果完全一致
  for (const q of ["2330", "台積", "nvda", "法人", "蠟燭", "13F"]) {
    const outerStock = await p.evaluate(qq => KLGsCore.gsHits(qq, { stocks: store.get("watch:stocks2")?.list || null, names: store.get("watch:names") || {} }), q);
    const innerStock = await f.evaluate(qq => gsHits(qq), q);
    assert.deepEqual(outerStock.map(x => x[0]), innerStock.map(x => x[0]), `「${q}」個股比對結果須一致`);

    const outerNav = await p.evaluate(qq => KLGsCore.gsNavHits(qq, iaIndex()), q);
    const innerNav = await f.evaluate(qq => gsNavHits(qq), q);
    assert.deepEqual(outerNav.map(x => x.r || x.l), innerNav.map(x => x.r || x.l), `「${q}」功能／課程比對結果須一致`);
  }

  // 嵌入模式下內層放大鏡觸發點（[data-gsearch]）改叫外層 #gsDlg
  await f.evaluate(() => document.querySelector("#lTabs [data-gsearch]").click());
  await p.waitForFunction(() => $("#gsDlg")?.open === true, null, { timeout: 5000 });
  assert.equal(await f.evaluate(() => $("#gsearch").hidden), true, "嵌入模式內層放大鏡應叫外層 #gsDlg，而非內層 #gsearch");
  await p.keyboard.press("Escape");
  await ctx.close(); assert.deepEqual(errs, []);

  // 獨立 watch.html?gs=1 仍相容開啟內層搜尋面板
  const sa = await open(B, S.url, "watch.html?gs=1", { width: 390, touch: true });
  await sa.p.waitForFunction(() => !$("#gsearch").hidden, null, { timeout: 10000 });
  await sa.ctx.close(); assert.deepEqual(sa.errs, []);
});
