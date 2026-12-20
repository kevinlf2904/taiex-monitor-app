// PR1-E（Phase 1E）回歸測試：
// 1. 桌機外框放寬（1024–1279 滿寬＋左右 16px、1280–1439 94vw、1440–1920 上限 1440px 置中），學堂內文 72ch 字寬保護，
//    watch-top / watch-height / #savingsFrame 定位與 PR1-D 寬表／分欄比例正常、0 橫向溢位
// 2. 390×844 AI 助手 44×44 圓形圖示鈕（right:12px、bottom:64px 高於 .tabs、保留 aria-label/title）、
//    主內容與 iframe 容器 84px 安全底距（捲到底不壓住底層「複製」「起始本金」「AI 診斷」）
// 3. 自動隱藏避讓：開啟 #gsDlg／#settingsDialog 或聚焦外層／iframe 輸入框時隱藏，關閉／失焦後復原
// 4. 390 首頁簡介收合條單行防折行省略；頂列 Beta 連結在 390（<=640px）隱藏、1280（>640px）維持可見
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, watchFrame, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

test("PR1-E 桌機外框寬度（1024/1280/1440/1920）、學堂 72ch 保護、watch-top/height 與 PR1-D 寬表／分欄正常", async () => {
  for (const [width, height] of [[1024, 768], [1280, 800], [1440, 900], [1920, 1080]]) {
    const { ctx, p, errs } = await open(B, S.url, "index.html#watch/list", { width });
    await p.setViewportSize({ width, height });
    const f = await watchFrame(p);
    await f.waitForFunction(() => W.lt === "watch" && document.querySelectorAll("#wl .row").length >= 5, null, { timeout: 10000 });
    await p.waitForTimeout(250);

    const m = await p.evaluate(() => {
      const main = document.querySelector("main");
      const topIn = document.querySelector(".top-inner");
      const zn = document.querySelector("#zoneNav");
      const wf = document.querySelector("#watchFrame");
      const mr = main.getBoundingClientRect();
      const tr = topIn.getBoundingClientRect();
      const zr = zn.getBoundingClientRect();
      const mcs = getComputedStyle(main);
      const tcs = getComputedStyle(topIn);
      return {
        vw: innerWidth,
        mainW: Math.round(mr.width),
        topW: Math.round(tr.width),
        mainPadL: parseFloat(mcs.paddingLeft),
        mainPadR: parseFloat(mcs.paddingRight),
        topPadL: parseFloat(tcs.paddingLeft),
        topPadR: parseFloat(tcs.paddingRight),
        zoneNavW: Math.round(zr.width),
        frameH: Math.round(wf.getBoundingClientRect().height),
        betaVis: getComputedStyle(document.querySelector(".top .brand > .bl-pro")).display !== "none",
      };
    });

    assert.equal(m.betaVis, true, `${width}×${height} 桌機頂列 Beta 連結須維持顯示`);
    assert.ok(Math.abs(m.mainW - m.topW) <= 2, `${width}×${height} main（${m.mainW}）與 .top-inner（${m.topW}）寬度須對齊`);
    if (width === 1024) {
      assert.ok(m.mainW >= 1000 && m.mainW <= 1024, `1024 窄桌機 main 須滿寬（實測 ${m.mainW}px）`);
      assert.equal(m.mainPadL, 16, "1024 窄桌機 main 左內距須為 16px");
      assert.equal(m.mainPadR, 16, "1024 窄桌機 main 右內距須為 16px");
      assert.equal(m.topPadL, 16, "1024 窄桌機 .top-inner 左內距須為 16px");
      assert.equal(m.topPadR, 16, "1024 窄桌機 .top-inner 右內距須為 16px");
    } else if (width === 1280) {
      assert.ok(m.mainW >= 1195 && m.mainW <= 1212, `1280 主流筆電 main 須吃滿 94vw ≈ 1203px（實測 ${m.mainW}px）`);
    } else if (width === 1440) {
      assert.ok(m.mainW >= 1345 && m.mainW <= 1440, `1440 寬螢幕 main 須放寬超過 1180px（實測 ${m.mainW}px）`);
    } else if (width === 1920) {
      assert.equal(m.mainW, 1440, `1920 寬螢幕 main 須達上限 1440px（實測 ${m.mainW}px）`);
      assert.equal(m.topW, 1440, `1920 寬螢幕 .top-inner 須達上限 1440px（實測 ${m.topW}px）`);
    }
    assert.ok(m.frameH >= 240, `${width}×${height} watch-height 同步須有效（實測 ${m.frameH}px）`);
    assert.ok(await noHOverflow(p), `${width}×${height} 外層不可橫向溢位`);

    // 1440 / 1920 覆核 PR1-D 寬表、分欄、watch-top 與學堂 72ch 保護
    if (width >= 1440) {
      const wideCheck = await f.evaluate(() => ({
        isWide: document.getElementById("main").classList.contains("ia-watch-wide"),
        listW: Math.round(document.getElementById("listPane").getBoundingClientRect().width),
      }));
      assert.equal(wideCheck.isWide, true, `${width}×${height} 自選未選股須維持 PR1-D 寬表模式`);
      assert.ok(wideCheck.listW >= 1200, `${width}×${height} 自選寬表須隨外框放寬展開（實測 ${wideCheck.listW}px）`);

      // watch-top 捲動對齊檢查
      await p.evaluate(() => { document.body.style.minHeight = "2600px"; scrollTo(0, 0); });
      await f.evaluate(() => parent.postMessage({ type: "watch-top", y: 360 }, location.origin));
      await p.waitForFunction(() => window.scrollY > 150, null, { timeout: 5000 });
      await f.evaluate(() => parent.postMessage({ type: "watch-top", y: 0 }, location.origin));
      await p.waitForFunction(() => window.scrollY === 0, null, { timeout: 5000 });

      // 點股檢查 PR1-D 分欄比例（左 360px + 右寬敞個股區）
      await f.click('#wl [data-sel="2330"]');
      await f.waitForFunction(() => document.getElementById("main").classList.contains("ia-watch-split") && W.sel === "2330", null, { timeout: 10000 });
      const split = await f.evaluate(() => ({
        listW: Math.round(document.getElementById("listPane").getBoundingClientRect().width),
        detW: Math.round(document.getElementById("detail").getBoundingClientRect().width),
      }));
      assert.ok(split.listW >= 350 && split.listW <= 370, `${width}×${height} 分欄左側清單須為 360px（實測 ${split.listW}px）`);
      assert.ok(split.detW >= 800, `${width}×${height} 分欄右側個股區應充分享受寬螢幕空間（實測 ${split.detW}px）`);

      // 切到學堂驗證左目錄 + 右閱讀區，以及 .prose / .deep-body / .keys 受 72ch 保護
      await p.click("#tab-btn-school");
      await p.waitForFunction(() => CUR_ZONE === "school" && !document.getElementById("view-learn").hidden, null, { timeout: 10000 });
      const school = await p.evaluate(() => {
        const learn = document.getElementById("view-learn");
        const side = document.querySelector(".lesson-side");
        const body = document.getElementById("lessonBody");
        const deep = document.getElementById("deepBody");
        const keys = document.getElementById("lessonKeys");
        const probe = document.createElement("div");
        probe.style.cssText = "position:absolute;visibility:hidden;width:72ch;font:inherit";
        body.appendChild(probe);
        const max72 = probe.getBoundingClientRect().width;
        probe.remove();
        // .deep-body 自帶 15px 字級，72ch 要用它自己的字型量（CI Linux 字型下與 #lessonBody 的 ch 不同）
        const dcs = getComputedStyle(deep), cv = document.createElement("canvas").getContext("2d");
        cv.font = `${dcs.fontStyle} ${dcs.fontWeight} ${dcs.fontSize} ${dcs.fontFamily}`;
        const deep72 = 72 * cv.measureText("0").width;
        return {
          cols: getComputedStyle(learn).gridTemplateColumns,
          sideW: Math.round(side.getBoundingClientRect().width),
          bodyMax: getComputedStyle(body).maxWidth,
          deepMax: getComputedStyle(deep).maxWidth,
          keysMax: getComputedStyle(keys).maxWidth,
          bodyW: Math.round(body.getBoundingClientRect().width),
          max72: Math.round(max72),
          deep72: Math.round(deep72),
        };
      });
      assert.ok(school.sideW >= 210 && school.sideW <= 230, `${width}×${height} 學堂左目錄須維持 220px（實測 ${school.sideW}px）`);
      assert.ok(school.bodyW <= school.max72 + 2, `${width}×${height} 學堂內文寬度 ${school.bodyW}px 須受 72ch（≈${school.max72}px）保護`);
      assert.ok(parseFloat(school.deepMax) <= school.deep72 + 2, `${width}×${height} 深入學習內文亦須受 72ch（≈${school.deep72}px）保護（${school.deepMax}）`);
      assert.ok(await noHOverflow(p), `${width}×${height} 學堂不可橫向溢位`);

      // 切到存股驗證 #savingsFrame 寬度與滾輪流暢度
      await p.evaluate(() => goTab("asset/savings"));
      await p.waitForSelector('#savingsFrame[src*="savings.html"]', { timeout: 10000 });
      const sf = await (await p.$("#savingsFrame")).contentFrame();
      await sf.waitForSelector(".sx-menu .sx-mi button[data-sxg]", { timeout: 10000 });
      await p.waitForFunction(() => document.documentElement.scrollHeight > window.innerHeight + 100, null, { timeout: 10000 });
      const savBox = await p.locator("#savingsFrame").boundingBox();
      assert.ok(savBox && savBox.width >= 1200, `${width}×${height} #savingsFrame 寬度須隨外框展開（實測 ${savBox?.width}px）`);
      await p.evaluate(() => window.scrollTo(0, 0));
      await p.mouse.move(savBox.x + savBox.width / 2, Math.min(savBox.y + 260, height - 120));
      await p.mouse.wheel(0, 400);
      await p.waitForFunction(() => window.scrollY > 0, null, { timeout: 5000 });
      assert.ok(await noHOverflow(p), `${width}×${height} 存股不可橫向溢位`);
    }

    await ctx.close();
    assert.deepEqual(errs, []);
  }
});

test("PR1-E 390×844：44×44 圓形 AI 助手、84px 安全底距、彈窗與輸入框自動隱藏復原、首頁簡介單行防折行、頂列隱藏 Beta", async () => {
  const { ctx, p, errs } = await open(B, S.url, "index.html#market/today", { width: 390, touch: true });
  await p.setViewportSize({ width: 390, height: 844 });
  const f = await watchFrame(p);
  await f.waitForSelector(".w-main .w-list", { timeout: 10000 });
  await p.waitForTimeout(300);

  // 1. AI 助手為 44×44 圓形圖示鈕、right=12px、高於 .tabs，保留無障礙屬性；主內容與 iframe 具 84px 安全底距；頂列 Beta 隱藏
  const check = await p.evaluate(() => {
    const fab = document.getElementById("chatFab");
    const fr = fab.getBoundingClientRect();
    const fcs = getComputedStyle(fab);
    const tabs = document.querySelector(".tabs").getBoundingClientRect();
    const main = document.querySelector("main");
    const vw = document.getElementById("view-watch");
    const beta = document.querySelector(".top .brand > .bl-pro");
    const heroBar = document.getElementById("heroBar");
    const heroName = document.querySelector(".hero-bar-name");
    const heroToggle = document.getElementById("heroToggleText");
    const nr = heroName.getBoundingClientRect();
    const tr = heroToggle.getBoundingClientRect();
    const br = heroBar.getBoundingClientRect();
    return {
      vw: innerWidth,
      vh: innerHeight,
      fabW: Math.round(fr.width),
      fabH: Math.round(fr.height),
      fabRightGap: Math.round(innerWidth - fr.right),
      fabBottomGap: Math.round(innerHeight - fr.bottom),
      fabBottom: Math.round(fr.bottom),
      tabsTop: Math.round(tabs.top),
      fabRadius: fcs.borderRadius,
      fabAria: fab.getAttribute("aria-label"),
      fabTitle: fab.getAttribute("title"),
      mainPadB: Math.round(parseFloat(getComputedStyle(main).paddingBottom)),
      watchPadB: Math.round(parseFloat(getComputedStyle(vw).paddingBottom)),
      betaDisplay: getComputedStyle(beta).display,
      heroBarH: Math.round(br.height),
      heroNameH: Math.round(nr.height),
      heroToggleH: Math.round(tr.height),
      heroNameWs: getComputedStyle(heroName).whiteSpace,
      heroNameTo: getComputedStyle(heroName).textOverflow,
      heroToggleWs: getComputedStyle(heroToggle).whiteSpace,
      heroToggleShrink: getComputedStyle(heroToggle).flexShrink,
    };
  });

  assert.equal(check.fabW, 44, `390 AI 助手寬度須為 44px（實測 ${check.fabW}px）`);
  assert.equal(check.fabH, 44, `390 AI 助手高度須為 44px（實測 ${check.fabH}px）`);
  assert.equal(check.fabRightGap, 12, `390 AI 助手 right 須為 12px（實測 ${check.fabRightGap}px）`);
  assert.equal(check.fabBottomGap, 64, `390 AI 助手 bottom 須為 64px（實測 ${check.fabBottomGap}px）`);
  assert.ok(check.fabBottom < check.tabsTop, `390 AI 助手底緣（${check.fabBottom}）須高於 .tabs 頂緣（${check.tabsTop}）`);
  assert.ok(check.fabRadius === "50%" || parseFloat(check.fabRadius) >= 22, `390 AI 助手須為圓形（實測 borderRadius=${check.fabRadius}）`);
  assert.equal(check.fabAria, "AI 助手", "390 AI 助手須保留 aria-label");
  assert.equal(check.fabTitle, "AI 助手", "390 AI 助手須保留 title");
  assert.ok(check.mainPadB >= 84, `390 main 底部安全留白須 >= 84px（實測 ${check.mainPadB}px）`);
  assert.ok(check.watchPadB >= 84, `390 #view-watch 底部安全留白須 >= 84px（實測 ${check.watchPadB}px）`);
  assert.equal(check.betaDisplay, "none", "390 手機頂列 Beta 連結須隱藏");

  // 首頁簡介收合條單行防折行
  assert.equal(check.heroNameWs, "nowrap", "390 首頁簡介標題須為 white-space: nowrap");
  assert.equal(check.heroNameTo, "ellipsis", "390 首頁簡介標題須為 text-overflow: ellipsis");
  assert.equal(check.heroToggleWs, "nowrap", "390 展開介紹鈕須為 white-space: nowrap");
  assert.equal(check.heroToggleShrink, "0", "390 展開介紹鈕須為 flex-shrink: 0");
  assert.ok(check.heroNameH <= 26, `390 首頁簡介標題不可折成兩行（實測高度 ${check.heroNameH}px）`);
  assert.ok(check.heroToggleH <= 28, `390 展開介紹按鈕不可折成兩行（實測高度 ${check.heroToggleH}px）`);
  assert.ok(check.heroBarH <= 44, `390 首頁簡介收合條須維持單行緊湊（實測高度 ${check.heroBarH}px）`);
  assert.ok(await noHOverflow(p), "390 market/today 不可橫向溢位");

  // 2. 開啟 #gsDlg 時隱藏 AI 助手，關閉後復原
  const fabState = () => p.evaluate(() => {
    const fab = document.getElementById("chatFab");
    const cs = getComputedStyle(fab);
    return {
      avoid: document.documentElement.classList.contains("fab-avoid"),
      vis: cs.visibility,
      pe: cs.pointerEvents,
      op: parseFloat(cs.opacity),
    };
  });

  await p.click("#gsTop");
  await p.waitForFunction(() => document.getElementById("gsDlg")?.open === true, null, { timeout: 5000 });
  const onGs = await fabState();
  assert.equal(onGs.avoid, true, "開啟 #gsDlg 時應標記 fab-avoid");
  assert.equal(onGs.vis, "hidden", "開啟 #gsDlg 時 AI 助手須隱藏");
  assert.equal(onGs.pe, "none", "開啟 #gsDlg 時 AI 助手須為 pointer-events: none");

  await p.click("#gsDlgClose");
  await p.waitForFunction(() => document.getElementById("gsDlg")?.open === false && !document.documentElement.classList.contains("fab-avoid"), null, { timeout: 5000 });
  await p.waitForTimeout(250);
  const afterGs = await fabState();
  assert.equal(afterGs.vis, "visible", "關閉 #gsDlg 後 AI 助手須恢復顯示");
  assert.ok(afterGs.op > 0.8, `關閉 #gsDlg 後 AI 助手透明度須恢復（實測 ${afterGs.op}）`);

  // 3. 開啟設定彈窗 #settingsDialog 時隱藏 AI 助手，關閉後復原
  await p.click("#settingsBtn");
  await p.waitForFunction(() => document.getElementById("settingsDialog")?.open === true, null, { timeout: 5000 });
  const onSet = await fabState();
  assert.equal(onSet.vis, "hidden", "開啟設定彈窗時 AI 助手須隱藏");
  await p.click('#settingsDialog [data-sp="x"]');
  await p.waitForFunction(() => document.getElementById("settingsDialog")?.open === false && !document.documentElement.classList.contains("fab-avoid"), null, { timeout: 5000 });

  // 4. 聚焦外層輸入框（學堂課程搜尋 #lessonSearch）時隱藏，失焦後復原
  await p.click("#tab-btn-school");
  await p.waitForSelector("#lessonSearch", { state: "visible", timeout: 10000 });
  await p.focus("#lessonSearch");
  await p.waitForFunction(() => document.documentElement.classList.contains("fab-avoid"), null, { timeout: 5000 });
  assert.equal((await fabState()).vis, "hidden", "聚焦外層輸入框時 AI 助手須隱藏");
  await p.evaluate(() => document.getElementById("lessonSearch").blur());
  await p.waitForFunction(() => !document.documentElement.classList.contains("fab-avoid"), null, { timeout: 5000 });
  assert.equal((await fabState()).vis, "visible", "輸入框失焦後 AI 助手須恢復顯示");

  // 5. 存股（#asset/savings）具 84px 安全底距，捲到底且聚焦 iframe 內輸入框時隱藏、失焦復原
  await p.evaluate(() => goTab("asset/savings"));
  await p.waitForSelector('#savingsFrame[src*="savings.html"]', { timeout: 10000 });
  const sf = await (await p.$("#savingsFrame")).contentFrame();
  await sf.waitForSelector('input[type="number"]', { timeout: 10000 });
  const savPadB = await p.evaluate(() => Math.round(parseFloat(getComputedStyle(document.getElementById("view-savings")).paddingBottom)));
  assert.ok(savPadB >= 84, `390 #view-savings 底部安全留白須 >= 84px（實測 ${savPadB}px）`);
  await sf.focus('input[type="number"]');
  await p.waitForFunction(() => document.documentElement.classList.contains("fab-avoid"), null, { timeout: 5000 });
  assert.equal((await fabState()).vis, "hidden", "聚焦存股 iframe 輸入框時 AI 助手須隱藏");
  await sf.evaluate(() => document.activeElement?.blur());
  await p.waitForFunction(() => !document.documentElement.classList.contains("fab-avoid"), null, { timeout: 5000 });
  assert.equal((await fabState()).vis, "visible", "存股 iframe 輸入框失焦後 AI 助手須恢復顯示");
  assert.ok(await noHOverflow(p), "390 asset/savings 不可橫向溢位");

  await ctx.close();
  assert.deepEqual(errs, []);
});
