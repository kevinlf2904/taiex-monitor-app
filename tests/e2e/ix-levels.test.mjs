// 看盤頁加權 K 線：畫今日市場技術攻防的壓力、分水嶺、支撐（中性色 --level，標「推估」）；週 K、月 K、個股不畫（#210 第 3 項）
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

const DAY = "2026-10-05";
const bars = n => Array.from({ length: n }, (_, k) => ({ d: DAY, t: `${String(9 + Math.floor(k / 60)).padStart(2, "0")}:${String(k % 60).padStart(2, "0")}`, o: 100 + k, h: 101 + k, l: 99 + k, c: 100.5 + k, v: 100 }));
const lines = p => p.evaluate(() => (kChart.o.hlines || []).map(h => [h.kind, h.price, h.label, h.color]));
const stub = (p, L) => p.evaluate(L => { window.KLMarketCenter = { ...window.KLMarketCenter, technicalLevels: () => L }; }, L);
const openK = async (p, code, k, test) => {
  await p.evaluate(c => { select(c); }, code); await p.waitForTimeout(600); await p.evaluate(() => setDtab("tech"));
  await p.evaluate(k => document.querySelector(`#kSeg [data-k="${k}"]`).click(), k);
  await p.waitForFunction(test, null, { timeout: 15000 });
};

for (const [w, opt] of [[390, { width: 390, touch: true }], [1280, { width: 1280 }]]) {
  test(`加權 5 分 K：畫壓力、分水嶺、支撐三條線，中性色、標推估；收盤後的推估寫日期 ${w}`, async () => {
    const { ctx, p, errs } = await open(B, S.url, "watch.html", opt);
    await ctx.route(/\/api\/intraday\?(?!.*spark=1)/, r => { const u = new URL(r.request().url());
      if (u.searchParams.get("before")) return r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, bars: [], end: true, unit: "億元" }) });
      r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, code: "T00", source: "富果", date: DAY, tf: 1, prev: 100, unit: "億元", amountNa: false, session: { open: "09:00", close: "13:30" }, bars: bars(30) }) }); });
    await stub(p, { pressure: 125.4, pivot: 112, support: 101.2, forDate: DAY, estimate: false });
    await openK(p, "T00", "5", () => typeof kChart !== "undefined" && kChart?.D?.length && kChart.D[0].d.includes(" "));
    const lv = await p.evaluate(() => cssVar("--level")); assert.ok(lv, "--level 有值");
    assert.deepEqual(await lines(p), [["壓力", 125.4, "壓力 125（推估）", lv], ["分水嶺", 112, "分水嶺 112（推估）", lv], ["支撐", 101.2, "支撐 101（推估）", lv]]);
    assert.match(await p.textContent("#kNote"), /・今日市場推估：壓力 125／分水嶺 112／支撐 101$/, "說明列寫出三個價位（超出畫面的線也看得到數字）");
    await stub(p, { pressure: 125, pivot: 112, support: 101, forDate: "2026-10-06", estimate: true });
    await p.evaluate(() => drawK());
    assert.match((await lines(p))[1][2], /^分水嶺 112（10\/06 推估）$/, "收盤後是下一交易日的推估");
    assert.match(await p.textContent("#kNote"), /今日市場 10\/06 推估：/);
    // 價位很接近的兩條線（例如疊加的支撐壓力和推估位階）：標籤要錯開，不疊在一起（#378 Antigravity 驗證）
    await stub(p, { pressure: 125, pivot: 112, support: 111.9, forDate: DAY, estimate: false }); await p.evaluate(() => drawK());
    const ys = await p.evaluate(() => [...kChart.hlabY]); assert.equal(ys.length, 3);
    const sy = [...ys].sort((a, b) => a - b); assert.ok(sy[1] - sy[0] >= 15 && sy[2] - sy[1] >= 15, `標籤錯開至少 15px：${ys}`);
    await stub(p, null); await p.evaluate(() => drawK());
    assert.deepEqual(await lines(p), [], "沒有位階就不畫");
    assert.match(await p.textContent("#kNote"), /今日市場的推估位階還沒算出來（打開「今日市場」一次就會畫上）/, "盤中還沒有今天的推演：寫出怎麼產生，不默默不畫");
    assert.equal(await noHOverflow(p), true, "沒有橫向溢出");
    await ctx.close(); assert.deepEqual(errs, []);
  });
}

test("水平線標籤錯開 hlabLayout：間隔至少 15、超出範圍往回推、順序不變", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 390, touch: true });
  const r = await p.evaluate(() => [hlabLayout([100, 105, 300], 0, 400), hlabLayout([395, 390], 0, 400), hlabLayout([-5], 0, 400), hlabLayout([], 0, 400)]);
  assert.deepEqual(r, [[100, 115, 300], [400, 385], [0], []]);
  await ctx.close(); assert.deepEqual(errs, []);
});

test("加權日 K：畫三條位階線（Codex 審查 #378 P3：日 K 也要有斷言） 1280", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 1280 });
  await p.evaluate(() => { select("T00"); setDtab("tech"); }); await p.waitForTimeout(600);
  await p.evaluate(() => document.querySelector('#kSeg [data-k="D"]').click());
  await p.waitForFunction(() => W.k === "D" && kChart?.D?.length > 30 && !kChart.D[0].d.includes(" "), null, { timeout: 15000 });
  const last = await p.evaluate(() => kChart.D.at(-1).c), L = { pressure: last * 1.01, pivot: last, support: last * 0.99, forDate: DAY, estimate: false };
  await stub(p, L); await p.evaluate(() => drawK());
  const lv = await p.evaluate(() => cssVar("--level"));
  assert.deepEqual((await lines(p)).filter(x => /推估/.test(x[2])).map(x => [x[0], x[1], x[3]]), [["壓力", L.pressure, lv], ["分水嶺", L.pivot, lv], ["支撐", L.support, lv]]);
  // 推估位階線半透明（soft），不擋 K 棒；其他水平線（疊加的支撐壓力）不受影響
  assert.deepEqual(await p.evaluate(() => kChart.o.hlines.filter(h => /推估/.test(h.label || "")).map(h => h.soft)), [true, true, true]);
  // 「位階線」按鈕可以關掉，關掉後不畫但說明列仍寫三個價位；設定記住，重畫後維持（#378 後續）
  assert.equal(await p.isVisible("#ixLvBtn"), true); assert.equal(await p.getAttribute("#ixLvBtn", "aria-pressed"), "true");
  await p.click("#ixLvBtn");
  assert.equal((await lines(p)).filter(x => /推估/.test(x[2])).length, 0, "關掉後不畫");
  assert.equal(await p.getAttribute("#ixLvBtn", "aria-pressed"), "false"); assert.equal(await p.textContent("#ixLvBtn"), "位階線：關");
  assert.match(await p.textContent("#kNote"), /推估：壓力 .+／分水嶺 .+／支撐 .+（位階線已關）/);
  assert.equal(await p.evaluate(() => store.get("ixlv:v1:on", true)), false, "記住關閉");
  await p.evaluate(() => drawK()); assert.equal((await lines(p)).filter(x => /推估/.test(x[2])).length, 0, "重畫後仍是關");
  await p.click("#ixLvBtn"); assert.equal((await lines(p)).filter(x => /推估/.test(x[2])).length, 3, "再按一次打開");
  await ctx.close(); assert.deepEqual(errs, []);
});

test("週 K、月 K 與個股不畫今日市場位階 1280", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 1280 });
  await stub(p, { pressure: 125, pivot: 112, support: 101, forDate: DAY, estimate: false });
  await p.evaluate(() => { select("T00"); setDtab("tech"); });
  await p.evaluate(() => { W.k = "W"; drawK(); });
  assert.equal((await p.evaluate(() => (kChart.o?.hlines || []).filter(h => /推估/.test(h.label || "")).length)), 0, "週 K 不畫");
  await p.evaluate(() => { W.k = "M"; drawK(); });
  assert.equal((await p.evaluate(() => (kChart.o?.hlines || []).filter(h => /推估/.test(h.label || "")).length)), 0, "月 K 不畫（Codex 審查 #378 P3）");
  await p.evaluate(() => { select("2330"); W.k = "D"; drawK(); });
  assert.equal((await p.evaluate(() => (kChart.o?.hlines || []).filter(h => /推估/.test(h.label || "")).length)), 0, "個股不畫");
  assert.equal(await p.isVisible("#ixLvBtn"), false, "個股不顯示位階線按鈕");
  await ctx.close(); assert.deepEqual(errs, []);
});
