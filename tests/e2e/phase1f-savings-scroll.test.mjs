// PR1-F（Phase 1）回歸測試：
// 1. 桌機 1280×800 開 /learner/#asset/savings，滑鼠在 #savingsFrame 正中央轉滾輪可帶動外層 window.scrollY > 0
// 2. 嵌入模式 overscroll-behavior: auto、局部橫向捲動容器（.sx-mi / .tablewrap）鎖橫放縱
// 3. 390×844 下「模擬三種做法」與「存股工具」兩排橫向捲動列具 32px 淡出遮罩提示（含捲動中雙側淡出、捲到底解除右側淡出）
// 4. 修正錯置「左邊設定，右邊看結果」文案為跨端通用「調整參數即時看模擬結果」
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

async function savFrame(p) {
  await p.waitForSelector('#savingsFrame[src*="savings.html"]', { timeout: 10000 });
  const h = await p.$("#savingsFrame");
  const f = await h.contentFrame();
  await f.waitForSelector(".sx-menu .sx-mi button[data-sxg]", { timeout: 10000 });
  return f;
}

test("PR1-F：桌機 1280×800 在 #savingsFrame 正中央滾輪可捲動外層頁面，且 overscroll-behavior 規則正確", async () => {
  const { ctx, p, errs } = await open(B, S.url, "index.html#asset/savings", { width: 1280 });
  await p.setViewportSize({ width: 1280, height: 800 });
  const sf = await savFrame(p);
  await p.waitForFunction(() => document.documentElement.scrollHeight > window.innerHeight + 200, null, { timeout: 10000 });

  const cssCheck = await sf.evaluate(() => {
    const hs = getComputedStyle(document.documentElement);
    const bs = getComputedStyle(document.body);
    const mi = document.querySelector(".sx-menu .sx-mi");
    const tw = document.querySelector(".tablewrap");
    const mis = mi ? getComputedStyle(mi) : null;
    const tws = tw ? getComputedStyle(tw) : null;
    const bars = [...document.querySelectorAll(".sx-menu .sx-mi")].map(el => ({
      ovl: el.hasAttribute("data-ovl"),
      ovr: el.hasAttribute("data-ovr"),
    }));
    const lead = document.querySelector("header p")?.textContent || "";
    return {
      htmlOverflow: hs.overflow,
      bodyOverflow: bs.overflow,
      htmlOs: hs.overscrollBehavior,
      bodyOs: bs.overscrollBehavior,
      miOs: mis ? { x: mis.overscrollBehaviorX, y: mis.overscrollBehaviorY } : null,
      twOs: tws ? { x: tws.overscrollBehaviorX, y: tws.overscrollBehaviorY } : null,
      bars,
      lead,
    };
  });

  assert.equal(cssCheck.htmlOverflow, "hidden", "嵌入 html 保留 overflow: hidden 避免雙捲動條");
  assert.equal(cssCheck.bodyOverflow, "hidden", "嵌入 body 保留 overflow: hidden 避免雙捲動條");
  assert.equal(cssCheck.htmlOs, "auto", "嵌入 html overscroll-behavior 須為 auto");
  assert.equal(cssCheck.bodyOs, "auto", "嵌入 body overscroll-behavior 須為 auto");
  assert.deepEqual(cssCheck.miOs, { x: "contain", y: "auto" }, ".sx-mi 須鎖橫放縱");
  assert.deepEqual(cssCheck.twOs, { x: "contain", y: "auto" }, ".tablewrap 須鎖橫放縱");
  assert.equal(cssCheck.bars.length, 2, "桌機應有兩排選單容器");
  for (const b of cssCheck.bars) {
    assert.equal(b.ovl, false, "桌機網格不應出現左側淡出遮罩");
    assert.equal(b.ovr, false, "桌機網格不應出現右側淡出遮罩");
  }
  assert.doesNotMatch(cssCheck.lead, /左邊設定，右邊看結果/, "不應再出現錯置方向文案");
  assert.match(cssCheck.lead, /調整參數即時看模擬結果/, "應改為跨端通用文案");

  // 將滑鼠移到 #savingsFrame 正中央並轉滾輪，確認外層實際捲動
  await p.evaluate(() => window.scrollTo(0, 0));
  const frameBox = await p.locator("#savingsFrame").boundingBox();
  assert.ok(frameBox && frameBox.width > 600, "桌機 1280 應有寬廣的 #savingsFrame");
  const cx = frameBox.x + frameBox.width / 2;
  const cy = Math.min(frameBox.y + 300, 500);
  await p.mouse.move(cx, cy);
  await p.mouse.wheel(0, 500);
  await p.waitForFunction(() => window.scrollY > 0, null, { timeout: 5000 });
  const scrolledY = await p.evaluate(() => window.scrollY);
  assert.ok(scrolledY > 0, `桌機 1280 在 #savingsFrame 正中央轉滾輪應捲動外層頁面（實測 scrollY=${scrolledY}）`);
  assert.ok(await noHOverflow(p), "桌機 1280 asset/savings 無橫向溢位");

  await ctx.close();
  assert.deepEqual(errs, []);
});

test("PR1-F：390×844 兩排橫向捲動列具 32px 淡出遮罩（含中段雙側與捲到底解除右遮罩）且文案跨端正確", async () => {
  const { ctx, p, errs } = await open(B, S.url, "index.html#asset/savings", { width: 390, touch: true });
  await p.setViewportSize({ width: 390, height: 844 });
  const sf = await savFrame(p);

  for (const theme of ["dark", "light"]) {
    await p.evaluate(t => applyThemeState(t), theme);
    await sf.waitForFunction(t => document.documentElement.dataset.theme === t, theme, { timeout: 5000 });
    await sf.evaluate(() => {
      document.querySelectorAll(".sx-menu .sx-mi").forEach(el => {
        el.scrollLeft = 0;
        el.dispatchEvent(new Event("scroll"));
      });
    });
    await sf.waitForFunction(() => {
      const bars = [...document.querySelectorAll(".sx-menu .sx-mi")];
      return bars.length === 2 && bars.every(el => el.scrollWidth > el.clientWidth + 2 && el.hasAttribute("data-ovr") && !el.hasAttribute("data-ovl"));
    }, null, { timeout: 5000 });

    const init = await sf.evaluate(() => {
      const lead = document.querySelector("header p")?.textContent || "";
      const rows = [...document.querySelectorAll(".sx-menu .sx-mg")].map(mg => {
        const title = mg.querySelector("h2")?.textContent?.trim() || "";
        const el = mg.querySelector(".sx-mi");
        const st = getComputedStyle(el);
        const mask = st.maskImage !== "none" ? st.maskImage : st.webkitMaskImage;
        return {
          title,
          sw: el.scrollWidth,
          cw: el.clientWidth,
          ovl: el.hasAttribute("data-ovl"),
          ovr: el.hasAttribute("data-ovr"),
          mask,
        };
      });
      return {
        theme: document.documentElement.dataset.theme,
        lead,
        rows,
        iframeOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      };
    });

    assert.equal(init.theme, theme, `主題應為 ${theme}`);
    assert.doesNotMatch(init.lead, /左邊設定，右邊看結果/, `${theme} 390 不應出現錯置方向文案`);
    assert.match(init.lead, /調整參數即時看模擬結果/, `${theme} 390 應顯示通用文案`);
    assert.equal(init.iframeOverflow, false, `${theme} 390 iframe 不可橫向溢位`);
    assert.equal(init.rows.length, 2, `${theme} 應有「模擬三種做法」與「存股工具」兩排`);
    for (const r of init.rows) {
      assert.ok(r.sw > r.cw + 2, `${theme} 「${r.title}」在 390 應可橫向捲動（sw=${r.sw}, cw=${r.cw}）`);
      assert.equal(r.ovl, false, `${theme} 「${r.title}」起點不應有左側淡出`);
      assert.equal(r.ovr, true, `${theme} 「${r.title}」起點應有右側淡出`);
      assert.match(r.mask || "", /linear-gradient.*32px/, `${theme} 「${r.title}」應套用 32px 淡出遮罩（實測 ${r.mask}）`);
    }

    // 捲動第二排（存股工具）到中段 → 兩側皆淡出；捲到底 → 解除右側淡出、僅保留左側淡出
    const scrollCheck = await sf.evaluate(async () => {
      const el = document.querySelectorAll(".sx-menu .sx-mi")[1];
      const max = el.scrollWidth - el.clientWidth;
      const waitFrame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      el.scrollLeft = Math.round(max / 2);
      el.dispatchEvent(new Event("scroll"));
      await waitFrame();
      const midSt = getComputedStyle(el);
      const mid = {
        ovl: el.hasAttribute("data-ovl"),
        ovr: el.hasAttribute("data-ovr"),
        mask: midSt.maskImage !== "none" ? midSt.maskImage : midSt.webkitMaskImage,
      };
      el.scrollLeft = max;
      el.dispatchEvent(new Event("scroll"));
      await waitFrame();
      const endSt = getComputedStyle(el);
      const end = {
        ovl: el.hasAttribute("data-ovl"),
        ovr: el.hasAttribute("data-ovr"),
        mask: endSt.maskImage !== "none" ? endSt.maskImage : endSt.webkitMaskImage,
      };
      return { mid, end };
    });

    assert.equal(scrollCheck.mid.ovl, true, `${theme} 中段應有左側淡出`);
    assert.equal(scrollCheck.mid.ovr, true, `${theme} 中段應有右側淡出`);
    assert.match(scrollCheck.mid.mask || "", /32px/, `${theme} 中段應為雙側 32px 遮罩`);
    assert.equal(scrollCheck.end.ovl, true, `${theme} 捲到底應保留左側淡出`);
    assert.equal(scrollCheck.end.ovr, false, `${theme} 捲到底應解除右側淡出避免硬切殘字`);
    assert.match(scrollCheck.end.mask || "", /linear-gradient.*(?:transparent|rgba\(0,\s*0,\s*0,\s*0\)).*32px/, `${theme} 捲到底僅保留左側 32px 淡出`);
    assert.doesNotMatch(scrollCheck.end.mask || "", /calc\(100%\s*-\s*32px\)/, `${theme} 捲到底不應殘留右側遮罩`);

    assert.ok(await noHOverflow(p), `${theme} 390 外層無橫向溢位`);
  }

  await ctx.close();
  assert.deepEqual(errs, []);
});
