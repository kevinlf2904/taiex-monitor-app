// 最終驗收 DEF-02、DEF-04：桌面上投資組合（庫存 → 交易紀錄）用全寬版面，點持股打開右側抽屜；即時損益等清單型分頁維持雙欄；手機不受影響。
// 「‹ 返回」放在頂端固定的標題列（#393 UI-01），不浮在內容上；捲到哪裡都看得到、不蓋住內容。固定假資料
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });
const TX = [{ id: "d", v: 1, date: "2026-01-02", type: "deposit", market: "tw", currency: "TWD", amount: 500000 },
  ...["2330", "2317", "2454", "2303", "2882", "0050"].map((s, i) => ({ id: "b" + i, v: 1, date: "2026-01-05", type: "buy", symbol: s, market: "tw", currency: "TWD", shares: 100, price: 100 + i * 10, fee: 0, tax: 0 }))];
const go = (p, hv, view = "home") => p.evaluate(([tx, hv, v]) => { store.set("pf:v1", { v: 1, method: "avg", transactions: tx, at: "x" }); W.lg = { view: v }; W.holdView = hv; W.holdMkt = "tw"; setLt("hold"); }, [TX, hv, view]);

test("桌面 1280：投資組合全寬、點持股開右側抽屜；切到即時損益回到雙欄", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 1280 });
  await go(p, "tx"); await p.waitForSelector(".hmcard .hmrow", { timeout: 30000 });
  const w = await p.evaluate(() => ({ wide: $("#main").classList.contains("wide"), lx: $("#lx").getBoundingClientRect().width }));
  assert.equal(w.wide, true, "交易紀錄（投資組合）用全寬"); assert.ok(w.lx > 1000, "內容寬度 " + w.lx);
  await p.click(".hmcard .hmrow"); await p.waitForFunction(() => $("#main").classList.contains("show-detail") && getComputedStyle($(".w-detail")).position === "fixed", null, { timeout: 10000 });
  await p.evaluate(() => { $("#main").classList.remove("show-detail"); W.holdView = "pnl"; renderList(); });
  assert.equal(await p.evaluate(() => $("#main").classList.contains("wide")), false, "即時損益維持雙欄（左清單、右個股）");
  await p.evaluate(() => { W.holdView = "tx"; renderList(); }); assert.equal(await p.evaluate(() => $("#main").classList.contains("wide")), true, "切回交易紀錄又是全寬");
  assert.ok(await p.evaluate(w => document.documentElement.scrollWidth <= w + 1, 1280));
  await ctx.close(); assert.deepEqual(errs, []);
});

test("手機 390：不用全寬（本來就是單欄）", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 390, touch: true });
  await go(p, "tx"); await p.waitForSelector(".hmcard", { timeout: 30000 });
  assert.equal(await p.evaluate(() => $("#main").classList.contains("wide")), false);
  await ctx.close(); assert.deepEqual(errs, []);
});

for (const [width, touch] of [[390, true], [768, true], [1280, false]]) test(`「‹ 返回」在標題列、不蓋住內容 ${width}`, async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width, touch });
  await go(p, "tx", "alloc"); await p.waitForSelector("#lx .alcard", { timeout: 30000 });
  await p.evaluate(() => { history.replaceState({ ...(history.state || {}), d: 1 }, ""); navBackUi(); });
  assert.equal(await p.evaluate(() => !$("#navBack").hidden && !!$("#navBack").closest(".w-top") && getComputedStyle($("#navBack")).position !== "fixed"), true, "返回在標題列裡，不是浮動按鈕");
  assert.ok(await p.evaluate(w => document.documentElement.scrollWidth <= w + 1 && $(".w-top").scrollWidth <= $(".w-top").clientWidth + 1, width), "標題列放得下，沒有橫向溢出");
  // 捲到中間、捲到最下面（整頁和清單欄都捲），按鈕都在畫面頂端的標題列裡、按得到
  for (const f of [0.5, 1]) {
    await p.evaluate(f => { scrollTo(0, (document.documentElement.scrollHeight - innerHeight) * f); const l = $(".w-list"); if (l) l.scrollTop = (l.scrollHeight - l.clientHeight) * f; }, f); await p.waitForTimeout(200);
    const r = await p.evaluate(() => { const b = $("#navBack").getBoundingClientRect(), t = $(".w-top").getBoundingClientRect(), c = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return { top: b.top, tb: t.bottom, hit: c === $("#navBack") || $("#navBack").contains(c) }; });
    assert.ok(r.top >= 0 && r.top < r.tb, `捲到 ${f}：按鈕在頂端標題列（${Math.round(r.top)}）`); assert.equal(r.hit, true, `捲到 ${f}：按鈕上面沒有別的東西蓋住`);
  }
  await p.evaluate(() => { history.replaceState({ ...(history.state || {}), d: 0 }, ""); navBackUi(); });
  assert.equal(await p.evaluate(() => $("#navBack").hidden && !$(".w-top").classList.contains("navback-on")), true, "回到第一頁就收起來");
  await ctx.close(); assert.deepEqual(errs, []);
});
