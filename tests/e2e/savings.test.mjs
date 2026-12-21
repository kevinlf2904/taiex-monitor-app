// 存股模擬：股息計算機（含息再投入、含息領出、不含息）
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, mock, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

test("存股頁初始載入：宣告 favicon 與主畫面圖示、圖檔回傳圖片 200，初始導覽無同源 404 或失敗請求（#393 UI-02）", async () => {
  const ctx = await B.newContext({ viewport: { width: 390, height: 1000 }, serviceWorkers: "block" });
  await mock(ctx);
  const p = await ctx.newPage(), errs = [], bad = [];
  // 在初始導覽前先掛 listener，確保能捕捉載入階段的任何同源 4xx/5xx（含 /favicon.ico）與失敗請求（ChatGPT 審查 #425 P2）
  p.on("pageerror", e => errs.push(e.message));
  p.on("response", r => { if (r.url().startsWith(S.url) && r.status() >= 400) bad.push(`${r.status()} ${r.url()}`); });
  p.on("requestfailed", req => { if (req.url().startsWith(S.url)) bad.push(`FAILED ${req.url()} (${req.failure()?.errorText || "unknown"})`); });
  await p.goto(`${S.url}/learner/savings.html`);
  await p.waitForTimeout(400);
  const icons = await p.evaluate(async () => {
    const els = [...document.querySelectorAll('link[rel~="icon"], link[rel="apple-touch-icon"]')];
    return Promise.all(els.map(async e => {
      const r = await fetch(e.href);
      return { rel: e.getAttribute("rel"), status: r.status, type: r.headers.get("content-type") || "" };
    }));
  });
  assert.ok(icons.some(x => /\bicon\b/i.test(x.rel || "")), "savings.html 應宣告 rel=icon");
  assert.ok(icons.some(x => /^apple-touch-icon$/i.test(x.rel || "")), "savings.html 應宣告 apple-touch-icon");
  for (const x of icons) { assert.equal(x.status, 200, `${x.rel} 載入成功`); assert.match(x.type, /^image\//, `${x.rel} MIME 為圖片`); }
  assert.deepEqual(bad, [], "初始載入無同源 4xx/5xx（含 /favicon.ico）或失敗請求");
  await ctx.close(); assert.deepEqual(errs, []);
});

test("股息計算機", async () => {
  const { ctx, p, errs } = await open(B, S.url, "savings.html", { width: 390 });
  const r = await p.evaluate(() => { const o = { init: 1e6, mon: 0, yrs: 1, y: 0.05, g: 0, freq: 1, nhi: true }, L = { ...o, yrs: 20, g: 0.03, mon: 10000, freq: 4, nhi: false };
    return { div: dcSim(o, "re").divSum, irr: dcSim(o, "re").irr, px: dcSim(L, "px").irr, re: dcSim(L, "re").irr, out: dcSim(L, "out").irr }; });
  assert.equal(Math.round(r.div), 48945); assert.ok(Math.abs(r.irr - 0.048945) < 1e-6);
  assert.ok(Math.abs(r.px - 0.03) < 1e-4); assert.ok(r.re > 0.079 && r.re < 0.083 && Math.abs(r.re - r.out) < 2e-3);
  await p.click('[data-sxg="div"]'); assert.equal(await p.isVisible("#sec-sum"), false, "選單一次只看一個功能"); assert.equal(await p.isVisible("#console"), false, "股息計算機不用左邊控制台");
  await p.fill("#dc-y", "6"); await p.click('[data-dm="px"]'); assert.match(await p.evaluate(() => document.getElementById("dc-kpis").innerText), /不含息[\s\S]*3\.00%/);
  assert.ok(await noHOverflow(p));
  await ctx.close(); assert.deepEqual(errs, []);
});

// 存股延伸：我的庫存股息、實拿股息試算、真實歷史回測、退休提領、月月配組合、通膨換算
const J = (r, o) => r.fulfill({ contentType: "application/json", body: JSON.stringify(o) });
const monthAgo = m => { const d = new Date(); d.setDate(15); d.setMonth(d.getMonth() - m); return d.toISOString().slice(0, 10); };
const YIELD = { "0056": { price: 35, divs: [[monthAgo(10), 1], [monthAgo(7), 1], [monthAgo(4), 1], [monthAgo(1), 1]] }, "00878": { price: 20, divs: [[monthAgo(11), 0.4], [monthAgo(8), 0.4], [monthAgo(5), 0.4], [monthAgo(2), 0.4]] }, "2330": { price: 1000, divs: [[monthAgo(10), 5], [monthAgo(7), 5], [monthAgo(4), 5], [monthAgo(1), 5]] } };
for (const width of [390, 1280]) test(`存股延伸功能 ${width}`, async () => {
  const { ctx, p, errs } = await open(B, S.url, "savings.html", { width, touch: width < 500 });
  await p.route("**/api/yield**", r => { const cs = new URL(r.request().url()).searchParams.get("codes").split(","); J(r, { ok: true, rows: cs.filter(c => YIELD[c]).map(c => { const y = YIELD[c], cash12 = y.divs.reduce((a, d) => a + d[1], 0); return { code: c, cash12, n: 4, price: y.price, yield: +((cash12 / y.price) * 100).toFixed(2), divs: y.divs }; }) }); });
  await p.route("**/api/annual**", r => { const rows = [], px = []; let v = 100, q = 100; for (let i = 0; i < 61; i++) { const d = `${2021 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`; rows.push([d, +v.toFixed(2)]); px.push([d, +q.toFixed(2)]); v *= i === 20 ? 0.8 : 1.01; q *= i === 20 ? 0.8 : 1.006; } J(r, { ok: true, source: "測試", adjusted: true, first: "2021-01", rows, rowsPx: px }); });
  await p.route("**/data/etf-yield.json", r => J(r, { rows: [{ code: "00919", name: "群益精選高息", yield: 9, n: 12, months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], last: { d: "2026-09-16", cash: 0.7 } }, { code: "0050", name: "元大台灣50", yield: 2.5, n: 2, months: [1, 7] }] }));
  await p.evaluate(() => { localStorage.setItem("kline:watch:hold", JSON.stringify({ "0056": { sh: 10000, cost: 30 }, "2330": { sh: 1000, cost: 500 }, AAPL: { sh: 5, cost: 100 } })); localStorage.setItem("kline:watch:names", JSON.stringify({ "0056": "元大高股息" })); });
  // 我的庫存股息：0056 4 元 × 1 萬股 ＋ 2330 20 元 × 1000 股 = 6 萬
  await p.click('[data-sxg="hold"]'); await p.click("#hx-go"); await p.waitForFunction(() => /一年大約領/.test(document.getElementById("hx-out").innerText));
  let t = await p.textContent("#hx-out"); assert.match(t, /60,000/); assert.match(t, /元大高股息 0056/); assert.ok(!t.includes("AAPL"), "只算台股");
  await p.$eval("#hx-tax", b => b.click()); assert.ok(await p.isVisible("#sec-tax"), "帶到實拿試算會切到那一頁"); assert.equal(await p.inputValue("#tx-div"), "60000");
  // 實拿試算：每次 1.5 萬不扣健保；其他所得 80 萬 → 邊際 12%，合併計稅較划算
  t = await p.textContent("#tx-kpis"); assert.match(t, /合併計稅比較划算/); assert.match(t, /未達 2 萬，不扣/);
  await p.fill("#tx-inc", "6000000"); t = await p.textContent("#tx-kpis"); assert.match(t, /分開計稅比較划算/); assert.match(t, /40%/);
  // 歷史回測
  await p.click('[data-sxg="hist"]'); await p.fill("#hs-from", "2021-01"); await p.$eval("#hs-go", b => b.click()); await p.waitForFunction(() => /年化（IRR）/.test(document.getElementById("hs-out").innerText));
  t = await p.textContent("#hs-out"); assert.match(t, /累積投入[\s\S]*600,000/); assert.match(t, /−20\.0%/, "最大跌幅"); assert.ok(await p.locator("#hs-out svg polyline").count() === 3);
  // 退休提領：4% 法則、股災情境
  await p.click('[data-sxg="ret"]'); t = await p.textContent("#rt-kpis"); assert.match(t, /撐過/);
  // 最後一個 x 刻度（第 30 年）不能被 SVG 右緣切掉；圖例色塊沿用頁面 10×10，不被壓成 3px（#333 C2a）
  // 取元素與量測放同一個 evaluate：$eval 是「先取 handle、再量」兩次往返，中間重畫會量到已移出 DOM 的舊節點（rect 全 0 → cut 恆 ≤ 0.5 空洞通過）；刻度字空集合時 Math.max 也會變 -Infinity 照樣過
  const rt = await p.evaluate(() => { const s = document.querySelector("#rt-chart svg"); if (!s) return null; const r = s.getBoundingClientRect(), ts = [...s.querySelectorAll("text")], sw = document.querySelector("#rt-chart .legend .swatch"), sr = sw?.getBoundingClientRect();
    return { n: ts.length, cut: Math.max(...ts.map(e => e.getBoundingClientRect().right - r.right), ...ts.map(e => r.left - e.getBoundingClientRect().left)), svgSized: r.width > 0 && r.height > 0, sized: ts.every(e => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0; }), conn: s.isConnected && ts.every(e => e.isConnected) && !!sw?.isConnected, swH: sr ? sr.height : 0 }; });
  assert.ok(rt, "找得到退休圖表 SVG（量測沒有撲空）"); assert.ok(rt.conn, "量的是畫面上的節點（SVG、刻度字、圖例色塊都還在 DOM）");
  assert.ok(rt.svgSized, "退休圖 SVG 量到非 0 尺寸"); assert.ok(rt.n > 0 && rt.sized, `刻度字量到 ${rt.n} 個可見節點（空集合或 0 尺寸時 cut 會空洞通過）`);
  assert.ok(rt.cut <= 0.5, `刻度字超出圖框 ${rt.cut}px`); assert.ok(rt.swH >= 9, `圖例色塊高 ${rt.swH}px`);
  t = await p.textContent("#rt-kpis"); assert.match(t, /撐過 30 年的機率/); assert.match(t, /800,000/);
  await p.fill("#rt-draw", "3000000"); t = await p.textContent("#rt-kpis"); assert.match(t, /第 \d+ 年用完/, "提領 15% 會用完");
  // 月月配：0056（季配）＋00878（季配）→ 空月份推薦 00919
  await p.click('[data-sxg="mon"]'); await p.fill("#mm-codes", "0056 00878"); await p.$eval("#mm-go", b => b.click()); await p.waitForFunction(() => /有配息的月份/.test(document.getElementById("mm-out").innerText));
  t = await p.textContent("#mm-out"); assert.match(t, /8 \/ 12/); assert.ok(await p.locator('[data-mmadd="00919"]').count() >= 1, "推薦補空月份");
  assert.ok(await noHOverflow(p), "月月配的 12 個月表格只在表格內捲動，不撐寬整頁（#333：手機 +403px）");
  // 表格只在 #mm-out 內：取元素與量測放同一個 evaluate，$eval 先取 handle 再量，中間重畫會量到 detached 節點（rect 全 0 → 恆通過的空洞斷言）
  const tw = await p.evaluate(() => { const w = document.querySelector("#mm-out .tablewrap"), o = document.getElementById("mm-out"); if (!w || !o) return null; const r = w.getBoundingClientRect();
    return { conn: w.isConnected && o.isConnected, sized: r.width > 0 && r.height > 0, over: r.right - o.getBoundingClientRect().right }; });
  assert.ok(tw, "找得到月月配表格（量測沒有撲空）"); assert.ok(tw.conn && tw.sized, "量的是畫面上、非 0 尺寸的表格節點");
  assert.ok(tw.over <= 1, `月月配表格超出右緣 ${tw.over}px`);
  // 長條高度要跟金額成比例（#333 C2b：原本 3 萬和 2 萬被壓成一樣高）：0056 每季 28,571、00878 每季 20,000
  // $$eval 是「先取 handle、再量」兩次往返，中間重畫會量到 detached 舊節點（rect 全 0 → hr 變 NaN 誤報）；改同一個 evaluate 查完就量，並驗證非空、在 DOM、非 0 尺寸
  const mb = await p.evaluate(() => [...document.querySelectorAll("#mm-out .mm-bars i:not(.zero)")].map(i => { const r = i.getBoundingClientRect(); return { h: r.height, ok: i.isConnected && r.width > 0 && r.height > 0 }; }));
  assert.ok(mb.length > 0, "月月配長條量到非空集合"); assert.ok(mb.every(b => b.ok), "量的是畫面上、非 0 尺寸的長條節點");
  const hr = Math.min(...mb.map(b => b.h)) / Math.max(...mb.map(b => b.h));
  assert.ok(Math.abs(hr - 20000 / 28571) < 0.05, `長條高度比 ${hr.toFixed(2)} 應約 0.70`);
  // 通膨換算
  // 切到「模擬三種做法」群組時左邊控制台要真的顯示（savings-x.js 的 CONSOLE 只有 sim/ms/risk/etf 顯示，#553）：
  // 移除恆真的 || innerWidth > 0（innerWidth 在正常瀏覽器永遠 > 0，斷言變空洞），取而代之量測節點：在 DOM、非 0 尺寸、非 display:none／visibility:hidden
  await p.click('[data-sxg="sim"]');
  const con = await p.evaluate(() => { const c = document.getElementById("console"); if (!c) return null; const r = c.getBoundingClientRect(), s = getComputedStyle(c);
    return { on: c.isConnected && r.width > 0 && r.height > 0 && s.display !== "none" && s.visibility !== "hidden" }; });
  assert.ok(con, "找得到控制台節點（量測沒有撲空）"); assert.ok(con.on, "模擬三種做法有控制台（在 DOM、非 0 尺寸、非 display:none／visibility:hidden）");
  await p.check("#if-on"); assert.ok(await p.locator("#kpis .if-note").count() >= 1); assert.match(await p.textContent("#kpis"), /約等於今天的/);
  assert.ok(await noHOverflow(p), "沒有橫向溢出");
  await ctx.close(); assert.deepEqual(errs, []);
});

// 代號欄按 Enter：輸入法選字中（isComposing／keyCode 229）不能送出，一般 Enter 照常送出
test("代號欄 Enter 不打斷輸入法選字", async () => {
  const { ctx, p, errs } = await open(B, S.url, "savings.html", { width: 390 });
  await p.route("**/api/**", r => r.fulfill({ status: 503, contentType: "application/json", body: '{"ok":false}' }));
  const r = await p.evaluate(() => {
    const key = (el, o = {}) => { const e = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, isComposing: !!o.comp }); if (o.k229) Object.defineProperty(e, "keyCode", { value: 229 }); el.dispatchEvent(e); };
    const dc = document.getElementById("dc-code"), dcOut = document.getElementById("dc-real"), hs = document.getElementById("hs-code"), hsOut = document.getElementById("hs-out"), o = {};
    dc.value = ""; dcOut.textContent = "";
    key(dc, { comp: true }); o.dcComp = dcOut.textContent; key(dc, { k229: true }); o.dc229 = dcOut.textContent; key(dc); o.dcEnter = dcOut.textContent;
    hs.value = "0050"; const before = hsOut.innerText;
    key(hs, { comp: true }); o.hsComp = hsOut.innerText === before; key(hs, { k229: true }); o.hs229 = hsOut.innerText === before; key(hs); o.hsEnter = /抓 0050/.test(hsOut.innerText);
    return o;
  });
  assert.equal(r.dcComp, "", "選字中按 Enter 不送出（股息計算機代號）"); assert.equal(r.dc229, "", "Safari 的 keyCode 229 也要擋");
  assert.equal(r.dcEnter, "請先填代號", "一般 Enter 照常送出");
  assert.ok(r.hsComp && r.hs229, "選字中按 Enter 不送出（歷史回測代號）"); assert.ok(r.hsEnter, "一般 Enter 照常開始回測");
  await ctx.close(); assert.deepEqual(errs.filter(e => !/503|Failed to load resource/.test(e)), []);
});

// 開局崩盤＋高槓桿：負債比所有卡片的資產都多，負債長條仍以同一把尺畫、不超過卡片寬，整頁不溢出（#333 C1b）
for (const width of [390, 1280]) test(`部位明細負債長條不超過卡片 ${width}`, async () => {
  const { ctx, p, errs } = await open(B, S.url, "savings.html", { width, touch: width < 500 });
  await p.click('[data-sxg="sim"]');
  const r = await p.evaluate(() => { const y = LAST.p.yrs, c = LAST.Cv.sn[y], tot = Math.max(LAST.A.sn[y].v, LAST.B.sn[y].C + LAST.B.sn[y].S, 1); c.P = tot * 3; BKY = y; renderBreakdown();
    const card = [...document.querySelectorAll("#bk .bk")][2].getBoundingClientRect(), d = document.querySelector("#bk .stack.debt").getBoundingClientRect(), a = [...document.querySelectorAll("#bk .stack:not(.debt)")].map(e => e.getBoundingClientRect().width);
    return { over: d.right - card.right, dw: d.width, amax: Math.max(...a), an: a.length }; });
  assert.ok(r.over <= 1, `負債長條超出卡片 ${r.over}px`); assert.ok(r.an > 0, "有量到資產長條（空集合時 Math.max 會變 -Infinity 而空洞通過）"); assert.ok(r.amax < r.dw, "負債最大時資產長條按比例縮短");
  assert.ok(await noHOverflow(p)); await ctx.close(); assert.deepEqual(errs, []);
});

// #363：有交易紀錄時，「我的庫存股息」用交易紀錄算出的持股（和股利分頁同一份），不讀舊庫存；全程不寫任何持股存檔
test("我的庫存股息：有交易紀錄就用交易紀錄的持股", async () => {
  const { ctx, p, errs } = await open(B, S.url, "savings.html", { width: 390, touch: true });
  await p.route("**/api/yield**", r => { const cs = new URL(r.request().url()).searchParams.get("codes").split(","); J(r, { ok: true, rows: cs.filter(c => YIELD[c]).map(c => { const y = YIELD[c], cash12 = y.divs.reduce((a, d) => a + d[1], 0); return { code: c, cash12, n: 4, price: y.price, yield: +((cash12 / y.price) * 100).toFixed(2), divs: y.divs }; }) }); });
  const pf = { v: 1, method: "avg", transactions: [
    { id: "a", v: 1, date: "2026-01-05", type: "buy", symbol: "0056", market: "tw", currency: "TWD", shares: 3000, price: 30, fee: 0, tax: 0 },
    { id: "b", v: 1, date: "2026-02-05", type: "sell", symbol: "0056", market: "tw", currency: "TWD", shares: 1000, price: 32, fee: 0, tax: 0 },
    { id: "c", v: 1, date: "2026-01-06", type: "buy", symbol: "AAPL", market: "us", currency: "USD", shares: 5, price: 100, fee: 0, tax: 0 }] };
  const before = await p.evaluate(o => { localStorage.setItem("kline:pf:v1", JSON.stringify(o)); localStorage.setItem("kline:watch:hold", JSON.stringify({ "0056": { sh: 10000, cost: 30 }, "2330": { sh: 1000, cost: 500 } }));
    return ["kline:pf:v1", "kline:pf:recon:v1", "kline:watch:hold"].map(k => localStorage.getItem(k)); }, pf);
  await p.click('[data-sxg="hold"]'); await p.click("#hx-go"); await p.waitForFunction(() => /一年大約領/.test(document.getElementById("hx-out").innerText));
  const t = await p.textContent("#hx-out");
  assert.match(t, /8,000/, "0056 剩 2000 股 × 4 元"); assert.ok(!/2330/.test(t), "舊庫存的 2330 不算"); assert.ok(!t.includes("AAPL"), "只算台股");
  assert.match(t, /持股來自交易紀錄（3 筆交易）/);
  const after = await p.evaluate(() => ["kline:pf:v1", "kline:pf:recon:v1", "kline:watch:hold"].map(k => localStorage.getItem(k)));
  assert.deepEqual(after, before, "只讀，不改任何存檔");
  // 只有舊庫存：照舊讀舊庫存，並標出來源
  await p.evaluate(() => localStorage.removeItem("kline:pf:v1")); await p.click("#hx-go"); await p.waitForFunction(() => /持股來自看盤的庫存/.test(document.getElementById("hx-out").innerText));
  assert.match(await p.textContent("#hx-out"), /60,000/);
  assert.ok(await noHOverflow(p)); await ctx.close(); assert.deepEqual(errs, []);
});

// Codex 審查 #367 P2：只有已確認快照、沒有交易時，用快照股數，來源寫「已確認的庫存快照」，不寫「交易紀錄（0 筆交易）」；全程只讀
test("我的庫存股息：只有庫存快照、沒有交易時用快照的股數並標對來源", async () => {
  const { ctx, p, errs } = await open(B, S.url, "savings.html", { width: 390, touch: true });
  await p.route("**/api/yield**", r => { const cs = new URL(r.request().url()).searchParams.get("codes").split(","); J(r, { ok: true, rows: cs.filter(c => YIELD[c]).map(c => { const y = YIELD[c], cash12 = y.divs.reduce((a, d) => a + d[1], 0); return { code: c, cash12, n: 4, price: y.price, yield: +((cash12 / y.price) * 100).toFixed(2), divs: y.divs }; }) }); });
  const recon = { v: 1, snapshots: [{ id: "s1", date: "2026-03-02", symbol: "0056", market: "tw", currency: "TWD", shares: 5000, avgCost: 30, origin: "import", scope: "partial", status: "confirmed", confirmedAt: "2026-03-02T00:00:00Z", supersededBy: null, batchId: "b1", note: "" }],
    conflicts: [], initialTags: {}, sameDayRelations: {}, imports: [], audit: [], pendingCommit: null };
  // 舊庫存 0056 放 10000 股、快照 5000 股：金額看得出用了哪一邊
  const before = await p.evaluate(o => { localStorage.removeItem("kline:pf:v1"); localStorage.setItem("kline:pf:recon:v1", JSON.stringify(o)); localStorage.setItem("kline:watch:hold", JSON.stringify({ "0056": { sh: 10000, cost: 30 } }));
    return ["kline:pf:v1", "kline:pf:recon:v1", "kline:watch:hold"].map(k => localStorage.getItem(k)); }, recon);
  await p.click('[data-sxg="hold"]'); await p.click("#hx-go"); await p.waitForFunction(() => /一年大約領/.test(document.getElementById("hx-out").innerText));
  const t = await p.textContent("#hx-out");
  assert.match(t, /20,000/, "快照 5000 股 × 4 元"); assert.doesNotMatch(t, /40,000/, "不是舊庫存的 10000 股");
  assert.match(t, /持股來自已確認的庫存快照（1 檔，還沒有交易紀錄）/); assert.doesNotMatch(t, /0 筆交易/);
  assert.deepEqual(await p.evaluate(() => ["kline:pf:v1", "kline:pf:recon:v1", "kline:watch:hold"].map(k => localStorage.getItem(k))), before, "只讀，不改任何存檔");
  assert.ok(await noHOverflow(p)); await ctx.close(); assert.deepEqual(errs, []);
});
