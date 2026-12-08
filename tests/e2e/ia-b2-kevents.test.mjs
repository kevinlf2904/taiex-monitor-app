// #471 G2（PR③b）：日 K 疊加除權息、法說會、月營收公布事件標記
// 驗：預設開除權息＋法說、關營收；開關記在 kline:kchart:v1:events；週 K、指數、美股不畫也不顯示開關；沒有資料不補假事件；零 console 錯誤
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });
const J = (r, b) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(b) });

async function setup(width, touch, cal) {
  const o = await open(B, S.url, "watch.html", { width, touch }), { ctx, p } = o; let calHits = 0;
  await ctx.route("**/api/calendar**", r => { calHits++; J(r, cal); });
  await p.evaluate(() => { localStorage.removeItem("kline:kchart:v1:events"); W.cal = null; W.kevCalTried = false; W.k = "D"; select("2330"); }); // 頁面開啟時已用預設假資料載過行事曆：清掉，改用這個測試的資料
  await p.waitForTimeout(500); await p.evaluate(() => setDtab("tech"));
  await p.waitForFunction(() => kChart?.D?.length > 100, null, { timeout: 15000 }); await p.waitForTimeout(500);
  return { ...o, calHits: () => calHits };
}
const evs = p => p.evaluate(() => (kChart.o.events || []).map(e => ({ d: String(kChart.D[e.i].d).slice(0, 10), k: e.k, t: e.t })));
const CAL = { ok: true, rows: [{ date: "2026-09-17", code: "2330", name: "台積電", kind: "除息", cash: 4.5 }, { date: "2026-09-17", code: "2317", name: "鴻海", kind: "除息", cash: 5 }],
  conf: [{ date: "2026-09-24", time: "14:00", code: "2330", name: "台積電" }, { date: "2026-09-25", code: "2454", name: "聯發科" }], hol: [], holOk: true };

for (const [w, touch] of [[1280, false], [390, true]]) {
  test(`K 線事件標記：預設、切換、記憶、只畫這一檔（${w}px）`, async () => {
    const { ctx, p, errs, calHits } = await setup(w, touch, CAL);
    assert.equal(await p.$eval("#kEv", e => e.hidden), false, "台股日 K 顯示事件開關");
    let E = await evs(p);
    assert.ok(E.some(e => e.d === "2026-09-17" && e.k === "div" && e.t === "息"), "行事曆的除息日：" + JSON.stringify(E));
    assert.ok(E.some(e => e.d === "2026-01-12" && e.k === "div"), "配息資料 2026-01-10（週六）順延到下一根 K 棒");
    assert.ok(E.some(e => e.d === "2026-09-24" && e.k === "conf" && e.t === "說"), "法說會");
    assert.ok(!E.some(e => e.k === "rev"), "營收預設關");
    assert.ok(!E.some(e => e.d === "2026-09-25"), "別檔的法說會不畫");
    assert.equal(E.filter(e => e.d === "2026-09-17" && e.k === "div").length, 1, "同一天同類事件只畫一次");
    assert.equal(calHits(), 1, "行事曆（全市場一份）只抓一次");

    await p.click('#kEv [data-kev="rev"]'); await p.waitForTimeout(300);
    E = await evs(p);
    assert.ok(E.some(e => e.d === "2026-09-10" && e.k === "rev" && e.t === "營"), "8 月營收公布（9/10）：" + JSON.stringify(E.filter(e => e.k === "rev").slice(-3)));
    assert.ok(E.some(e => e.d === "2026-05-11" && e.k === "rev"), "5/10 週日順延到 5/11");
    await p.click('#kEv [data-kev="div"]'); await p.waitForTimeout(300);
    assert.ok(!(await evs(p)).some(e => e.k === "div"), "關掉除權息");
    assert.deepEqual(JSON.parse(await p.evaluate(() => localStorage.getItem("kline:kchart:v1:events"))), { div: false, conf: true, rev: true });
    assert.equal(await p.evaluate(() => localStorage.getItem("kline:chartMk")), null, "不動型態標記設定");

    // 十字線停在事件那天：圖例列出事件
    const i = await p.evaluate(() => kChart.o.events.find(e => e.k === "conf").i);
    await p.evaluate(i => { kChart.view = kChart.clampView(Math.max(0, i - 30), 60); kChart.hover = i; kChart.draw(); }, i); await p.waitForTimeout(100);
    assert.match(await p.evaluate(() => kChart.legend.textContent), /事件法說會 14:00/);

    // 週 K：不畫事件、開關藏起來
    await p.click('#kSeg [data-k="W"]'); await p.waitForTimeout(500);
    assert.deepEqual(await evs(p), [], "週 K 不畫"); assert.equal(await p.$eval("#kEv", e => e.hidden), true);
    // 重新整理後開關記住
    await p.reload(); await p.waitForTimeout(600);
    await p.evaluate(() => { W.k = "D"; select("2330"); }); await p.waitForTimeout(400); await p.evaluate(() => setDtab("tech"));
    await p.waitForFunction(() => kChart?.D?.length > 100, null, { timeout: 15000 }); await p.waitForTimeout(400);
    assert.deepEqual(await p.$$eval("#kEv [data-kev]", B => B.map(b => b.getAttribute("aria-pressed"))), ["false", "true", "true"]);
    assert.deepEqual(errs, []);
    await ctx.close();
  });
}

test("K 線事件標記：指數、美股不畫；行事曆失敗時不畫假事件、不報錯", async () => {
  const { ctx, p, errs } = await setup(1280, false, { ok: false, error: "mock" });
  await p.route("**/api/yield**", r => J(r, { ok: true, rows: [] }));
  const E = await evs(p);
  assert.ok(E.every(e => e.k === "div" && ["2026-01-12", "2025-07-10"].includes(e.d)), "只剩配息資料裡的日子：" + JSON.stringify(E));
  await p.evaluate(() => select("T00")); await p.waitForTimeout(600); await p.evaluate(() => setDtab("tech")); await p.waitForTimeout(600);
  assert.deepEqual(await evs(p), []); assert.equal(await p.$eval("#kEv", e => e.hidden), true, "指數不顯示事件開關");
  await p.evaluate(() => select("AAPL")); await p.waitForTimeout(600); await p.evaluate(() => setDtab("tech")); await p.waitForTimeout(600);
  assert.deepEqual(await evs(p), []); assert.equal(await p.$eval("#kEv", e => e.hidden), true, "美股不顯示事件開關");
  assert.deepEqual(errs, []);
  await ctx.close();
});
