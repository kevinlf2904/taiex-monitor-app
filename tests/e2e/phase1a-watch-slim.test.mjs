// PR1-A（Phase 1）回歸測試：
// 1. 桌機 1280 iframe 正中央滑鼠滾輪可捲動外層頁面（overscroll-behavior: auto）
// 2. 嵌入模式隱藏重複指數列 .l-ix，且 watch-top 捲動定位正常
// 3. 「前 20 大」去重且僅在自選／市場排行顯示（研究、資產等分區隱藏）
// 4. 自選 #lTools 瘦身單排（≤40px）、嵌入隱藏 #searchBox 並於 #groups 最右側提供「＋加股」（獨立頁保留 #searchBox）
// 5. L3 膠囊 Pill、L4 個股財務輕量分段條（~30px）、390 直達 #market/global/poly 自動置中與淡出遮罩
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, watchFrame, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

test("PR1-A：嵌入模式隱藏 .l-ix、前 20 大僅在自選／排行單一顯示，且獨立 watch.html 保留 #searchBox", async () => {
  for (const [width, touch] of [[390, true], [1280, false]]) {
    const { ctx, p, errs } = await open(B, S.url, "index.html#watch/list", { width, touch });
    const f = await watchFrame(p);
    await f.waitForFunction(() => W.lt === "watch" && !!document.querySelector("#sortSel"), null, { timeout: 10000 });

    const checkState = () => f.evaluate(() => {
      const vis = el => {
        if (!el || el.hidden) return false;
        const s = getComputedStyle(el);
        if (s.display === "none" || s.visibility === "hidden") return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      };
      const ix = document.querySelector(".l-ix");
      const sb = document.querySelector("#searchBox");
      const t20Vis = [...document.querySelectorAll("[data-top20]")].filter(vis).length;
      const tools = document.querySelector("#lTools");
      const tr = tools ? tools.getBoundingClientRect() : null;
      const wcol = document.querySelector("#wcolSeg");
      const grpAdd = document.querySelector("#groups .grp-add");
      return {
        ixVis: vis(ix),
        sbVis: vis(sb),
        t20Vis,
        toolsH: tr ? Math.round(tr.height) : 0,
        wcolClipped: wcol ? wcol.scrollWidth > wcol.clientWidth + 2 : false,
        grpAddVis: vis(grpAdd),
      };
    });

    // 自選清單：.l-ix 與 #searchBox 不可見、前 20 大恰好 1 顆、#lTools <= 40px、#wcolSeg 不裁切、#groups 有「＋加股」
    const wSt = await checkState();
    assert.equal(wSt.ixVis, false, `${width}px 嵌入模式 .l-ix 必須隱藏`);
    assert.equal(wSt.sbVis, false, `${width}px 嵌入模式 #searchBox 必須隱藏`);
    assert.equal(wSt.t20Vis, 1, `${width}px 自選清單可見前 20 大入口應恰好 1 顆`);
    assert.ok(wSt.toolsH > 0 && wSt.toolsH <= 40, `${width}px 自選 #lTools 高度須 <= 40px（實測 ${wSt.toolsH}px）`);
    assert.equal(wSt.wcolClipped, false, `${width}px 自選欄位視圖 4 顆按鈕不可裁切溢出`);
    assert.equal(wSt.grpAddVis, true, `${width}px 嵌入模式群組列最右側應有「＋加股」按鈕`);
    assert.ok(await noHOverflow(p), `${width}px watch/list 不可橫向溢位`);

    // 點擊「＋加股」可開啟全域搜尋加入自選，按取消關閉
    await f.click("#groups .grp-add");
    await f.waitForFunction(() => !$("#gsearch").hidden, null, { timeout: 5000 });
    await f.click("[data-gsclose]");
    await f.waitForFunction(() => $("#gsearch").hidden, null, { timeout: 5000 });

    // 市場排行：前 20 大恰好 1 顆，點擊可開 #top20Sheet；.l-ix 隱藏
    await p.evaluate(() => goTab("market/rank"));
    await f.waitForFunction(() => W.lt === "rank", null, { timeout: 10000 });
    const rSt = await checkState();
    assert.equal(rSt.ixVis, false, `${width}px market/rank .l-ix 不可見`);
    assert.equal(rSt.t20Vis, 1, `${width}px market/rank 可見前 20 大入口應恰好 1 顆`);
    await f.click('#t20Row [data-top20]');
    await f.waitForFunction(() => !$("#top20Sheet").hidden, null, { timeout: 5000 });
    await f.evaluate(() => document.querySelector("[data-t20-close]").click());
    await f.waitForFunction(() => $("#top20Sheet").hidden, null, { timeout: 5000 });

    // 研究區、資產區、市場非排行區：.l-ix 不可見、前 20 大不可見（0 顆）
    for (const [route, wantLt] of [["research/congress", "cong"], ["research/screen", "screen"], ["asset/overview", "hold"], ["market/today", "today"], ["market/tw", "mkt"]]) {
      await p.evaluate(r => goTab(r), route);
      await f.waitForFunction(lt => W.lt === lt, wantLt, { timeout: 10000 });
      const st = await checkState();
      assert.equal(st.ixVis, false, `${width}px ${route} .l-ix 不可見`);
      assert.equal(st.t20Vis, 0, `${width}px ${route} 不應顯示前 20 大入口（實測 ${st.t20Vis}）`);
    }

    // 驗證外層 watch-top 捲動定位仍正常
    await p.evaluate(() => scrollTo(0, 400));
    await f.evaluate(() => post({ type: "watch-top", y: 0 }));
    await p.waitForFunction(() => scrollY <= 4, null, { timeout: 5000 });

    await ctx.close(); assert.deepEqual(errs, []);
  }

  // 獨立 watch.html 保留 #searchBox、單一前 20 大入口在 #lTabs、.t20-iab-row 隱藏
  {
    const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 390, touch: true });
    await p.waitForFunction(() => W.lt === "watch" && !!document.querySelector("#sortSel"), null, { timeout: 10000 });
    const sa = await p.evaluate(() => {
      const vis = el => !!el && !el.hidden && getComputedStyle(el).display !== "none" && el.getBoundingClientRect().height > 0;
      return {
        sbVis: vis(document.querySelector("#searchBox")),
        t20RowVis: vis(document.querySelector("#t20Row")),
        t20Vis: [...document.querySelectorAll("[data-top20]")].filter(vis).length,
        grpAdd: document.querySelectorAll("#groups .grp-add").length,
        toolsH: Math.round(document.querySelector("#lTools").getBoundingClientRect().height),
      };
    });
    assert.equal(sa.sbVis, true, "獨立 watch.html 必須保留 #searchBox");
    assert.equal(sa.t20RowVis, false, "獨立 watch.html 不顯示 .t20-iab-row");
    assert.equal(sa.t20Vis, 1, "獨立 watch.html 在 #lTabs 保留單一前 20 大入口");
    assert.equal(sa.grpAdd, 0, "獨立 watch.html 群組列不重複加入＋加股");
    assert.ok(sa.toolsH > 0 && sa.toolsH <= 40, `獨立 watch.html #lTools 高度 <= 40px（實測 ${sa.toolsH}px）`);
    await ctx.close(); assert.deepEqual(errs, []);
  }
});

test("PR1-A：桌機 1280 滑鼠在 watchFrame 正中央滾輪可捲動外層頁面，且 overscroll-behavior 規則正確", async () => {
  const { ctx, p, errs } = await open(B, S.url, "index.html#watch/list", { width: 1280 });
  const f = await watchFrame(p);
  await f.waitForFunction(() => W.lt === "watch" && document.querySelectorAll("#wl li").length > 0, null, { timeout: 10000 });

  // 檢查 CSS 規則：html/body 為 overscroll-behavior: auto；.fscroll / .hg-wrap 為 x: contain, y: auto
  const cssCheck = await f.evaluate(() => {
    const htmlOs = getComputedStyle(document.documentElement).overscrollBehavior;
    const bodyOs = getComputedStyle(document.body).overscrollBehavior;
    const probe = (cls) => {
      const d = document.createElement("div"); d.className = cls; document.body.append(d);
      const s = getComputedStyle(d); const out = { x: s.overscrollBehaviorX, y: s.overscrollBehaviorY }; d.remove(); return out;
    };
    return { htmlOs, bodyOs, fscroll: probe("fscroll"), hgWrap: probe("hg-wrap") };
  });
  assert.equal(cssCheck.htmlOs, "auto", "嵌入 html overscroll-behavior 須為 auto");
  assert.equal(cssCheck.bodyOs, "auto", "嵌入 body overscroll-behavior 須為 auto");
  assert.deepEqual(cssCheck.fscroll, { x: "contain", y: "auto" }, ".fscroll 須鎖橫放縱");
  assert.deepEqual(cssCheck.hgWrap, { x: "contain", y: "auto" }, ".hg-wrap 須鎖橫放縱");

  // 切到長頁（market/tw）確保外層可捲動，將滑鼠停在 watchFrame 正中央並轉動滾輪
  await p.evaluate(() => goTab("market/tw"));
  await f.waitForFunction(() => W.lt === "mkt", null, { timeout: 10000 });
  await p.waitForFunction(() => document.documentElement.scrollHeight > innerHeight + 200, null, { timeout: 10000 });
  await p.evaluate(() => scrollTo(0, 0));

  const frameBox = await p.locator("#watchFrame").boundingBox();
  assert.ok(frameBox && frameBox.width > 600, "桌機 1280 應有寬廣的 #watchFrame");
  const cx = frameBox.x + frameBox.width / 2;
  const cy = Math.min(frameBox.y + 300, 500);
  await p.mouse.move(cx, cy);
  await p.mouse.wheel(0, 500);
  await p.waitForFunction(() => window.scrollY > 0, null, { timeout: 5000 });
  const scrolledY = await p.evaluate(() => window.scrollY);
  assert.ok(scrolledY > 0, `桌機 1280 在 watchFrame 正中央轉滾輪應捲動外層頁面（實測 scrollY=${scrolledY}）`);

  await ctx.close(); assert.deepEqual(errs, []);
});

test("PR1-A：390 直達 #market/global/poly 選中膠囊在視窗內可見，L3 膠囊與個股 L4 分段條層級清楚且有淡出", async () => {
  const { ctx, p, errs } = await open(B, S.url, "index.html#market/global/poly", { width: 390, touch: true });
  const f = await watchFrame(p);
  await f.waitForFunction(() => W.lt === "mkt" && W.mkReg === "poly" && !!document.querySelector('.mkreg .mkseg [data-v="poly"][aria-pressed="true"]'), null, { timeout: 10000 });
  await p.waitForTimeout(250);

  const polyCheck = await f.evaluate(() => {
    const bar = document.querySelector(".mkreg .mkseg");
    const btn = bar?.querySelector('[data-v="poly"]');
    const br = bar.getBoundingClientRect(), ar = btn.getBoundingClientRect();
    const bs = getComputedStyle(btn), after = getComputedStyle(btn, "::after");
    return {
      barLeft: Math.round(br.left), barRight: Math.round(br.right),
      btnLeft: Math.round(ar.left), btnRight: Math.round(ar.right),
      btnH: Math.round(ar.height),
      radius: parseFloat(bs.borderTopLeftRadius),
      afterDisplay: after.display,
      scrollLeft: Math.round(bar.scrollLeft),
      hasFade: bar.classList.contains("hs-l") || bar.classList.contains("hs-r"),
      overflows: bar.scrollWidth > bar.clientWidth + 4,
    };
  });
  assert.ok(polyCheck.btnLeft >= polyCheck.barLeft - 2 && polyCheck.btnRight <= polyCheck.barRight + 2,
    `390 直達 #market/global/poly 時「預測市場」須在視窗內可見：${JSON.stringify(polyCheck)}`);
  assert.ok(polyCheck.radius >= 16, `L3 分頁須為圓角膠囊（實測 radius=${polyCheck.radius}px）`);
  assert.equal(polyCheck.afterDisplay, "none", "L3 膠囊不可再帶與 #zoneNav 撞臉的底線 ::after");
  assert.ok(polyCheck.btnH >= 44, `手機 L3 膠囊觸控熱區須 >= 44px（實測 ${polyCheck.btnH}px）`);
  if (polyCheck.overflows) assert.equal(polyCheck.hasFade, true, "橫向溢位時須加上淡出遮罩類別");
  assert.ok(await noHOverflow(p), "390 #market/global/poly 不可橫向溢位");

  // 個股 2330 財務分頁 L4（#sxNav）：輕量分段條（~30px）＋自動置中＋溢位淡出
  await f.evaluate(() => { select("2330"); setDtab("fin"); });
  await f.waitForSelector('#sxNav [data-dsub="info"]', { timeout: 10000 });
  await f.click('#sxNav [data-dsub="info"]');
  await p.waitForTimeout(200);
  const l4Check = await f.evaluate(() => {
    const nav = document.querySelector("#sxNav");
    const btn = nav.querySelector('[data-dsub="info"]');
    const nr = nav.getBoundingClientRect(), br = btn.getBoundingClientRect();
    return {
      navH: Math.round(nr.height),
      btnLeft: Math.round(br.left), btnRight: Math.round(br.right),
      navLeft: Math.round(nr.left), navRight: Math.round(nr.right),
      overflows: nav.scrollWidth > nav.clientWidth + 4,
      hasFade: nav.classList.contains("hs-l") || nav.classList.contains("hs-r"),
    };
  });
  assert.ok(l4Check.navH >= 26 && l4Check.navH <= 36, `個股 L4 分段條高度須 ~30px（實測 ${l4Check.navH}px）`);
  assert.ok(l4Check.btnLeft >= l4Check.navLeft - 2 && l4Check.btnRight <= l4Check.navRight + 2,
    `390 切換個股 L4「公司資料」後應自動置中可見：${JSON.stringify(l4Check)}`);
  if (l4Check.overflows) assert.equal(l4Check.hasFade, true, "L4 分段條橫向溢位時須有淡出遮罩");
  assert.ok(await noHOverflow(p), "390 2330 財務 L4 不可橫向溢位");

  await ctx.close(); assert.deepEqual(errs, []);
});
