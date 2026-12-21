// P0-D-1：今日市場「國際盤勢」60 秒輪詢的閘門（market-center.js 的 globalPollAllowed）。
// 全部用固定假資料攔截 /api/global（假時鐘＋計數），不連外網；不改 _harness.mjs。
// 情境：①嵌入首頁的看盤 iframe 被隱藏 → 不抓、切回後補抓；②獨立看盤頁前景活躍 → 60 秒節奏照常；
//       ③pollGuard（#552）判定 idle／policy／slow → 不抓、恢復 live 後補抓。
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, mock, watchFrame } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

const START = new Date("2026-10-26T10:30:00+08:00");
const GLOBAL = { ok: true, source: "Yahoo Finance", at: "2026-10-26T02:30:00.000Z", failed: [],
  groups: [{ id: "energy", name: "能源", rows: [{ code: "CL=F", name: "原油", price: 65, chgPct: 0.2, dataStatus: "confirmed" }] }] };
const real = ms => new Promise(r => setTimeout(r, ms)); // 假時鐘安裝後 waitForFunction 的 rAF 不會跑，改用 Node 端輪詢

// 開頁（先裝假時鐘再載入，setInterval 才能被 runFor 推進）；state.hits 為 /api/global 命中次數
async function boot(file, width = 1280) {
  const ctx = await B.newContext({ viewport: { width, height: 1000 }, serviceWorkers: "block" }), errs = [];
  await ctx.addInitScript(() => { try { localStorage.setItem("kline:watch:onbOff", "true"); localStorage.setItem("kline:watch:lt:intel", '"money"'); } catch {} });
  await mock(ctx);
  const state = { hits: 0 };
  await ctx.route("**/api/global", r => { state.hits++; return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(GLOBAL) }); });
  const p = await ctx.newPage();
  p.on("pageerror", e => errs.push(e.message));
  await p.clock.install({ time: START });
  await p.goto(`${S.url}/learner/${file}`);
  return { ctx, p, errs, state };
}
// 目標 frame（獨立頁就是 page 自己）停在今日市場「國際盤勢」，等初次載入完成
async function toGlobal(t, state) {
  await t.evaluate(() => { W.gl = null; W.tdPh = null; W.marketCenter = { workspace: "global", auto: false }; setLt("today"); renderList(); });
  for (let i = 0; i < 100 && !(state.hits >= 1 && await t.evaluate(() => W.gl?.ok === true && !W.glLoading)); i++) await real(100);
  assert.ok(state.hits >= 1, "進入國際盤勢先抓一次");
}
// 往前推進假時鐘 ms，並讓 route／promise 有時間落地
async function advance(p, ms) { await p.clock.runFor(ms); await real(400); }
// 注入 pollGuard.state().mode：#552 未合併時掛 window；已合併時改寫既有物件的 state()
const setGuard = (t, mode) => t.evaluate(m => {
  const g = { state: () => ({ mode: m }) };
  if (typeof pollGuard !== "undefined" && pollGuard) pollGuard.state = g.state; else window.pollGuard = g;
}, mode);

test("情境 1：首頁內嵌看盤 iframe 被隱藏時 3 分鐘內不打 /api/global，切回後補抓", async () => {
  const { ctx, p, errs, state } = await boot("index.html#market");
  const f = await watchFrame(p);
  await toGlobal(f, state);
  assert.equal(await f.evaluate(() => frameOff()), false, "起始：iframe 可見");
  const base = state.hits;
  // 切到非看盤分頁（學堂）→ #view-watch 被 hidden，iframe 內 document 仍是 visible，只有 frameOff() 擋得住
  await p.click("#tab-btn-school");
  for (let i = 0; i < 50 && !(await f.evaluate(() => frameOff())); i++) await real(100);
  assert.equal(await f.evaluate(() => frameOff()), true, "切走後 frameOff() 為 true");
  assert.equal(await f.evaluate(() => document.visibilityState), "visible", "iframe 內仍是 visible（這正是只靠 visibilityState 擋不住的原因）");
  await advance(p, 180_000);
  assert.equal(state.hits, base, "隱藏的 iframe 推進 3 分鐘不應再打 /api/global");
  // 切回看盤：15 秒檢查節拍自動補抓
  await p.click("#tab-btn-market");
  for (let i = 0; i < 50 && await f.evaluate(() => frameOff()); i++) await real(100);
  assert.equal(await f.evaluate(() => frameOff()), false, "切回後 iframe 可見");
  await advance(p, 20_000);
  assert.ok(state.hits > base, "切回後 15 秒節拍內自動補抓");
  await ctx.close(); assert.deepEqual(errs, []);
});

test("情境 2：獨立看盤頁停在國際盤勢且前景活躍時，60 秒節奏照常抓取", async () => {
  const { ctx, p, errs, state } = await boot("watch.html");
  await toGlobal(p, state);
  const base = state.hits;
  await advance(p, 180_000);
  const got = state.hits - base;
  assert.ok(got >= 2 && got <= 4, `3 分鐘約抓 3 次（60 秒節奏），實際 ${got}`);
  await ctx.close(); assert.deepEqual(errs, []);
});

for (const mode of ["idle", "policy", "preview", "slow"]) test(`情境 3：pollGuard=${mode} 時不打 /api/global，恢復 live 後補抓`, async () => {
  const { ctx, p, errs, state } = await boot("watch.html");
  await toGlobal(p, state);
  await setGuard(p, mode);
  const base = state.hits;
  await advance(p, 180_000);
  assert.equal(state.hits, base, `pollGuard.mode=${mode} 推進 3 分鐘不應再打 /api/global`);
  await setGuard(p, "live");
  await advance(p, 20_000);
  assert.ok(state.hits > base, "恢復 live 後 15 秒節拍內自動補抓");
  await ctx.close(); assert.deepEqual(errs, []);
});

// 總覽（預設工作區）的 refreshOverviewGlobal 也要過閘門：沒有 W.gl 時每次渲染都會想抓
for (const mode of ["idle", "policy", "preview", "slow"]) test(`情境 4：總覽工作區 pollGuard=${mode} 時 refreshOverviewGlobal 不打 /api/global，恢復 live 後補抓`, async () => {
  const { ctx, p, errs, state } = await boot("watch.html");
  await real(1500); // 讓開頁時的初次載入先落地，再設閘門與清空資料
  await setGuard(p, mode);
  await p.evaluate(() => { W.gl = null; W.tdPh = null; W.marketCenter = { workspace: "overview", auto: false }; setLt("today"); });
  const base = state.hits;
  await p.evaluate(() => renderList());
  await real(500);
  await advance(p, 120_000);
  await p.evaluate(() => renderList());
  await real(500);
  assert.equal(state.hits, base, `pollGuard.mode=${mode} 時總覽不應打 /api/global`);
  await setGuard(p, "live");
  await p.evaluate(() => renderList());
  for (let i = 0; i < 50 && state.hits <= base; i++) await real(100);
  assert.ok(state.hits > base, "恢復 live 後總覽補抓");
  await ctx.close(); assert.deepEqual(errs, []);
});
