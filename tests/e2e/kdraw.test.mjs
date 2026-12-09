// 個股 K 線自己畫線（#471 N1）：水平線、趨勢線依「日期＋價格」記在 kline:draw:v1；換週期對得回、重整還在；復原、清除可還原；壞資料不報錯
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

const openK = async (p, code = "2330", k = "D") => {
  await p.evaluate(c => { select(c); setDtab("tech"); }, code); await p.waitForTimeout(400);
  await p.evaluate(k => document.querySelector(`#kSeg [data-k="${k}"]`).click(), k);
  await p.waitForFunction(k => W.k === k && kChart?.D?.length > 30 && kChart.geo, k, { timeout: 15000 });
  await p.evaluate(() => { const d = $("#klDraw"); if (!d.open) d.open = true; });
};
// 點主圖：x、y 是主圖範圍內的比例（避開右側價格軸與副圖）
// 先把圖捲到畫面中間：390 手機上圖上方的工具列（例如 #475 的事件開關）換行時，主圖下半部會落在畫面外，點不到
const tapAt = async (p, fx, fy) => {
  const r = await p.evaluate(([fx, fy]) => { $("#kChart canvas").scrollIntoView({ block: "center" }); const cv = $("#kChart canvas"), b = cv.getBoundingClientRect(), g = kChart.geo; const top = g.top0 ?? 0, h = g.mainH ?? b.height * 0.5; return { x: b.left + b.width * 0.08 + b.width * 0.75 * fx, y: b.top + top + h * fy }; }, [fx, fy]);
  await p.mouse.click(r.x, r.y);
};
const mine = p => p.evaluate(() => ({ h: (kChart.o.hlines || []).filter(h => /^畫線 /.test(h.label || "")).map(h => h.price), t: (kChart.o.shapes || []).filter(s => s.color === "accent" && s.width === 2 && s.pts.length === 2).map(s => s.pts) }));
const saved = p => p.evaluate(() => store.get("draw:v1", null));

for (const [w, opt] of [[390, { width: 390, touch: true }], [1280, { width: 1280 }]]) {
  test(`畫水平線與趨勢線：存起來、換週 K 對得回、重整還在、復原與清除 ${w}`, async () => {
    const { ctx, p, errs } = await open(B, S.url, "watch.html", opt);
    await openK(p);
    assert.equal(await p.isVisible('[data-kdm="h"]'), true, "畫線區塊有水平線按鈕");
    assert.equal(await p.getAttribute('[data-kdx="undo"]', "disabled"), "", "還沒畫：復原不能按");

    // 水平線：按一次進入畫線模式，點一下就畫好並離開模式
    await p.click('[data-kdm="h"]');
    assert.equal(await p.getAttribute('[data-kdm="h"]', "aria-pressed"), "true");
    assert.match(await p.textContent("#kdNote"), /點圖上要畫水平線的價位/);
    await tapAt(p, 0.5, 0.4);
    let m = await mine(p); assert.equal(m.h.length, 1, "畫出一條水平線");
    assert.equal(await p.getAttribute('[data-kdm="h"]', "aria-pressed"), "false", "畫完離開畫線模式");
    assert.equal(await p.evaluate(() => kChart.pinned), false, "畫線的那一下不固定十字線");
    let s = await saved(p); assert.equal(s["2330"].l.length, 1); assert.equal(s["2330"].l[0].k, "h"); assert.equal(s["2330"].l[0].p, m.h[0]);

    // 沒在畫線模式時點圖：照舊固定十字線，不多畫
    await tapAt(p, 0.3, 0.5); assert.equal((await mine(p)).h.length, 1, "一般點擊不畫線");

    // 趨勢線：兩點連線，日期記成 YYYY-MM-DD（先點的日期比較晚也會排好）
    await p.click('[data-kdm="t"]'); await tapAt(p, 0.8, 0.3);
    assert.match(await p.textContent("#kdNote"), /再點第二個點/);
    await tapAt(p, 0.2, 0.7);
    m = await mine(p); assert.equal(m.t.length, 1, "畫出一條趨勢線");
    s = await saved(p); const t = s["2330"].l[1];
    assert.equal(t.k, "t"); assert.match(t.d1, /^\d{4}-\d{2}-\d{2}$/); assert.ok(t.d1 < t.d2, "兩點依日期排序");
    assert.match(await p.textContent("#klDrawSum"), /這檔 2 條/);

    // 換週 K：兩條都還在，趨勢線對到包含那兩天的週 K
    await p.evaluate(() => document.querySelector('#kSeg [data-k="W"]').click()); await p.waitForFunction(() => W.k === "W" && kChart.D.length > 5);
    m = await mine(p); assert.equal(m.h.length, 1); assert.equal(m.t.length, 1, "週 K 也看得到趨勢線");
    const ok = await p.evaluate(([d1, d2, [[i1], [i2]]]) => { const D = kChart.D, wk = x => weekKey(x); return wk(D[i1].d) === wk(d1) && wk(D[i2].d) === wk(d2); }, [t.d1, t.d2, m.t[0]]);
    assert.equal(ok, true, "趨勢線端點落在對應的那一週");

    // 重整後還在
    await p.reload(); await p.waitForFunction(() => typeof select === "function"); await openK(p);
    m = await mine(p); assert.equal(m.h.length + m.t.length, 2, "重整後畫線還在");

    // 換別檔：不會帶到這檔的畫線
    await openK(p, "2317"); m = await mine(p); assert.equal(m.h.length + m.t.length, 0, "別檔沒有這檔的線");
    await openK(p, "2330");

    // 復原上一條：拿掉最後畫的趨勢線
    await p.click('[data-kdx="undo"]'); m = await mine(p); assert.deepEqual([m.h.length, m.t.length], [1, 0]);
    // 清除這檔：全部拿掉，提示可以還原
    await p.click('[data-kdx="clear"]'); m = await mine(p); assert.equal(m.h.length, 0);
    assert.equal((await saved(p))["2330"], undefined, "清空後不留空殼");
    await p.click("#toast button"); m = await mine(p); assert.equal(m.h.length, 1, "按還原救回來");

    assert.equal(await noHOverflow(p), true, "沒有橫向溢出");
    await ctx.close(); assert.deepEqual(errs, []);
  });
}

test("分 K 只畫水平線，不能畫趨勢線；壞掉的舊資料略過不報錯 1280", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 1280 });
  await p.evaluate(() => store.set("draw:v1", { "2330": { l: [{ k: "h", p: 500 }, { k: "t", d1: "2026-01-05", p1: 480, d2: "2026-02-02", p2: 520 }, { k: "h", p: -1 }, { k: "t", d1: "x", p1: 1, d2: "y", p2: 2 }, null, "abc"] }, "2317": "壞掉" }));
  await openK(p);
  let m = await mine(p); assert.deepEqual(m.h, [500], "只留合法的水平線");
  // 分 K：模擬資料只做判斷用（不打 API），直接讓 kdAttach 以分 K 模式組線
  const r = await p.evaluate(() => { const ex = { hlines: [], shapes: [] }; kdAttach(kChart.D, ex, true); return [ex.hlines.length, ex.shapes.length]; });
  assert.deepEqual(r, [1, 0], "分 K 只有水平線");
  const blocked = await p.evaluate(() => { W.kdMode = "t"; const k0 = W.k; W.k = "5"; const rv = kdTap(10, 500); const note = $("#kdNote").textContent; W.k = k0; W.kdMode = null; return [rv, note]; });
  assert.deepEqual(blocked, [true, "趨勢線請切到日／週／月 K 再畫"]);
  // 日期對不到（比資料最早那天所在的期間還早）：不畫
  assert.equal(await p.evaluate(() => kdIdx(kChart.D, "1990-01-02")), -1);
  assert.equal(await p.evaluate(() => kdIdx(kChart.D, "2999-01-02")), -1);
  await ctx.close(); assert.deepEqual(errs, []);
});

test("每檔上限 20 條；超過 200 檔刪最久沒動的 1280", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 1280 });
  await openK(p);
  const r = await p.evaluate(() => {
    kdSave("2330", Array.from({ length: 20 }, (_, i) => ({ k: "h", p: 400 + i })));
    W.kdMode = "h"; const rv = kdTap(10, 600); const n = kdOf("2330").length, note = $("#kdNote").textContent; W.kdMode = null;
    const A = {}; for (let i = 0; i < 205; i++) A["C" + i] = { l: [{ k: "h", p: 1 }], at: i + 1 }; store.set("draw:v1", A); kdSave("NEW1", [{ k: "h", p: 2 }]);
    const all = store.get("draw:v1", {}); return [rv, n, note, Object.keys(all).length, "C0" in all, "NEW1" in all, "C204" in all];
  });
  assert.deepEqual(r.slice(0, 2), [true, 20], "滿 20 條不再加");
  assert.match(r[2], /已經畫了 20 條/);
  assert.deepEqual(r.slice(3), [200, false, true, true], "超過 200 檔刪最舊的，新畫的留著");
  await ctx.close(); assert.deepEqual(errs, []);
});
