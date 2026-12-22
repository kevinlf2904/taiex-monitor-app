// PR-B1-2（#23 #28 #31）護欄：savings.html 數字字型不被覆蓋、盤後籌碼榜股票欄 390px 限寬省略號、
// tpex 主題指數／搬移預覽／ETF 穿透／再平衡目標／股利歷史五張表有 .cotbl-wrap 橫滑外層且 390px 不溢出。固定假資料
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, watchFrame, noHOverflow } from "./_harness.mjs";
import { IX_COLS } from "../../scripts/tpex-daily.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });
const first = f => f.split(",")[0].trim().replace(/["']/g, "");
const J = (r, o) => r.fulfill({ contentType: "application/json", body: JSON.stringify(o) });

const AFTER_FIX = {
  date: "2026-12-21", updated: "2026-12-21T09:45:00Z",
  ranks: [{ id: "chips", title: "籌碼總覽排行", desc: "三大法人買賣超與資券增減", tabs: [{ id: "ab", t: "法人買超", keys: ["f", "t", "a"], rows: [
    { c: "2330", n: "國泰永豐ESG永續經典標志天使精選基金", p: 1050, pct: 1.45, f: 12000, t: 1500, a: 13500 },
    { c: "2454", n: "聯發科", p: 1320, pct: 2.1, f: 2200, t: 0, a: 2200 },
    { c: "00878", n: "國泰永豐高股息ETF", m: "櫃", p: 42.1, pct: -0.5, f: 8000, t: -500, a: 7500 },
  ] }] }],
};

test("savings.html：--f-num 解析首字型為 IBM Plex Mono（不被全站字型設定覆蓋）", async () => {
  const { ctx, p, errs } = await open(B, S.url, "savings.html", { width: 1280 });
  const r = await p.evaluate(() => {
    const v = k => getComputedStyle(document.documentElement).getPropertyValue(k).trim();
    const d = document.createElement("div"); d.className = "kpi"; d.innerHTML = '<div class="nm">測試</div><div class="big">12345.67</div><div class="sub"><span>a</span><b>-50.25</b></div>'; document.body.append(d);
    const f = s => getComputedStyle(d.querySelector(s)).fontFamily; const out = { fnum: v("--f-num"), big: f(".big"), sub: f(".sub b") }; d.remove(); return out;
  });
  assert.equal(first(r.fnum), "IBM Plex Mono", "--f-num 首字型要維持 IBM Plex Mono");
  assert.equal(first(r.big), "IBM Plex Mono", "KPI 大數字用等寬字");
  assert.equal(first(r.sub), "IBM Plex Mono", "KPI 子數字用等寬字");
  await ctx.close(); assert.deepEqual(errs, []);
});

test("盤後籌碼榜：390px 股票欄 ≤116px 省略號、1280px 長名稱不截斷、⋯ 按鈕不撐寬", async () => {
  for (const width of [390, 1280]) {
    const ctx = await B.newContext({ viewport: { width, height: 844 }, hasTouch: width < 500, isMobile: width < 500, serviceWorkers: "block" });
    const { mock } = await import("./_harness.mjs");
    await mock(ctx);
    await ctx.route("**/data/market/after.json**", r => J(r, AFTER_FIX));
    const p = await ctx.newPage(); const errs = []; p.on("pageerror", e => errs.push(e.message));
    await p.goto(`${S.url}/learner/index.html#market/flow`, { waitUntil: "domcontentloaded" });
    const f = await watchFrame(p);
    await f.waitForFunction(() => document.querySelectorAll("#lx .scrseg [data-mv]").length === 5, null, { timeout: 15000 });
    await f.click('#lx .scrseg [data-mv="afchips"]');
    await f.waitForSelector("#lx .flow-afchips .afrank tbody tr", { timeout: 15000 });
    const m = await f.evaluate(() => {
      const td = document.querySelector("#lx .afrank td:nth-child(2)");
      const b = td.querySelector(".afnm b"), btn = td.querySelector(".sact-more");
      const r = td.getBoundingClientRect(), br = b.getBoundingClientRect(), kr = btn?.getBoundingClientRect();
      return { tdW: r.width, bW: br.width, bScrollW: b.scrollWidth, bClientW: b.clientWidth, btnRightInside: kr ? kr.right <= r.right + 1 : null, ellipsis: getComputedStyle(b).textOverflow, maxWidth: getComputedStyle(b).maxWidth };
    });
    if (width === 390) {
      assert.ok(m.tdW <= 116, `股票欄 390px 實測 ${m.tdW}px，要 ≤116px（112px 限寬）`);
      assert.ok(m.bW <= 112, `名稱列實測 ${m.bW}px，要 ≤112px`);
      assert.ok(m.bScrollW > m.bClientW, "390px 長名稱要被省略號截斷");
      assert.equal(m.ellipsis, "ellipsis");
    } else {
      assert.equal(m.maxWidth, "none", "1280px 桌機不限寬（PR #561 驗收 P2）");
      assert.ok(m.bScrollW <= m.bClientW + 1, `1280px 長名稱不得被截斷（scrollWidth ${m.bScrollW} vs clientWidth ${m.bClientW}）`);
      assert.ok(m.tdW > 116, `桌機股票欄 ${m.tdW}px 應比手機限寬寬`);
    }
    assert.equal(m.btnRightInside, true, "⋯ 按鈕要完整在欄內，不撐寬");
    assert.ok(await noHOverflow(p), "頁面沒有水平溢出");
    await ctx.close(); assert.deepEqual(errs, []);
  }
});

test("櫃買主題指數表：外層 .cotbl-wrap overflow-x auto，390px 不溢出", async () => {
  const ds = Array.from({ length: 70 }, (_, i) => new Date(Date.UTC(2026, 6, 1) + i * 864e5).toISOString().slice(0, 10));
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 390, touch: true });
  await ctx.route("**/data/tpex.json", r => J(r, { updated: "2026-10-21T09:30:00Z", ix: { cols: IX_COLS, rows: ds.map((d, i) => [d, ...IX_COLS.slice(1).map((c, j) => +(300 + j * 20 + i * (1 + (j % 3)) * 0.3 + Math.sin(i / 5) * 4).toFixed(2))]) } }));
  await p.evaluate(() => setLt("mkt")); await p.waitForTimeout(500);
  await p.click('#lx [data-mk="mkReg"][data-v="otc"]');
  await p.waitForFunction(() => [...document.querySelectorAll("#lx h3")].some(h => h.textContent.includes("主題指數比較")), null, { timeout: 15000 });
  const m = await p.evaluate(() => {
    const sec = [...document.querySelectorAll("#lx section.otc")].find(s => s.querySelector("h3")?.textContent.includes("主題指數比較"));
    const t = sec?.querySelector("table.otc-t"), w = t?.closest(".cotbl-wrap");
    return { found: !!t, wrapped: !!w, ox: w ? getComputedStyle(w).overflowX : null };
  });
  assert.ok(m.found, "主題指數比較表有畫出來");
  assert.ok(m.wrapped, "表要有 .cotbl-wrap 外層");
  assert.equal(m.ox, "auto", "外層要 overflow-x: auto");
  assert.ok(await noHOverflow(p), "頁面沒有水平溢出");
  await ctx.close(); assert.deepEqual(errs, []);
});

test("搬移預覽表：外層 .cotbl-wrap overflow-x auto，390px 不溢出", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 390, touch: true });
  await p.evaluate(() => { localStorage.removeItem("kline:pf:v1"); W.hold = { 2330: { sh: 1000, cost: 500, d: "2025-03-10" }, NVDA: { sh: 10, cost: 100 }, 2454: { sh: -1, cost: 1 } };
    store.set("watch:hold", W.hold); W.holdMkt = "tw"; W.holdView = "tx"; setLt("hold"); });
  await p.waitForSelector("[data-lg=preview]", { timeout: 20000 });
  await p.click("[data-lg=preview]");
  await p.waitForSelector(".lgprev table", { timeout: 10000 });
  const m = await p.evaluate(() => {
    const t = document.querySelector(".lgprev table"), w = t?.closest(".cotbl-wrap");
    return { wrapped: !!w, ox: w ? getComputedStyle(w).overflowX : null };
  });
  assert.ok(m.wrapped, "搬移預覽表要有 .cotbl-wrap 外層");
  assert.equal(m.ox, "auto", "外層要 overflow-x: auto");
  assert.ok(await noHOverflow(p), "頁面沒有水平溢出");
  await ctx.close(); assert.deepEqual(errs, []);
});

test("ETF 穿透表：外層 .cotbl-wrap overflow-x auto，390px 不溢出", async () => {
  const TX = [{ id: "a", v: 1, date: "2025-06-02", type: "buy", symbol: "0050", market: "tw", currency: "TWD", shares: 1000, price: 100, fee: 0, tax: 0 },
    { id: "b", v: 1, date: "2025-06-02", type: "buy", symbol: "2330", market: "tw", currency: "TWD", shares: 1000, price: 100, fee: 0, tax: 0 }];
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 390, touch: true });
  await ctx.route("**/api/kline?code=TWD%3DX**", r => J(r, { ok: true, code: "TWD=X", data: [{ d: "2026-11-04", o: 32, h: 32, l: 32, c: 32, v: 0 }] }));
  await p.evaluate(tx => { store.set("pf:v1", { v: 1, method: "avg", transactions: tx, at: "x" }); W.lg = { view: "alloc" }; W.lgAl = null; W.holdView = "tx"; setLt("hold"); }, TX);
  await p.waitForSelector(".alcard", { timeout: 30000 });
  await p.waitForSelector(".alcard table.altable", { timeout: 15000 });
  const m = await p.evaluate(() => {
    const t = document.querySelector(".alcard table.altable"), w = t?.closest(".cotbl-wrap");
    return { wrapped: !!w, ox: w ? getComputedStyle(w).overflowX : null };
  });
  assert.ok(m.wrapped, "ETF 穿透表要有 .cotbl-wrap 外層");
  assert.equal(m.ox, "auto", "外層要 overflow-x: auto");
  assert.ok(await noHOverflow(p), "頁面沒有水平溢出");
  await ctx.close(); assert.deepEqual(errs, []);
});

test("再平衡目標表：外層 .cotbl-wrap overflow-x auto，390px 不溢出", async () => {
  const TX = [{ id: "d", v: 1, date: "2026-01-02", type: "deposit", market: "tw", currency: "TWD", amount: 200000 },
    { id: "a", v: 1, date: "2026-01-05", type: "buy", symbol: "2330", market: "tw", currency: "TWD", shares: 1000, price: 90, fee: 0, tax: 0 },
    { id: "b", v: 1, date: "2026-01-06", type: "buy", symbol: "NVDA", market: "us", currency: "USD", shares: 10, price: 100, fee: 0, tax: 0 }];
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 390, touch: true });
  await ctx.route("**/api/kline?code=TWD%3DX**", r => J(r, { ok: true, data: [{ d: "2026-10-05", o: 32, h: 32, l: 32, c: 32, v: 0 }] }));
  await p.evaluate(tx => { localStorage.removeItem("kline:pf:targets:v1"); store.set("pf:v1", { v: 1, method: "avg", transactions: tx, at: "x" }); W.lg = { view: "alloc" }; W.lgAl = null; W.holdView = "tx"; setLt("hold"); }, TX);
  await p.waitForSelector("#lx .rbcard [data-rb=edit]", { timeout: 30000 });
  await p.click("#lx .rbcard [data-rb=edit]"); await p.waitForSelector("#rbForm");
  const m = await p.evaluate(() => {
    const t = document.querySelector("#rbForm table.rbtable"), w = t?.closest(".cotbl-wrap");
    return { wrapped: !!w, ox: w ? getComputedStyle(w).overflowX : null };
  });
  assert.ok(m.wrapped, "再平衡目標表要有 .cotbl-wrap 外層");
  assert.equal(m.ox, "auto", "外層要 overflow-x: auto");
  assert.ok(await noHOverflow(p), "頁面沒有水平溢出");
  await ctx.close(); assert.deepEqual(errs, []);
});

test("股利歷史表：外層 .cotbl-wrap overflow-x auto，390px 不溢出", async () => {
  const qs = Array.from({ length: 12 }, (_, i) => `${2023 + (i >> 2)}Q${(i % 4) + 1}`);
  const CO = { ok: true, code: "2330", source: "測試",
    income: qs.map((q, i) => ({ q, d: q, rev: 6e11 + i * 3e10, gp: (6e11 + i * 3e10) * 0.5, op: (6e11 + i * 3e10) * 0.4, ni: 2.5e11 + i * 1e10, nip: 2.5e11 + i * 1e10, eps: 9.6 + i * 0.4 })),
    balance: qs.map((q, i) => ({ q, d: q, assets: 6e12 + i * 1e11, liab: 2e12, equity: 4e12 + i * 1e11, ca: 2.5e12, cl: 1e12, parentEq: 4e12 + i * 1e11 })),
    cash: qs.map((q, i) => ({ q, d: q, ocf: 3.5e11, icf: -2e11, fin: -1e11, capex: -2e11, fcf: 1.5e11 + i })),
    dividend: [{ y: 2025, cash: 18, stock: 0 }, { y: 2024, cash: 16, stock: 0.5 }, { y: 2023, cash: 14.5, stock: 0 }], holders: [], foreign: [], profile: null };
  const INFO = { ok: true, code: "2330", inst: [], margin: [], per: [], revenue: [], fin: [] };
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 390, touch: true });
  await p.route("**/api/company**", r => J(r, CO)); await p.route("**/api/stockinfo**", r => J(r, INFO));
  await p.evaluate(() => { select("2454"); setDtab("fin"); setDsub("fana"); });
  await p.waitForFunction(() => /股利歷史/.test($("#sxBox")?.innerText || ""), null, { timeout: 15000 });
  await p.waitForSelector("#sxBox .frdiv-tbl", { timeout: 10000 });
  const m = await p.evaluate(() => {
    const t = document.querySelector("#sxBox .frdiv-tbl"), w = t?.closest(".cotbl-wrap");
    return { wrapped: !!w, ox: w ? getComputedStyle(w).overflowX : null };
  });
  assert.ok(m.wrapped, "股利歷史表要有 .cotbl-wrap 外層");
  assert.equal(m.ox, "auto", "外層要 overflow-x: auto");
  assert.ok(await noHOverflow(p), "頁面沒有水平溢出");
  await ctx.close(); assert.deepEqual(errs, []);
});
