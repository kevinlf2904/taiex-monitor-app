// #471 G4（PR③a）：市場 › 資金籌碼 › 籌碼動向 › 期權籌碼（期貨淨未平倉＋選擇權 Put/Call＋臺指選最大痛點集中一頁）
// 驗：深連結 #market/flow/chips/deriv、三塊都在、期貨拿不到時說明原因不補數字、選擇權過期標示、大盤頁留跳轉連結、
//     籌碼總覽改成連結不重複、記憶 nav:v1:flowChips、獨立 watch.html 不變、390／1280 不溢出、零 console 錯誤
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, watchFrame, noHOverflow, mock } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });
const J = (r, b) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(b) });
const CHIPX = { date: "2026-11-24", lend: {}, dt: {}, pcr: [["2026-11-23", 98.1, 105.2], ["2026-11-24", 112.5, 118.4]], notes: [],
  txo: { date: "2026-11-24", exps: [{ exp: "202612", label: "12 月（月選）", mp: 23500, cOI: 2100, pOI: 750, pcr: 35.71, cMax: 24000, pMax: 23000, rows: [[23000, 100, 500], [23500, 800, 200], [24000, 1200, 50]] }] } };
const FUT = { date: "2026-11-24", source: "期交所三大法人", rows: [{ who: "外資", tx: -110584, txChg: -601, mtx: 6151, mtxChg: -591 }, { who: "投信", tx: 106311, txChg: 151, mtx: -25, mtxChg: 4 }], retail: { mtx: -4655, mtxChg: 845 } };
const MKS = fut => ({ ok: true, fetchedAt: "2026-11-24T08:00:00Z", margin: null, futures: fut, ...(fut ? {} : { futuresError: "期交所 OpenAPI：HTTP 403" }) });

async function openIa(hash, { width = 1280, touch = false, fut = FUT, seed = null } = {}) {
  const ctx = await B.newContext({ viewport: { width, height: 860 }, hasTouch: touch, isMobile: touch, serviceWorkers: "block" });
  await mock(ctx);
  await ctx.route("**/data/chipx.json**", r => J(r, CHIPX));
  await ctx.route("**/api/mktstats**", r => J(r, MKS(fut)));
  await ctx.addInitScript(s => { localStorage.setItem("kline:watch:onbOff", "true"); for (const [k, v] of Object.entries(s || {})) localStorage.setItem("kline:" + k, JSON.stringify(v)); }, seed);
  const p = await ctx.newPage(), errs = []; p.on("pageerror", e => errs.push(e.message));
  await p.goto(`${S.url}/learner/index.html#${hash}`, { waitUntil: "domcontentloaded" });
  return { ctx, p, errs, f: await watchFrame(p) };
}

for (const [width, touch] of [[1280, false], [390, true]]) {
  test(`期權籌碼：深連結、三塊內容、記憶、不溢出（${width}px）`, async () => {
    const { ctx, p, errs, f } = await openIa("market/flow/chips/deriv", { width, touch });
    await f.waitForFunction(() => W.lt === "money" && W.mf.view === "chips" && W.mf.chipsSub === "deriv", null, { timeout: 15000 });
    await f.waitForSelector("#lx .deriv .txo .txo-r.mp", { timeout: 10000 });
    await f.waitForFunction(() => /台指期/.test($("#lx .deriv")?.innerText || ""), null, { timeout: 10000 });
    const t = await f.textContent("#lx .deriv");
    assert.match(t, /期貨淨未平倉[\s\S]*外資[\s\S]*-110,584[\s\S]*散戶[\s\S]*-4,655/, "期貨三大法人＋散戶");
    assert.match(t, /選擇權 Put\/Call 比[\s\S]*2026-11-24[\s\S]*118\.4%/, "Put/Call 比，新的在上面");
    assert.match(t, /臺指選擇權未平倉分佈與最大痛點[\s\S]*最大痛點\s*23,500/);
    assert.equal(await f.$eval('#lx [data-flowchips="deriv"]', b => b.getAttribute("aria-pressed")), "true");
    assert.equal(await f.evaluate(() => JSON.parse(localStorage.getItem("kline:nav:v1:flowChips"))), "deriv");
    assert.match(await p.evaluate(() => location.hash), /market\/flow\/chips\/deriv/);
    assert.ok(await noHOverflow(p), "外層不溢出"); assert.ok(await noHOverflow(f), "iframe 內不溢出");
    if (touch) { const h = await f.evaluate(() => Math.min(...[...document.querySelectorAll("#lx .afchips button")].map(b => Math.round(b.getBoundingClientRect().height))));
      assert.ok(h >= 44, `子分頁觸控高 ≥ 44（${h}）`); }
    // 籌碼總覽不再重複畫選擇權，改成連結；點連結回到期權籌碼
    await f.click('#lx [data-flowchips="overview"]'); await f.waitForFunction(() => W.mf.chipsSub === "overview");
    assert.equal(await f.$("#lx .txo"), null, "總覽不重複畫選擇權未平倉");
    await f.click('#lx .watch-xref [data-flowchips="deriv"]'); await f.waitForSelector("#lx .deriv .txo");
    assert.deepEqual(errs, []);
    await ctx.close();
  });
}

test("期權籌碼：期貨拿不到時寫原因、不補數字；選擇權過期標示", async () => {
  const { ctx, p, errs, f } = await openIa("market/flow/chips/deriv", { fut: null });
  await f.waitForSelector("#lx .deriv .fut-na", { timeout: 15000 });
  assert.match(await f.textContent("#lx .deriv .fut-na"), /暫時拿不到期交所的三大法人未平倉資料（期交所 OpenAPI：HTTP 403）/);
  assert.equal(await f.$("#lx .deriv table.mkst"), null, "沒有假表格");
  await f.evaluate(() => { W.today = "2026-12-05"; renderList(); }); await f.waitForSelector("#lx .deriv .txo-stale");
  assert.match(await f.textContent("#lx .deriv .txo-stale"), /已 11 天沒有更新/);
  assert.deepEqual(errs, []);
  await ctx.close();
});

test("期權籌碼：大盤頁留跳轉連結；舊 flowChips 值相容；獨立 watch.html 不受影響", async () => {
  const { ctx, p, errs, f } = await openIa("market/tw", { seed: { "nav:v1:flowChips": "broker" } });
  await f.waitForFunction(() => W.lt === "mkt", null, { timeout: 15000 });
  // 大盤頁的盤後區塊要 /api/market 才畫：直接用同一支函式產生，放進頁面點連結
  await f.evaluate(() => loadMktStats(true)); await f.waitForFunction(() => W.mks?.ok, null, { timeout: 10000 });
  const h = await f.evaluate(() => { const sec = (t, b, e = "") => `<section class="mk"><h3>${t}<span class="note">${e}</span></h3>${b}</section>`, h = mktPostStatsHtml(sec);
    const d = document.createElement("div"); d.id = "futProbe"; d.innerHTML = h; $("#lx").prepend(d); return h; });
  assert.match(h, /期貨淨未平倉[\s\S]*台指期[\s\S]*看完整期權未平倉與最大痛點/, "大盤摘要保留，連結放在期貨區塊裡");
  assert.equal(await f.evaluate(() => W.mf.chipsSub), "broker", "舊值 broker 照常讀到");
  await f.click('#futProbe .fut-xref [data-iago="market/flow/chips/deriv"]');
  await f.waitForFunction(() => W.lt === "money" && W.mf.chipsSub === "deriv", null, { timeout: 10000 });
  await f.waitForSelector("#lx .deriv .txo");
  assert.deepEqual(errs, []);
  await ctx.close();
  // 獨立 watch.html（非 IA）：盤後 → 籌碼動向照舊有選擇權區塊，沒有期權籌碼分頁
  const o = await open(B, S.url, "watch.html", { width: 1280 });
  await o.p.evaluate(c => { W.chipx = c; W.tdccR = { err: "x" }; W.afView = "chipx"; setLt("after"); renderList(); }, CHIPX);
  await o.p.waitForSelector("#lx .txo .txo-r.mp");
  assert.equal(await o.p.$('[data-flowchips="deriv"]'), null);
  assert.equal(await o.p.$("#lx .fut-xref"), null);
  assert.deepEqual(o.errs, []);
  await o.ctx.close();
});
