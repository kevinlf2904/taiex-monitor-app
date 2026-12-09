// 選股「策略雷達」（#471 N2 第一段）：已存的條件組合記住上次結果，資料更新後列出新進／移出；同一份資料重整不變；刪組合一併清掉；壞資料不報錯
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });
const J = (r, o) => r.fulfill({ contentType: "application/json", body: JSON.stringify(o) });

// [代號, 名稱, 產業, 市場, 當月營收(億), 月增%, 年增%, 累計年增%, EPS, 季營收(億), 稅後淨利(億), 毛利率, 營益率, 淨利率]
const ROWS = [["2330", "台積電", "半導體業", "上市", 3300, 5.1, 36.2, 38.4, 15.2, 9300, 3980, 59.1, 49.5, 42.7], ["2317", "鴻海", "其他電子業", "上市", 7800, -3.2, 12.1, 18.0, 3.1, 18000, 430, 6.2, 2.9, 2.4],
  ["3105", "穩懋", "半導體業", "上櫃", 15, 8, 45, 22, 1.2, 45, 5, 25, 12, 11], ["1101", "台泥", "水泥工業", "上市", 143, 6.0, 7.6, 3.3, 0.38, 713, 45.7, 18.2, 7.3, 6.4]];
const eh = (updated, wmsUp) => ({ updated, streak: { ym: "2026-09", rows: [["2330", "台積電", "半導體業", "上市", 12, 36.2, 3300, 24], ["3105", "穩懋", "半導體業", "上櫃", 6, 45, 15, 0]] },
  pm: { q: "2026Q2", qp: "2026Q1", rows: [["2330", "台積電", "半導體業", "上市", 59.1, 49.5, 42.7, 1.2, 0.8, 0.5, 2, 2, 2, 3], ["3105", "穩懋", "半導體業", "上櫃", 25, 12, 11, wmsUp ? 1 : -1, 0.5, 0.2, 0, 0, 0, 0]] }, pub: { ym: "2026-09", codes: ["2330"] } });
const bw = wmsPe => ({ ok: true, rows: { 2330: [25, 6, 1.5], 2317: [14, 1.5, 3.2], 3105: [wmsPe, 2, 4.5], 1101: [14, 1, 5.2] } });
const SAVED = [{ name: "成長", c: { streak: 6, pm3: true } }, { name: "價值", c: { yoy: 20, pe: 15 } }];

async function setup(p, st) {
  await p.route("**/api/oapi?earn=1", r => J(r, { ok: true, ym: "11509", yq: "115Q2", source: "測試", rows: ROWS }));
  await p.route("**/data/earn-hist.json", r => J(r, eh(st.updated, st.wmsUp)));
  await p.route("**/api/screen?bw=1", r => J(r, bw(st.pe)));
}
const openCombo = async p => {
  await p.evaluate(() => { showList?.(); setLt("screen"); W.scrG = "combo"; renderList(); });
  await p.waitForFunction(() => document.querySelectorAll(".rdlist > li").length === 2 && ![...document.querySelectorAll(".rdlist > li")].some(li => /資料還沒載入|載入資料中/.test(li.textContent)), null, { timeout: 20000 });
};
const rows = p => p.evaluate(() => Object.fromEntries([...document.querySelectorAll(".rdlist > li")].map(li => [li.dataset.rd, { text: li.innerText.replace(/\s+/g, " "), sel: [...li.querySelectorAll(".rdd [data-sel]")].map(b => b.dataset.sel) }])));
const radar = p => p.evaluate(() => store.get("radar:v1", null));

for (const [w, opt] of [[390, { width: 390, touch: true }], [1280, { width: 1280 }]]) {
  test(`策略雷達：建立基準 → 資料更新列出新進／移出 → 同份資料重整不變 → 刪組合清掉 ${w}`, async () => {
    const st = { updated: "2026-10-21T10:00:00Z", wmsUp: false, pe: 12 };
    const { ctx, p, errs } = await open(B, S.url, "watch.html", opt);
    await setup(p, st);
    await p.evaluate(S => { store.set("watch:cbs", S); store.set("watch:cb", S[0].c); W.cb = null; }, SAVED);
    await openCombo(p);
    let R = await rows(p);
    assert.match(R["成長"].text, /符合 1 檔.*建立基準/, "第一次：成長只有台積電，建立基準");
    assert.match(R["價值"].text, /符合 1 檔.*建立基準/, "第一次：價值只有穩懋");
    let A = await radar(p); assert.deepEqual(A["成長"].cur.codes, ["2330"]); assert.equal(A["成長"].prev, null); assert.deepEqual(A["價值"].cur.codes, ["3105"]);

    // 營收三率檔更新（穩懋三率三升）：成長新進穩懋；價值的本益比資料沒有日期，模擬「前一天」的基準後換成本益比 20 → 穩懋移出
    st.updated = "2026-10-22T10:00:00Z"; st.wmsUp = true; st.pe = 20;
    await p.evaluate(() => { const A = store.get("radar:v1"); A["價值"].cur.sig = "er11509|bw1999-01-01"; A["價值"].cur.at = "1999-01-01"; store.set("radar:v1", A); });
    await p.reload(); await p.waitForFunction(() => typeof setLt === "function"); await openCombo(p);
    R = await rows(p);
    assert.match(R["成長"].text, /符合 2 檔/); assert.match(R["成長"].text, /新進 1/); assert.deepEqual(R["成長"].sel, ["3105"], "新進穩懋，可點開個股");
    assert.match(R["成長"].text, /移出 0/);
    assert.match(R["價值"].text, /符合 0 檔/); assert.match(R["價值"].text, /新進 0/); assert.match(R["價值"].text, /移出 1/); assert.deepEqual(R["價值"].sel, ["3105"]);
    A = await radar(p); assert.deepEqual(A["成長"].prev.codes, ["2330"]); assert.deepEqual(A["成長"].cur.codes, ["3105", "2330"], "依月營收年增排序");

    // 同一份資料再重整：基準不動，新進／移出一樣
    await p.reload(); await p.waitForFunction(() => typeof setLt === "function"); await openCombo(p);
    const R2 = await rows(p); assert.deepEqual(R2["成長"].sel, ["3105"]); assert.deepEqual(R2["價值"].sel, ["3105"]);

    // 點新進的股票：開個股
    await p.click('.rdlist [data-rd="成長"] .rdd [data-sel="3105"]'); await p.waitForFunction(() => W.sel === "3105");

    // 刪掉「價值」組合：雷達紀錄一起清掉
    await p.evaluate(() => { showList?.(); setLt("screen"); W.scrG = "combo"; renderList(); }); await p.waitForSelector('[data-cbdel="1"]');
    await p.click('[data-cbdel="1"]');
    await p.waitForFunction(() => document.querySelectorAll(".rdlist > li").length === 1);
    A = await radar(p); assert.deepEqual(Object.keys(A), ["成長"]);

    assert.equal(await noHOverflow(p), true, "沒有橫向溢出");
    await ctx.close(); assert.deepEqual(errs, []);
  });
}

test("策略雷達：改了同名組合的條件就重建基準；沒有已存組合不顯示；壞資料不報錯 1280", async () => {
  const st = { updated: "2026-10-21T10:00:00Z", wmsUp: false, pe: 12 };
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 1280 });
  await setup(p, st);
  await p.evaluate(() => { store.set("watch:cbs", []); W.cb = null; showList?.(); setLt("screen"); W.scrG = "combo"; renderList(); });
  await p.waitForSelector(".cbx"); assert.equal(await p.$(".rdx"), null, "沒有已存組合：不顯示雷達");

  await p.evaluate(S => { store.set("radar:v1", { "成長": { k: "舊條件", cur: { sig: "x", at: "2026-01-01", codes: ["9999"] }, prev: { sig: "y", at: "2025-12-01", codes: ["8888"] } }, "價值": "壞掉", "不存在": { k: 1 } }); store.set("watch:cbs", S); W.cb = null; }, SAVED);
  await openCombo(p);
  const R = await rows(p); assert.match(R["成長"].text, /建立基準/, "條件不同：重建基準，不拿舊條件的結果比");
  const A = await radar(p); assert.deepEqual(Object.keys(A).sort(), ["價值", "成長"].sort(), "不存在的組合清掉"); assert.deepEqual(A["成長"].cur.codes, ["2330"]); assert.equal(A["成長"].prev, null);
  await ctx.close(); assert.deepEqual(errs, []);
});
