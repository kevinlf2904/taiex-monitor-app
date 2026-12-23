// 雲端同步開網頁檢查（syncBoot）：逾時一次後自己恢復、不重複建立計時器、多裝置衝突保護不變。全部用假的 /api/sync，不連雲端。
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });
const ID = "TEST-ONLY-NOT-A-REAL-CODE-0123456789", J = (r, o) => r.fulfill({ contentType: "application/json", body: JSON.stringify(o) });
// st：cfg／pull／push 的回應（"abort"＝連不上）；ops 記下每次呼叫
async function page(st) {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 390, touch: true }); await p.waitForTimeout(1200); // 等開網頁那次 syncBoot（沒有同步碼，什麼都不做）過去
  st.ops = []; const go = (r, v) => (v === "abort" ? r.abort() : J(r, v));
  await ctx.route("**/api/sync**", r => { const q = r.request(), op = q.method() === "GET" ? "cfg" : JSON.parse(q.postData()).op; st.ops.push(op); return go(r, st[op] ?? { ok: true }); });
  await p.clock.install();
  await p.evaluate(id => { W.syncCfg = null; W.iv = 0; const f = window.setInterval; window.setInterval = (fn, ms, ...a) => { if (ms === 60000) W.iv++; return f(fn, ms, ...a); };
    syncSet({ id, auto: true, at: 1000, hash: 0 }); syncSet({ hash: syncHash(syncSnap()) }); }, ID);
  return { ctx, p, errs };
}
const n = (st, op) => st.ops.filter(x => x === op).length;
const CFG = { ok: true, kv: true, tg: false }, PULL = { ok: true, at: 1000, data: {} };

test("雲端設定檢查逾時一次：不當成「服務不能用」，稍後自動再檢查並恢復，計時器只有一個", async () => {
  const st = { cfg: "abort", pull: PULL }, { ctx, p, errs } = await page(st);
  await p.evaluate(() => syncBoot()); assert.equal(n(st, "pull"), 0); assert.ok(await p.evaluate(() => W.syncErr), "記下這次失敗");
  assert.match(await p.evaluate(() => syncHtml()), /稍後自動重試/); assert.doesNotMatch(await p.evaluate(() => syncHtml()), /需要先設定雲端儲存/);
  await p.evaluate(() => Promise.all([syncBoot(), syncBoot()]));
  st.cfg = CFG; st.ops.length = 0; await p.clock.runFor(61000); await p.waitForFunction(() => W.syncCfg?.kv === true && !W.syncErr && W.iv === 1);
  assert.equal(n(st, "pull"), 1, "失敗三次也只排一個重試");
  await p.evaluate(() => syncBoot()); await p.evaluate(() => syncBoot()); assert.equal(await p.evaluate(() => W.iv), 1, "重複呼叫不會多出自動上傳計時器");
  st.ops.length = 0; await p.clock.runFor(200000); assert.deepEqual(st.ops, [], "恢復後不再重試");
  await ctx.close(); assert.deepEqual(errs, []);
});

test("下載檢查逾時：自動重試並套用較新的雲端資料；同步碼不存在這類明確回覆不重試", async () => {
  const st = { cfg: CFG, pull: "abort" }, { ctx, p, errs } = await page(st);
  await p.evaluate(() => syncBoot()); assert.match(await p.evaluate(() => W.syncErr), /連不上雲端/);
  st.pull = { ok: true, at: 5000, data: { "kline:watch:zz-recover": "1" } }; await p.clock.runFor(60500);
  await p.waitForFunction(() => localStorage.getItem("kline:watch:zz-recover") === "1"); assert.equal(await p.evaluate(() => syncGet().at), 5000);
  await ctx.close(); assert.deepEqual(errs, []);
  const s2 = { cfg: CFG, pull: { ok: false, error: "雲端沒有這個同步碼的資料" } }, b = await page(s2);
  await b.p.evaluate(() => syncBoot()); await b.p.clock.runFor(600000); assert.equal(n(s2, "pull"), 1, "重試會被伺服器算成錯誤嘗試，不重試");
  await b.ctx.close(); assert.deepEqual(b.errs, []);
});

test("多裝置衝突保護：恢復後這台已有改動就不套用雲端；上傳帶原本的 base，衝突時停下來等使用者選，不再自動檢查", async () => {
  const st = { cfg: CFG, pull: "abort", push: { ok: false, conflict: true, at: 5000, dev: "iPad" } }, { ctx, p, errs } = await page(st);
  let body = null; await ctx.route("**/api/sync", r => { const b = JSON.parse(r.request().postData() || "{}"); if (b.op === "push") body = b; return r.fallback(); });
  await p.evaluate(() => syncBoot()); await p.evaluate(() => localStorage.setItem("kline:watch:zz-mine", "mine"));
  st.pull = { ok: true, at: 5000, data: { "kline:watch:zz-mine": "cloud" } }; await p.clock.runFor(61000);
  await p.waitForFunction(() => W.syncConflict); assert.equal(await p.evaluate(() => localStorage.getItem("kline:watch:zz-mine")), "mine", "這台的改動沒有被蓋掉");
  assert.equal(body.base, 1000); assert.ok(!body.force);
  st.ops.length = 0; await p.clock.runFor(1200000); assert.deepEqual(st.ops, [], "衝突未處理前不自動下載也不上傳"); assert.match(await p.evaluate(() => W.syncErr), /另一台裝置/);
  await ctx.close(); assert.deepEqual(errs, []);
});

test("檢查途中這台換了同步碼或已上傳過：舊的回應不套用", async () => {
  const st = { cfg: CFG }, { ctx, p, errs } = await page(st); let go; const wait = new Promise(r => { go = r; });
  await ctx.route("**/api/sync", async r => { if (JSON.parse(r.request().postData() || "{}").op !== "pull") return r.fallback(); await wait; return J(r, { ok: true, at: 5000, data: { "kline:watch:zz-old": "1" } }); });
  const done = p.evaluate(() => syncBoot()); await p.waitForTimeout(200); await p.evaluate(() => syncSet({ at: 6000 })); go(); await done;
  assert.equal(await p.evaluate(() => localStorage.getItem("kline:watch:zz-old")), null); assert.equal(await p.evaluate(() => syncGet().at), 6000);
  await ctx.close(); assert.deepEqual(errs, []);
});
