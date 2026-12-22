// #457 已定案產品決策 A（D-01）：模擬交易留在「資產 → 交易與論點」並加「練習（不計入真實庫存）」持續標示、
// 學堂 → 實戰練習新增前往模擬交易捷徑（可一鍵回學堂）、模擬成交寫入日記且不污染真實庫存與真實交易統計、報價沿用看盤來源與舊路由／localStorage 相容
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, mock, watchFrame, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

const REAL_HOLD = { 2330: { sh: 1000, cost: 500, d: "2025-01-02" } };
const REAL_PF = {
  v: 1, method: "avg", at: "2026-11-01T00:00:00Z",
  transactions: [
    { id: "d1", v: 1, date: "2025-01-02", type: "deposit", market: "tw", currency: "TWD", amount: 500000 },
    { id: "b1", v: 1, date: "2025-01-05", type: "buy", symbol: "2330", market: "tw", currency: "TWD", shares: 1000, price: 500, fee: 0, tax: 0 },
  ],
};

async function openWithSeed(path, { width = 1280, touch = false, seed = null } = {}) {
  const ctx = await B.newContext({ viewport: { width, height: 860 }, hasTouch: touch, isMobile: touch, serviceWorkers: "block" });
  await ctx.addInitScript(() => { try { localStorage.setItem("kline:watch:onbOff", "true"); } catch {} });
  if (seed) await ctx.addInitScript(s => { for (const [k, v] of Object.entries(s)) localStorage.setItem("kline:" + k, JSON.stringify(v)); }, seed);
  await mock(ctx);
  const p = await ctx.newPage(); const errs = [];
  p.on("pageerror", e => errs.push(e.message));
  p.on("dialog", d => d.accept());
  await p.goto(`${S.url}/learner/${path}`, { waitUntil: "domcontentloaded" });
  await p.waitForFunction(() => typeof CUR_ZONE === "string", null, { timeout: 10000 });
  return { ctx, p, errs };
}

test("D-01：模擬交易介面持續顯示「練習（不計入真實庫存）」標示，390／1280 無橫向溢位，獨立 watch.html 亦清晰可見", async () => {
  for (const [width, touch] of [[390, true], [1280, false]]) {
    const { ctx, p, errs } = await openWithSeed("index.html#asset/journal/paper", { width, touch });
    const f = await watchFrame(p);
    await f.waitForSelector("#paForm", { timeout: 10000 });

    const info = await f.evaluate(() => {
      const badge = document.querySelector("#lx .pa-badge");
      const banner = document.querySelector("#lx .pa-banner");
      const form = document.querySelector("#paForm");
      const buyBtn = form?.querySelector('[data-paside="buy"]');
      const sellBtn = form?.querySelector('[data-paside="sell"]');
      return {
        badgeText: badge?.textContent.trim() || "",
        badgeVis: !!badge && badge.getBoundingClientRect().height > 0,
        bannerText: banner?.textContent.trim() || "",
        bannerVis: !!banner && banner.getBoundingClientRect().height > 0,
        bannerAboveForm: !!banner && !!form && banner.getBoundingClientRect().bottom <= form.getBoundingClientRect().top + 1,
        buyText: buyBtn?.textContent.trim() || "",
        sellText: sellBtn?.textContent.trim() || "",
      };
    });
    assert.equal(info.badgeVis, true, `${width}px 應持續顯示練習標示徽章`);
    assert.match(info.badgeText, /練習（不計入真實庫存）/);
    assert.equal(info.bannerVis, true, `${width}px 應顯示練習模式橫幅`);
    assert.match(info.bannerText, /不計入真實庫存與真實交易統計/);
    assert.equal(info.bannerAboveForm, true, `${width}px 練習橫幅應位於下單表單上方`);
    assert.equal(info.buyText, "模擬買進");
    assert.equal(info.sellText, "模擬賣出");
    assert.ok(await noHOverflow(p), `${width}px 模擬交易不可橫向溢位`);
    await ctx.close(); assert.deepEqual(errs, []);
  }

  // 獨立 watch.html 進入工具 → 模擬交易同樣可見練習標示
  const standalone = await open(B, S.url, "watch.html", { width: 390, touch: true });
  await standalone.p.evaluate(() => { W.tv = "paper"; setLt("tools"); });
  await standalone.p.waitForSelector("#lx .pa-badge", { timeout: 10000 });
  assert.match(await standalone.p.textContent("#lx .pa-badge"), /練習（不計入真實庫存）/);
  assert.match(await standalone.p.textContent("#lx .pa-banner"), /不計入真實庫存/);
  assert.ok(await noHOverflow(standalone.p), "獨立 watch.html 390px 模擬交易不可橫向溢位");
  await standalone.ctx.close(); assert.deepEqual(standalone.errs, []);
});

test("D-01：學堂 → 實戰練習顯示前往模擬交易捷徑、直達資產區模擬交易並可一鍵返回原練習模式（390／1280）", async () => {
  for (const [width, touch] of [[390, true], [1280, false]]) {
    const { ctx, p, errs } = await openWithSeed("index.html#school/learn", { width, touch });
    assert.equal(await p.evaluate(() => $("#practiceBar").hidden), true, "課程頁應隱藏實戰練習列與捷徑");

    // 切到實戰練習三種模式皆可見捷徑
    await p.click("#tab-btn-practice");
    await p.waitForSelector("#practicePaperBtn", { state: "visible", timeout: 10000 });
    for (const mode of ["challenge", "quiz", "draw"]) {
      await p.click(`#practiceNav [data-tab="${mode}"]`);
      assert.equal(await p.evaluate(() => !$("#practiceBar").hidden && !$("#practicePaperBtn").hidden), true, `${mode} 應顯示模擬交易捷徑`);
      if (touch) {
        const h = await p.evaluate(() => $("#practicePaperBtn").getBoundingClientRect().height);
        assert.ok(h >= 43.5, `${width}px ${mode} 模擬交易捷徑觸控高度須 >= 44px（實測 ${h}）`);
      }
      assert.ok(await noHOverflow(p), `${width}px ${mode} 不可橫向溢位`);
    }

    // 切回觀念測驗後點「模擬交易（練習）›」→ 直達資產 → 交易與論點 → 模擬交易
    await p.click('#practiceNav [data-tab="quiz"]');
    assert.equal(await p.evaluate(() => CUR_SUB), "quiz");
    await p.click("#practicePaperBtn");
    await p.waitForFunction(() => CUR_ZONE === "asset" && CUR_SUB === "journal", null, { timeout: 10000 });
    const f = await watchFrame(p);
    await f.waitForFunction(() => W.lt === "hold" && W.holdView === "paper" && !!document.querySelector("#paForm"), null, { timeout: 10000 });
    assert.match(await f.textContent("#lx .pa-badge"), /練習（不計入真實庫存）/);

    // 頂列提供「‹ 回學堂」，點了回到原本的觀念測驗
    await p.waitForFunction(() => !$("#navBackFab").hidden && /回學堂/.test($("#navBackFab").textContent), null, { timeout: 5000 });
    await p.click("#navBackFab");
    await p.waitForFunction(() => CUR_ZONE === "school" && CUR_SUB === "quiz" && !$("#view-quiz").hidden, null, { timeout: 10000 });

    await ctx.close(); assert.deepEqual(errs, []);
  }
});

test("D-01：模擬成交沿用看盤報價、寫入交易日記且絕不污染真實庫存／真實交易統計／舊鍵；全站搜尋與舊路由相容", async () => {
  const { ctx, p, errs } = await openWithSeed("index.html#asset/journal/paper", {
    width: 1280,
    seed: {
      "watch:hold": REAL_HOLD,
      "pf:v1": REAL_PF,
      "watch:hv": "pnl",
      tab: "learn",
      schoolTab: "learn",
    },
  });
  const f = await watchFrame(p);
  await f.waitForSelector("#paForm", { timeout: 10000 });

  const before = await f.evaluate(() => ({
    hold: localStorage.getItem("kline:watch:hold"),
    pf: localStorage.getItem("kline:pf:v1"),
    hv: localStorage.getItem("kline:watch:hv"),
    tab: localStorage.getItem("kline:tab"),
    schoolTab: localStorage.getItem("kline:schoolTab"),
  }));

  // 模擬下單沿用看盤即時報價（W.quotes）
  await f.evaluate(() => { W.quotes.set("2317", { code: "2317", name: "鴻海", price: 215.5, chg: 3.5, chgPct: 1.65 }); });
  await f.fill("#paCode", "2317");
  await f.fill("#paSh", "200");
  await f.click('#paForm [data-paside="buy"]');
  await f.waitForFunction(() => {
    const a = PA();
    return a.pos["2317"]?.sh === 200 && a.hist[0]?.px === 215.5;
  }, null, { timeout: 10000 });

  // 自動寫入交易日記（標「模擬」）
  await f.click('#hvSeg [data-nav="journal"]');
  await f.waitForSelector("#jForm", { timeout: 10000 });
  const jText = await f.textContent("#lx");
  assert.match(jText, /2317/);
  assert.match(jText, /模擬/);

  // 真實交易紀錄與真實庫存完全不受影響
  await f.click('#hvSeg [data-nav="tx"]');
  await f.waitForSelector("#lx [data-lg=add]", { timeout: 20000 });
  const txText = await f.textContent("#lx");
  assert.ok(!txText.includes("2317"), "模擬買進 2317 不可出現在真實交易紀錄");

  const after = await f.evaluate(() => ({
    hold: localStorage.getItem("kline:watch:hold"),
    pf: localStorage.getItem("kline:pf:v1"),
    hv: localStorage.getItem("kline:watch:hv"),
    tab: localStorage.getItem("kline:tab"),
    schoolTab: localStorage.getItem("kline:schoolTab"),
  }));
  assert.deepEqual(after, before, "模擬交易不可改動真實庫存、真實帳本或任何舊 localStorage 鍵");

  // 舊路由 #watch/tools/paper 導流至模擬交易
  await p.evaluate(() => goTab("watch/tools/paper"));
  await f.waitForFunction(() => W.lt === "hold" && W.holdView === "paper" && !!document.querySelector("#lx .pa-badge"), null, { timeout: 10000 });

  // 全站搜尋「模擬交易」可直接點進 asset/journal/paper
  await f.waitForFunction(() => Array.isArray(W.iaIdx) && W.iaIdx.length > 20, null, { timeout: 10000 });
  assert.ok(await f.evaluate(() => gsNavHits("模擬交易").some(x => x.r === "asset/journal/paper")), "搜尋「模擬交易」應找到直達模擬交易項目");

  await ctx.close(); assert.deepEqual(errs, []);
});

test("D-01（#467）：7 種風格 × 深淺色對比 ≥ 4.5:1、輸入框採無框底線＋鍵盤焦點外框、390px 買賣按鈕不拆行、無重複日記文案", async () => {
  const STYLES = ["lab", "minimal", "layout", "pro", "blue", "paper", "chalk"];
  // 在瀏覽器內用 1×1 canvas 混合出實際合成 RGB，精準計算含透明度背景的 WCAG 對比度
  const measureInFrame = target => target.evaluate(() => {
    const cv = document.createElement("canvas");
    cv.width = cv.height = 1;
    const g = cv.getContext("2d");
    const toRgb = (css, base = "rgb(255,255,255)") => {
      g.clearRect(0, 0, 1, 1);
      g.fillStyle = base; g.fillRect(0, 0, 1, 1);
      g.fillStyle = css; g.fillRect(0, 0, 1, 1);
      return [...g.getImageData(0, 0, 1, 1).data.slice(0, 3)];
    };
    const lum = ([r, gr, b]) => {
      const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * f(r) + 0.7152 * f(gr) + 0.0722 * f(b);
    };
    const cr = (fg, bg) => { const a = lum(fg), b = lum(bg); return +((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toFixed(2); };
    const pageBg = getComputedStyle(document.body).backgroundColor;
    const pageRgb = toRgb(pageBg, "rgb(255,255,255)");
    const check = sel => {
      const el = document.querySelector(sel); if (!el) return null;
      const cs = getComputedStyle(el);
      const bg = toRgb(cs.backgroundColor, pageBg);
      const fg = toRgb(cs.color, `rgb(${bg.join(",")})`);
      const sideOn = k => cs[`border${k}Width`] !== "0px" && cs[`border${k}Style`] !== "none" && !/rgba?\(0,\s*0,\s*0,\s*0\)/.test(cs[`border${k}Color`]);
      const bdMask = ["Top", "Right", "Bottom", "Left"].map(k => sideOn(k) ? "1" : "0").join("");
      const bdSides = [...bdMask].filter(c => c === "1").length;
      const diffBg = Math.abs(bg[0] - pageRgb[0]) + Math.abs(bg[1] - pageRgb[1]) + Math.abs(bg[2] - pageRgb[2]) >= 8;
      return { cr: cr(fg, bg), bdSides, bdMask, diffBg, radius: parseFloat(cs.borderTopLeftRadius) };
    };
    const buyR = document.querySelector('#paForm [data-paside="buy"]')?.getBoundingClientRect();
    const sellR = document.querySelector('#paForm [data-paside="sell"]')?.getBoundingClientRect();
    return {
      theme: document.documentElement.dataset.theme || "",
      style: document.documentElement.dataset.style || "minimal",
      badge: check("#lx .pa-badge"),
      banner: check("#lx .pa-banner"),
      pill: check("#lx .pa-pill"),
      codeIn: check("#paCode"),
      typeSel: check("#paType"),
      buyBtn: check('#paForm [data-paside="buy"]'),
      sellBtn: check('#paForm [data-paside="sell"]'),
      sameRowActs: !!buyR && !!sellR && Math.abs(buyR.top - sellR.top) < 2,
      dupJournalCopy: (document.querySelector("#lx")?.textContent.match(/自動記到交易日記|自動寫入交易日記/g) || []).length,
    };
  });

  const measurePracticeBtn = page => page.evaluate(() => {
    const el = $("#practicePaperBtn"), cs = getComputedStyle(el);
    const cv = document.createElement("canvas"); cv.width = cv.height = 1; const g = cv.getContext("2d");
    const toRgb = (css, base) => { g.clearRect(0, 0, 1, 1); g.fillStyle = base; g.fillRect(0, 0, 1, 1); g.fillStyle = css; g.fillRect(0, 0, 1, 1); return [...g.getImageData(0, 0, 1, 1).data.slice(0, 3)]; };
    const lum = ([r, gr, b]) => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(gr) + 0.0722 * f(b); };
    const pageBg = getComputedStyle(document.body).backgroundColor, pageRgb = toRgb(pageBg, "rgb(255,255,255)");
    const bg = toRgb(cs.backgroundColor, pageBg);
    const fg = toRgb(cs.color, `rgb(${bg.join(",")})`);
    const a = lum(fg), b = lum(bg);
    const sideOn = k => cs[`border${k}Width`] !== "0px" && cs[`border${k}Style`] !== "none" && !/rgba?\(0,\s*0,\s*0,\s*0\)/.test(cs[`border${k}Color`]);
    const bdMask = ["Top", "Right", "Bottom", "Left"].map(k => sideOn(k) ? "1" : "0").join("");
    const bdSides = [...bdMask].filter(c => c === "1").length;
    return { cr: +((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toFixed(2), bdSides, bdMask, diffBg: Math.abs(bg[0] - pageRgb[0]) + Math.abs(bg[1] - pageRgb[1]) + Math.abs(bg[2] - pageRgb[2]) >= 8 };
  });

  // 390px 與 1280px 完整覆蓋全部 7 種風格 × 深淺色（共 14 組配色）
  for (const [width, touch] of [[390, true], [1280, false]]) {
    const { ctx, p, errs } = await openWithSeed("index.html#asset/journal/paper", { width, touch });
    const f = await watchFrame(p);
    await f.waitForSelector("#paForm", { timeout: 10000 });

    for (const style of STYLES) {
      for (const theme of ["light", "dark"]) {
        await p.evaluate(({ s, t }) => { applyStyle(s); applyThemeState(t); }, { s: style, t: theme });
        await f.waitForFunction(({ s, t }) => document.documentElement.dataset.theme === t && (document.documentElement.dataset.style || "minimal") === s, { s: style, t: theme }, { timeout: 5000 });
        const m = await measureInFrame(f);
        const tag = `${style}/${theme}/${width}`;
        assert.equal(m.theme, theme, `${tag} iframe 主題應同步為 ${theme}`);
        assert.equal(m.style, style, `${tag} iframe 風格應同步為 ${style}`);
        for (const [name, item] of [["badge", m.badge], ["banner", m.banner], ["pill", m.pill], ["codeIn", m.codeIn], ["typeSel", m.typeSel], ["buyBtn", m.buyBtn], ["sellBtn", m.sellBtn]]) {
          assert.ok(item && item.cr >= 4.5, `${tag} ${name} 對比度 ${item?.cr} 應 ≥ 4.5`);
        }
        assert.equal(m.codeIn.bdMask, "0010", `${tag} 代號輸入框應只留底線（符合全站無框設計），實測 ${m.codeIn.bdMask}`);
        assert.equal(m.typeSel.bdMask, "0010", `${tag} 委託別下拉選單應只留底線（符合全站無框設計），實測 ${m.typeSel.bdMask}`);
        assert.ok(m.badge.diffBg && m.banner.diffBg && m.banner.bdSides === 1 && m.pill.diffBg, `${tag} 練習標示與橫幅應採無四邊框＋高對比色底／單邊強調條`);
        assert.ok(m.badge.radius <= 6 && m.badge.bdSides === 0, `${tag} 練習標籤應為 4px 無框小方角，不可為 999px 膠囊（A1，docs/design-system.md），實測圓角 ${m.badge.radius}px、框 ${m.badge.bdSides} 邊`);
        assert.ok(m.buyBtn.diffBg && m.sellBtn.diffBg && m.buyBtn.bdSides === 0 && m.sellBtn.bdSides === 1, `${tag} 模擬買進／賣出按鈕應有清晰色底且符合無四邊框設計`);
        assert.equal(m.sameRowActs, true, `${tag} 模擬買進與模擬賣出按鈕應維持同一列不拆行`);
        assert.equal(m.dupJournalCopy, 1, `${tag} 交易日記自動寫入說明應只保留一處（不重複）`);
        assert.ok(await noHOverflow(p), `${tag} 模擬交易不可橫向溢位`);
      }
    }

    // 鍵盤焦點可見性（#paCode Tab 聚焦後必須顯示 outline）
    await f.focus("#paCode");
    await p.keyboard.press("Tab");
    await p.keyboard.press("Shift+Tab");
    const focusStyle = await f.evaluate(() => {
      const el = document.querySelector("#paCode");
      const cs = getComputedStyle(el);
      return { focused: document.activeElement === el, matchesFV: el.matches(":focus-visible"), outlineStyle: cs.outlineStyle, outlineWidth: parseFloat(cs.outlineWidth) || 0 };
    });
    assert.equal(focusStyle.focused, true, `${width}px #paCode 應可被鍵盤聚焦`);
    assert.ok(focusStyle.matchesFV && focusStyle.outlineStyle !== "none" && focusStyle.outlineWidth >= 2, `${width}px #paCode 鍵盤聚焦時應有 ≥2px 清晰外框（實測 ${JSON.stringify(focusStyle)}）`);

    // 切到學堂實戰練習檢查捷徑在全部 7 種風格 × 深淺色下的對比度與無框設計
    await p.evaluate(() => goTab("school/practice"));
    await p.waitForSelector("#practicePaperBtn", { state: "visible", timeout: 10000 });
    for (const style of STYLES) {
      for (const theme of ["light", "dark"]) {
        await p.evaluate(({ s, t }) => { applyStyle(s); applyThemeState(t); }, { s: style, t: theme });
        const prac = await measurePracticeBtn(p);
        const tag = `${style}/${theme}/${width}`;
        assert.ok(prac.cr >= 4.5, `${tag} 學堂模擬交易捷徑對比度 ${prac.cr} 應 ≥ 4.5`);
        assert.ok(prac.diffBg && prac.bdMask === "0010", `${tag} 學堂模擬交易捷徑應有高對比底色與底線且無四邊框（實測 ${prac.bdMask}）`);
        assert.ok(await noHOverflow(p), `${tag} 學堂實戰練習不可橫向溢位`);
      }
    }
    await ctx.close(); assert.deepEqual(errs, []);
  }
});
