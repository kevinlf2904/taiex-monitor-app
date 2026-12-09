// 今日市場「我的持股與自選」新聞彙整（#471 N3）：第一次按了才抓、最多 8 檔（庫存優先）、合併排序去重、只留 3 天內；按過就記住，之後自動載入；失敗有說明
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });
const J = (r, o) => r.fulfill({ contentType: "application/json", body: JSON.stringify(o) });
const H = 3600e3;

async function mockNews(p, fail = new Set()) {
  const calls = [];
  await p.route("**/api/news?**", r => {
    const u = new URL(r.request().url()), c = u.searchParams.get("code"); calls.push(c);
    if (fail.has(c) || fail.has("*")) return J(r, { ok: false, error: "拿不到新聞（測試）" });
    const now = Date.now();
    J(r, { ok: true, source: "Google 新聞", items: [
      { title: `${c} 最新消息`, source: "測試報", link: `https://example.com/${c}/1`, at: now - (c === "2330" ? 1 : 5) * H },
      { title: "同一則大盤新聞", source: "測試報", link: "https://example.com/same", at: now - 10 * H },
      { title: `${c} 很久以前`, source: "測試報", link: `https://example.com/${c}/old`, at: now - 5 * 24 * H },
      { title: `${c} 壞連結`, source: "測試報", link: "javascript:alert(1)", at: now - 2 * H },
      { title: `${c} 沒有日期`, source: "測試報", link: `https://example.com/${c}/nodate`, at: null },
      { title: `${c} 預定發布`, source: "測試報", link: `https://example.com/${c}/future`, at: now + 24 * H }] });
  });
  return calls;
}
const GROUPS = [{ name: "自選", list: ["2330", "2317", "2454", "2603", "2881", "0050", "T00", "NVDA", "AAPL", "TSLA", "2412"] }];
const openMine = async p => {
  await p.evaluate(() => { showList?.(); W.tdPh = { d: twDay(), ph: "mine" }; setLt("today"); });
  await p.waitForSelector("#lx [data-mc-tab=\"overview\"]", { timeout: 20000 });
  if (await p.getAttribute("#lx [data-mc-tab=\"overview\"]", "aria-selected") !== "true") await p.click("#lx [data-mc-tab=\"overview\"]"); // 我的持股在「市場總覽」分頁
  await p.waitForFunction(() => { const m = document.querySelector("#lx #td-sec-mine"); return m?.querySelector(".td-mine-extras") && m.getBoundingClientRect().height > 0; }, null, { timeout: 20000 });
};
const news = p => p.evaluate(() => [...document.querySelectorAll("#lx .mynews > li")].map(li => [li.querySelector("a").textContent, li.querySelector("[data-sel]").dataset.sel, li.querySelector("a").getAttribute("href")]));

for (const [w, opt] of [[390, { width: 390, touch: true }], [1280, { width: 1280 }]]) {
  test(`持股與自選新聞：按了才抓、最多 8 檔、合併去重、記住自動載入 ${w}`, async () => {
    const { ctx, p, errs } = await open(B, S.url, "watch.html", opt);
    const calls = await mockNews(p);
    await p.evaluate(G => { W.groups = G; W.gi = 0; W.hold = { "6488": { sh: 1000, cost: 300 } }; store.set("watch:groups", G); store.set("watch:hold", W.hold); }, GROUPS);
    await openMine(p);
    assert.match(await p.textContent("#lx #td-sec-mine"), /持股與自選新聞/);
    assert.equal(await p.isVisible('#lx [data-mynews]'), true, "第一次：顯示「載入新聞」");
    await p.waitForTimeout(300); assert.deepEqual(calls, [], "沒按之前不抓新聞");

    await p.click('#lx [data-mynews]');
    await p.waitForSelector("#lx .mynews");
    assert.equal(calls.length, 8, "最多 8 檔");
    assert.equal(calls.includes("6488"), true, "庫存一定在內"); assert.equal(calls.includes("T00"), false, "指數不抓");
    assert.equal(calls.includes("2412"), false, "超過 8 檔的不抓");
    const L = await news(p);
    assert.equal(L[0][1], "2330", "依時間排序：最新的在最前");
    assert.equal(L.filter(x => x[0] === "同一則大盤新聞").length, 1, "同標題只留一則");
    assert.equal(L.some(x => /很久以前/.test(x[0])), false, "只留 3 天內");
    assert.equal(L.some(x => /壞連結/.test(x[0])), false, "非 http 連結不顯示");
    assert.equal(L.some(x => /沒有日期/.test(x[0])), false, "沒有日期無法確認是 3 天內，不顯示");
    assert.equal(L.some(x => /預定發布/.test(x[0])), false, "未來時間的新聞不顯示");
    assert.ok(L.every(x => /^https:\/\//.test(x[2])));
    assert.equal(await p.getAttribute("#lx .mynews a", "target"), "_blank"); assert.equal(await p.getAttribute("#lx .mynews a", "rel"), "noopener noreferrer");
    assert.deepEqual(await p.evaluate(() => store.get("mynews:v1")), { auto: true }, "記住要自動載入");

    // 15 分鐘內重畫不重抓
    const n0 = calls.length; await p.evaluate(() => renderList()); await p.waitForTimeout(300); assert.equal(calls.length, n0, "快取內不重抓");
    // 點股票名稱開個股
    await p.click(`#lx .mynews [data-sel="2330"]`); await p.waitForFunction(() => W.sel === "2330");

    // 重新整理：不用按就自動載入
    await p.reload(); await p.waitForFunction(() => typeof setLt === "function"); await openMine(p);
    await p.waitForSelector("#lx .mynews", { timeout: 20000 }); assert.equal(await p.$("#lx .note [data-mynews]"), null, "按過以後自動載入，不用再按（新聞另有瀏覽器快取，不一定重抓）");

    assert.equal(await noHOverflow(p), true, "沒有橫向溢出");
    await ctx.close(); assert.deepEqual(errs, []);
  });
}

test("持股與自選新聞：部分失敗列出哪幾檔；全部失敗顯示重試；沒有持股自選不顯示 1280", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 1280 });
  const calls = await mockNews(p, new Set(["2317"]));
  await p.evaluate(() => { const G = [{ name: "自選", list: ["2330", "2317"] }]; W.groups = G; W.gi = 0; W.hold = {}; store.set("watch:groups", G); store.set("watch:hold", {}); store.set("mynews:v1", { auto: true }); });
  await openMine(p); await p.waitForSelector("#lx .mynews", { timeout: 20000 });
  assert.match(await p.textContent("#lx #td-sec-mine"), /鴻海 的新聞暫時拿不到|2317 的新聞暫時拿不到/);
  assert.ok((await news(p)).every(x => x[1] === "2330"));

  await p.unrouteAll({ behavior: "ignoreErrors" }); await mockNews(p, new Set(["*"]));
  await p.evaluate(() => { W.groups = [{ name: "自選", list: ["2603", "2881"] }]; renderList(); }); // 換成沒快取過的股票
  await p.waitForSelector('#lx [data-mynews]'); await p.click('#lx [data-mynews]'); await p.waitForFunction(() => /新聞暫時拿不到/.test(document.querySelector("#lx #td-sec-mine").textContent) && document.querySelector('#lx .err [data-mynews]'));

  await p.evaluate(() => { W.groups = [{ name: "自選", list: ["T00"] }]; W.hold = {}; renderList(); });
  assert.doesNotMatch(await p.textContent("#lx #td-sec-mine"), /持股與自選新聞/, "沒有可抓的股票就不顯示");
  assert.ok(calls.length >= 2);
  await ctx.close(); assert.deepEqual(errs, []);
});

test("持股與自選新聞：按「更新」略過快取重抓 1280", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 1280 });
  const calls = await mockNews(p);
  await p.evaluate(() => { const G = [{ name: "自選", list: ["1301", "1303"] }]; W.groups = G; W.gi = 0; W.hold = {}; store.set("watch:groups", G); store.set("watch:hold", {}); });
  await openMine(p); await p.click('#lx [data-mynews]'); await p.waitForSelector("#lx .mynews");
  const n = calls.length; assert.equal(n, 2);
  await p.click('#lx h4 [data-mynews]'); await p.waitForFunction(n => document.querySelector("#lx .mynews") && !/載入中/.test(document.querySelector("#lx #td-sec-mine").textContent), n);
  assert.equal(calls.length, n + 2, "更新會重抓");
  await ctx.close(); assert.deepEqual(errs, []);
});
