// 盤後資料 → 籌碼動向：臺指選擇權各履約價未平倉長條、最大痛點標示、切換到期；固定假資料，390／1280 不溢出
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });
const TXO = { date: "2026-11-24", exps: [
  { exp: "202611W4", label: "11 月第 4 週", mp: 23500, cOI: 30, pOI: 40, pcr: 133.33, cMax: 23500, pMax: 23500, rows: [[23500, 30, 40]] },
  { exp: "202612", label: "12 月（月選）", mp: 23500, cOI: 2100, pOI: 750, pcr: 35.71, cMax: 24000, pMax: 23000, rows: [[23000, 100, 500], [23500, 800, 200], [24000, 1200, 50]] }] };

for (const width of [390, 1280]) test(`臺指選擇權未平倉分佈 ${width}`, async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width, touch: width < 500 });
  await p.evaluate(t => { W.chipx = { date: "2026-11-24", lend: {}, dt: {}, pcr: [], notes: [], txo: t }; W.tdccR = { err: "x" }; W.txoI = 0; W.af = "chipx"; setLt("after"); renderList(); }, TXO);
  await p.click('[data-af="chipx"]').catch(() => {});
  await p.waitForSelector("#lx .txo .txo-r.mp");
  let t = await p.textContent("#lx");
  assert.match(t, /臺指選擇權未平倉分佈與最大痛點/); assert.match(t, /最大痛點\s*23,500[\s\S]*11 月第 4 週/);
  await p.click('#lx [data-txo="1"]'); await p.waitForFunction(() => /12 月（月選）・資料日/.test($("#lx").innerText));
  t = await p.textContent("#lx .txo");
  assert.ok(t.indexOf("24,000") < t.indexOf("23,000"), "履約價由高到低");
  assert.equal(await p.$$eval("#lx .txo-r:not(.txo-h)", r => r.length), 3); assert.match(await p.textContent("#lx .txo-r.mp"), /23,500 ◆/);
  const w = await p.$$eval("#lx .txo-c i", a => a.map(i => i.style.width)); assert.deepEqual(w, ["100%", "67%", "8%"], "買權 1200 最長");
  // 資料日太舊要明白標出來；今天的資料不標（Codex 審查 #372 P2）
  await p.evaluate(() => { W.today = "2026-12-01"; renderList(); }); await p.waitForSelector("#lx .txo-stale");
  assert.match(await p.textContent("#lx .txo-stale"), /資料日 2026-11-24，已 7 天沒有更新/);
  await p.evaluate(t => { W.chipx.txo = { ...t, date: W.today }; renderList(); }, TXO); await p.waitForSelector("#lx .txo .txo-r.mp");
  assert.equal(await p.$("#lx .txo-stale"), null, "今天的資料不標過期");
  // 某一側沒有未平倉：最大未平倉顯示「—」
  await p.evaluate(t => { W.chipx.txo = { ...t, date: W.today, exps: [{ ...t.exps[1], pMax: null }] }; W.txoI = 0; renderList(); }, TXO); await p.waitForSelector("#lx .txo .txo-r.mp");
  assert.match(await p.textContent("#lx .qx-cards"), /賣權最大未平倉\s*—/);
  // 5 位數口數、長條 65%～100% 時，長條末端不可切過數字（Antigravity 驗證 #372 P3）
  await p.evaluate(t => { W.chipx.txo = { ...t, date: W.today, exps: [{ ...t.exps[1], rows: [[23000, 26000, 26000], [23500, 23100, 17400], [24000, 19800, 22410]] }] }; W.txoI = 0; renderList(); }, TXO); await p.waitForSelector("#lx .txo .txo-r.mp");
  const hit = await p.$$eval("#lx .txo-r:not(.txo-h)", rows => rows.flatMap(r => [[".txo-p", "p"], [".txo-c", "c"]].map(([sel, side]) => {
    const i = r.querySelector(sel + " i").getBoundingClientRect(), e = r.querySelector(sel + " em").getBoundingClientRect();
    return side === "p" ? i.left < e.right - 0.5 : i.right > e.left + 0.5; })).filter(Boolean).length);
  assert.equal(hit, 0, "長條不可蓋到口數");
  assert.ok(await noHOverflow(p)); await ctx.close(); assert.deepEqual(errs, []);
});

// chipx.json 還沒回來時，選擇權區塊先顯示載入骨架，不先說「還沒有資料」再跳成圖表（Antigravity 驗證 #372 P2）
test("臺指選擇權未平倉：載入中顯示骨架", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 390, touch: true });
  let release; const gate = new Promise(r => { release = r; });
  await ctx.route("**/data/chipx.json", async r => { await gate; r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ date: "2026-11-24", lend: {}, dt: {}, pcr: [], notes: [], txo: TXO }) }); });
  await p.evaluate(() => { W.chipx = null; W.tdccR = { err: "x" }; W.txoI = 0; W.afView = "chipx"; setLt("after"); renderList(); });
  await p.waitForSelector("#lx .skel");
  assert.match(await p.textContent("#lx .csec"), /載入臺指選擇權未平倉/);
  assert.doesNotMatch(await p.textContent("#lx .csec"), /還沒有臺指選擇權未平倉資料/);
  release(); await p.waitForSelector("#lx .txo .txo-r.mp");
  await ctx.close(); assert.deepEqual(errs, []);
});
