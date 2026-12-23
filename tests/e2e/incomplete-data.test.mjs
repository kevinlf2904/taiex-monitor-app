// 資料不完整時不能裝成完整：全市場日 K 缺片、集保分片失敗、本益比來源失敗（策略雷達、多因子、估值地圖、自選估值共用 mfValLoad）、
// 今日市場的市場廣度抓不到。全部用假資料，不連外部服務。
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });
const J = (r, o) => r.fulfill({ contentType: "application/json", body: JSON.stringify(o) });
const BAD = { ok: false, error: "暫時拿不到" };
const txt = (p, s = "#lx") => p.evaluate(s => document.querySelector(s).innerText, s);

/* ---------- a. 全市場日 K 分 10 片 ---------- */
const AX = Array.from({ length: 130 }, (_, i) => new Date(Date.UTC(2026, 5, 1) + i * 864e5).toISOString().slice(0, 10));
const part = (s, d = AX) => { const c = s + "101", up = d.map((_, i) => 100 + i); return { d, date: d.at(-1), n: { [c]: "測" + c }, m: { [c]: 0 }, k: { [c]: [up, up.map(x => x + 1), up.map(x => x - 1), up, up.map(() => 900)] } }; };
async function allk(ctx, st) {
  await ctx.route("**/api/allk**", r => { const s = new URL(r.request().url()).searchParams.get("s"); st.hits.push(s); return st.bad.has(s) ? J(r, BAD) : J(r, part(s, st.ax?.[s])); });
}
const VIEWS = { "條件選股": ["custom", "[data-scrun]", () => W.scanRes && !W.scanRes.busy], "相對強弱": ["rs", "[data-rsrun]", () => W.rsRes && !W.rsRes.busy], "多因子": ["mf", "[data-mfrun]", () => W.mfRes && !W.mfRes.busy] };
for (const [name, [g, btn, ready]] of Object.entries(VIEWS)) for (const width of name === "條件選股" ? [390, 1280] : [390]) test(`全市場缺片：${name}標示結果不完整，之後只重抓缺的那幾片 ${width}`, async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width, touch: width < 500 });
  const st = { hits: [], bad: new Set(["3", "7"]) }; await allk(ctx, st);
  await p.evaluate(g => { W.scan = { uni: "market", codes: "", rules: [{ k: "bull" }] }; W.rsU = "market"; W.mfx = null; MF().uni = "market"; setLt("screen"); W.scrG = g; renderList(); }, g);
  await p.click(btn); await p.waitForFunction(ready, null, { timeout: 30000 });
  assert.equal(st.hits.length, 10);
  let t = await txt(p); assert.match(t, /結果不完整/); assert.match(t, /3、7 開頭/); assert.match(t, /8101/, "拿到的部分照樣列出"); assert.doesNotMatch(t, /3101/);
  assert.ok(await noHOverflow(p), "沒有橫向溢出");
  st.hits.length = 0; st.bad = new Set(["7"]); // 這次只有 7 還是失敗：只問 3、7，已有的片不重抓、不丟掉
  await p.click("[data-missretry]"); await p.waitForFunction(() => /3101/.test(document.querySelector("#lx").innerText) && /7 開頭/.test(document.querySelector("#lx").innerText), null, { timeout: 30000 });
  assert.deepEqual([...st.hits].sort(), ["3", "7"]); assert.match(await txt(p), /8101/);
  st.hits.length = 0; st.bad = new Set();
  await p.click("[data-missretry]"); await p.waitForFunction(() => /7101/.test(document.querySelector("#lx").innerText), null, { timeout: 30000 });
  assert.deepEqual(st.hits, ["7"]); assert.doesNotMatch(await txt(p), /結果不完整/);
  st.hits.length = 0; await p.evaluate(() => allkLoad()); assert.deepEqual(st.hits, [], "齊了就不再抓");
  await ctx.close(); assert.deepEqual(errs, []);
});
test("全市場缺片：晚補到的那一片日期軸不同，日 K 日期仍對得上；十片全失敗照舊報錯、之後可再抓", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 1280 });
  const st = { hits: [], bad: new Set("0123456789"), ax: { 5: [...AX.slice(1), "2026-10-09"] } }; await allk(ctx, st);
  assert.match(await p.evaluate(() => allkLoad().then(() => "ok", e => e.message)), /暫時拿不到/);
  st.bad = new Set(["5"]); await p.evaluate(() => allkLoad()); st.bad = new Set(); await p.evaluate(() => allkLoad());
  assert.deepEqual(await p.evaluate(() => ["5101", "1101"].map(c => { const D = allkD(c); return [D[0].d, D.at(-1).d]; })), [["2026-06-02", "2026-10-09"], [AX[0], AX.at(-1)]]);
  await ctx.close(); assert.deepEqual(errs, []);
});

test("集保分片失敗：不永久當成空資料；條件選股標示不完整，重試就補上；404（這個前兩碼沒有資料）不算失敗", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 390, touch: true });
  await allk(ctx, { hits: [], bad: new Set() });
  let bad = true; const hits = [];
  await ctx.route("**/data/tdcc/*.json", r => { const k = r.request().url().match(/(\w+)\.json/)[1]; hits.push(k); if (k === "81") return r.fulfill({ status: 404, body: "nf" }); if (k === "21" && bad) return r.fulfill({ status: 503, body: "x" });
    J(r, { [k + "01"]: [["2026-10-02", 50, 0, 0, 100], ["2026-10-09", 52, 0, 0, 100]] }); });
  await p.evaluate(() => { W.tdcc = {}; W.scan = { uni: "market", codes: "", rules: [{ k: "big1k", p: 1 }] }; setLt("screen"); W.scrG = "custom"; renderList(); });
  await p.click("[data-scrun]"); await p.waitForFunction(() => W.scanRes && !W.scanRes.busy, null, { timeout: 30000 });
  let t = await txt(p); assert.match(t, /結果不完整/); assert.match(t, /大戶/); assert.match(t, /21 開頭/); assert.doesNotMatch(t, /81 開頭|81、|、81/); assert.match(t, /9101/);
  bad = false; hits.length = 0; await p.click("[data-missretry]"); await p.waitForFunction(() => /2101/.test(document.querySelector("#lx").innerText), null, { timeout: 30000 });
  assert.deepEqual(hits, ["21"], "只重抓失敗的那一片"); assert.doesNotMatch(await txt(p), /結果不完整/);
  // 別的分頁（國會、產業）只看 W.tdcc[k] 有沒有值：失敗後一分鐘放掉佔位，下次畫面更新會再抓，中間不會每次重畫都抓
  bad = true; await p.clock.install(); await p.evaluate(async () => { delete W.tdcc["21"]; await tdccShard("21"); });
  assert.deepEqual(await p.evaluate(() => W.tdcc["21"]), {}); await p.clock.runFor(61000); assert.equal(await p.evaluate(() => W.tdcc["21"]), undefined);
  await ctx.close(); assert.deepEqual(errs, []);
});

/* ---------- b. 本益比來源（mfValLoad） ---------- */
const ROWS = [["2330", "台積電", "半導體業", "上市", 3300, 5.1, 36.2, 38.4, 15.2, 9300, 3980, 59.1, 49.5, 42.7], ["2454", "聯發科", "半導體業", "上市", 500, 5, 30, 18, 3.1, 1800, 430, 46, 20, 19], ["2303", "聯電", "半導體業", "上市", 200, 5, 25, 18, 1, 600, 100, 30, 20, 19], ["3105", "穩懋", "半導體業", "上櫃", 15, 8, 45, 22, 1.2, 45, 5, 25, 12, 11]];
const BW = { 2330: [25, 6, 1.5], 2454: [14, 4, 3], 2303: [30, 2, 5], 3105: [12, 2, 4.5] };
const SAVED = [{ name: "價值", c: { yoy: 20, pe: 15 } }];
async function earn(ctx, st) {
  await ctx.route("**/api/oapi?earn=1", r => J(r, { ok: true, ym: "11509", yq: "115Q2", source: "測試", rows: ROWS }));
  await ctx.route("**/api/screen?bw=1", r => { st.n = (st.n || 0) + 1; return st.bw ? J(r, { ok: true, rows: st.bw }) : J(r, BAD); });
  await ctx.route("**/data/earn-hist.json", r => J(r, { updated: st.eh || "2026-10-16T10:00:00Z", streak: { ym: "2026-09", rows: [["2330", "台積電", "半導體業", "上市", 12, 36.2, 3300, 24]] }, pm: { q: "2026Q2", rows: [] } }));
}
const combo = async (p, wait) => { await p.evaluate(() => { showList?.(); setLt("screen"); W.scrG = "combo"; renderList(); }); await p.waitForFunction(re => new RegExp(re).test(document.querySelector(".rdlist")?.innerText || ""), wait, { timeout: 20000 }); };
const radar = p => p.evaluate(() => store.get("radar:v1", null));
const reload = async p => { await p.reload(); await p.waitForFunction(() => typeof setLt === "function" && typeof mfValLoad === "function"); };
const seed = (p, saved = SAVED) => p.evaluate(S => { store.set("watch:cbs", S); store.set("watch:cb", { yoy: 20 }); W.cb = null; }, saved);

for (const width of [390, 1280]) test(`策略雷達：本益比失敗時不寫基準、說明原因，按重試恢復 ${width}`, async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width, touch: width < 500 }), st = { bw: BW }; await earn(ctx, st); await seed(p);
  await combo(p, "建立基準"); const A = await radar(p); assert.deepEqual(A["價值"].cur.codes, ["3105", "2454"]);
  st.bw = null; await reload(p); await combo(p, "本益比暫時拿不到");
  assert.deepEqual(await radar(p), A, "失敗時基準原封不動"); assert.doesNotMatch(await txt(p, ".rdx"), /移出|符合 0 檔/);
  assert.ok(await noHOverflow(p), "沒有橫向溢出");
  const n = st.n; await p.evaluate(() => { renderList(); renderList(); }); await p.waitForTimeout(300); assert.equal(st.n, n, "重畫不會一直重抓");
  st.bw = { ...BW, 2454: [20, 4, 3] }; await p.click("[data-rdretry]"); await p.waitForFunction(() => /移出 1/.test(document.querySelector(".rdlist").innerText), null, { timeout: 20000 });
  assert.deepEqual((await radar(p))["價值"].prev.codes, ["3105", "2454"]);
  await ctx.close(); assert.deepEqual(errs, []);
});
test("策略雷達：載入開始前、載入中重畫都不誤報「暫時拿不到」", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 390, touch: true }), st = { bw: BW }; await earn(ctx, st); await seed(p);
  const t = await p.evaluate(async () => { const f = () => document.querySelector(".rdlist").innerText, out = []; setLt("screen"); W.scrG = "combo"; W.mfVal = W.ehist = null; ER().data = null; renderList(); out.push(f()); renderList(); out.push(f()); await new Promise(r => setTimeout(r, 0)); renderList(); out.push(f()); return out; });
  for (const x of t) assert.doesNotMatch(x, /暫時拿不到/);
  await combo(p, "建立基準"); await ctx.close(); assert.deepEqual(errs, []);
});
test("策略雷達：只缺上櫃的本益比也不寫基準；條件組合說明不含上櫃", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 390, touch: true }), st = { bw: BW }; await earn(ctx, st); await seed(p);
  await combo(p, "建立基準"); const A = await radar(p), { 3105: _, ...half } = BW;
  st.bw = half; await reload(p); await p.evaluate(() => { store.set("watch:cb", { yoy: 20, pe: 15 }); W.cb = null; }); await combo(p, "本益比暫時拿不到");
  assert.deepEqual(await radar(p), A); assert.match(await txt(p, ".cbx"), /上櫃.*沒拿到/);
  st.bw = BW; await p.click("[data-rdretry]"); await p.waitForFunction(() => /符合 2 檔/.test(document.querySelector(".rdlist").innerText), null, { timeout: 20000 });
  await ctx.close(); assert.deepEqual(errs, []);
});
test("策略雷達：基準看資料版本，不看今天日期：隔天、週末同一份資料不洗掉變化；拿到較舊的快取也不動；舊版基準平順接上", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 1280 }), st = { bw: BW }; await earn(ctx, st);
  const day = d => p.clock.setFixedTime(new Date(`${d}T10:00:00+08:00`));
  const saved = [...SAVED, { name: "成長", c: { streak: 6 } }]; await day("2026-10-15"); await seed(p, saved); await combo(p, "建立基準");
  const B2 = { ...BW, 2454: [20, 4, 3] }; st.bw = B2; await day("2026-10-16"); await reload(p); await combo(p, "移出 1"); const A = await radar(p);
  st.eh = "2026-10-17T10:00:00Z"; await day("2026-10-17"); await reload(p); await combo(p, "移出 1"); assert.deepEqual(await radar(p), A, "星期六：資料沒變（只有排程的產生時間變了），基準不動");
  st.bw = BW; await day("2026-10-18"); await reload(p); await combo(p, "價值"); assert.deepEqual(await radar(p), A, "拿到上一版的快取：不當成新資料");
  st.bw = B2; await p.evaluate(() => { const A = store.get("radar:v1"); A["價值"].cur.sig = "er11509|bw2026-10-16"; A["成長"].cur.sig = "er11509|eh2026-10-16"; store.set("radar:v1", A); });
  await reload(p); await combo(p, "移出 1"); assert.deepEqual(await radar(p), A, "舊版用日期的基準：結果相同就只換版本字串，不洗掉變化");
  await ctx.close(); assert.deepEqual(errs, []);
});
test("本益比失敗：估值地圖、自選估值、多因子都說明暫時拿不到，恢復後同一頁就能用；同時要只抓一次", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 390, touch: true }), st = { bw: null }; await earn(ctx, st);
  // 估值地圖
  await p.evaluate(() => { store.set("watch:erv", "map"); ER().view = "map"; ER().m = "tw"; setLt("earn"); }); await p.evaluate(() => erLoad(true));
  const map = () => p.evaluate(() => { const D = ER().data; const h = document.createElement("div"); h.innerHTML = fxMap(ER(), D, () => true); return { t: h.textContent, retry: !!h.querySelector("[data-fxretry]") }; });
  await p.evaluate(() => mfValLoad()); let m = await map(); assert.match(m.t, /本益比暫時拿不到/); assert.equal(m.retry, true); assert.doesNotMatch(m.t, /太少/);
  // 自選估值（watch.html 沒改）：說拿不到、重畫不會一直抓；一分鐘後放掉，下次畫面更新自己恢復
  await p.clock.install(); await p.evaluate(() => { W.mfVal = null; W.wcol = "val"; setLt("watch"); renderList(); }); await p.waitForFunction(() => W.mfVal && !W.wcolLd?.has("val"));
  assert.match(await p.evaluate(() => wcolNote()), /暫時拿不到/); const n = st.n; await p.evaluate(() => { renderList(); renderList(); }); assert.equal(st.n, n);
  // 多因子：價值因子給 50 分並說明；重新計算就再抓
  await p.evaluate(() => { W.wcol = "quote"; W.mfRes = { rows: [], val: false, done: 0, total: 0 }; }); assert.match(await p.evaluate(() => mfHtml()), /本益比暫時拿不到/);
  st.bw = BW; await p.clock.runFor(61000); await p.evaluate(() => { W.wcol = "val"; setLt("watch"); renderList(); }); await p.waitForFunction(() => W.mfVal?.[2330]);
  assert.match(await p.evaluate(() => wcolNote()), /證交所、櫃買中心/); assert.match((await map()).t, /家有本益比/);
  st.n = 0; await p.evaluate(() => { W.mfVal = null; return Promise.all([mfValLoad(), mfValLoad(), mfValLoad()]); }); assert.equal(st.n, 1);
  await ctx.close(); assert.deepEqual(errs, []);
});

/* ---------- d. 今日市場的市場廣度 ---------- */
for (const width of [390, 1280]) test(`市場廣度：抓不到時說明暫時無法取得並自動重試，不一直顯示載入中 ${width}`, async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width, touch: width < 500 });
  await p.clock.install({ time: new Date("2026-10-05T10:30:00+08:00") });
  let ok = false, hits = 0;
  await ctx.route("**/api/market", r => { hits++; J(r, ok ? { ok: true, date: "2026-10-05", time: "10:31:50", live: true, source: "證交所 MIS", breadth: { up: 500, down: 300, flat: 200 } } : BAD); });
  await p.evaluate(() => { W.quotes.set("T00", { code: "T00", name: "加權指數", price: 100, prev: 99, open: 99, high: 101, low: 98, chg: 1, chgPct: 1.01, vol: 1000, date: "2026-10-05", time: "10:30:05", source: "證交所 MIS" });
    W.mf.model = { T: 1, dates: ["2026-10-02"], secs: [], stocks: new Map() }; W.mkt = null; W.marketCenter = { workspace: "overview" }; W.tdPh = null; setLt("today"); renderList(); });
  await p.waitForFunction(() => /暫時無法取得/.test(document.querySelector("#lx .mc-breadth-mount")?.textContent || ""), null, { timeout: 15000 });
  assert.equal(await p.evaluate(() => W.mkt), null, "不寫進大盤頁共用的 W.mkt（否則大盤頁 5 分鐘內不會自己重抓）");
  const n = hits; await p.evaluate(() => { renderList(); renderList(); }); assert.equal(hits, n, "重畫不會一直重抓"); assert.match(await txt(p, "#lx .mc-breadth-mount"), /暫時無法取得/);
  ok = true; await p.clock.runFor(61000); await p.waitForSelector("#lx .mc-breadth-mount .mc-live-breadth", { timeout: 15000 });
  assert.ok(await noHOverflow(p), "沒有橫向溢出");
  await ctx.close(); assert.deepEqual(errs, []);
});
