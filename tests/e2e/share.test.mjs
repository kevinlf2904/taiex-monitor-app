// 分享情報圖卡：每個有按鈕的區塊都要能畫出 PNG（品牌標頭、網址、底部「僅供研究參考，非投資建議」）
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });
// 按下按鈕 → 預覽視窗出現、圖片載入、尺寸合理 → 關閉
async function shot(p, key) {
  await p.click(`[data-sharecard="${key}"]`);
  await p.waitForFunction(() => { const i = document.querySelector(".sc-modal img"); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 15000 });
  const [w, h] = await p.evaluate(() => { const i = document.querySelector(".sc-modal img"); return [i.naturalWidth, i.naturalHeight]; });
  assert.doesNotMatch(await p.textContent(".sc-modal"), /\$\{/, `${key} 按鈕文字不能露出程式碼`);
  assert.equal(w, 1080, key); assert.ok(h > 500 && h < 6000, `${key} 高度 ${h}`);
  await p.click('.sc-modal [data-sca="x"]'); assert.equal(await p.evaluate(() => document.querySelectorAll(".sc-modal").length), 0);
}

test("圖卡畫布：品牌標頭、網址、免責小字都有畫上去", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 390, touch: true });
  const txt = await p.evaluate(async () => { const out = []; const P = CanvasRenderingContext2D.prototype, f = P.fillText; P.fillText = function (t, ...a) { out.push(String(t)); return f.call(this, t, ...a); };
    await shareCardCanvas({ title: "測試", stats: [["a", "1", "up"]], sections: [{ h: "表", rows: [["x", "+1%", "up", "小字"]] }] }); P.fillText = f; return out.join("|"); });
  assert.match(txt, /KLineLab K線情報局/); assert.match(txt, /kline-school\.vercel\.app/); assert.match(txt, /僅供研究參考，非投資建議/);
  await ctx.close(); assert.deepEqual(errs, []);
});

test("情報局：動能矩陣、國會、13F、台灣政治人物、供應鏈題材都能匯出圖卡", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 390, touch: true });
  await p.evaluate(() => { W.mf.days = [{ date: "2026-10-16", rows: [] }]; W.mf.model = null; }); // 沒有真實資料時用假的資金模型
  await p.evaluate(() => { const A = Object.keys(FLOW_Q).flatMap((q, i) => [0, 1].map(j => ({ id: q + j, name: "板塊" + i + j, kind: "產業", n: 5, q, net1: 1e8, net5: (i + 1) * 1e9 * (j ? -1 : 1), pct5: 0.02, acc: 0.1 })));
    W.mf.model = { T: 1, dates: ["2026-10-16"] }; window.flowAt = () => A; window.flowStocks = () => []; window.flowMood = () => null; setLt("money"); W.mf.view = "bubble"; renderList(); });
  await shot(p, "matrix");
  for (const v of ["home", "f13", "tw"]) { await p.evaluate(v => { setLt("cong"); W.cv = v; renderList(); }, v); await p.waitForFunction(() => document.querySelector("#lx ol.tw-rank li"), null, { timeout: 15000 }); await shot(p, "cong"); }
  await p.evaluate(() => { setLt("ind"); W.indS.open = IND.themes[0].id; renderList(); }); await shot(p, "supply");
  await ctx.close(); assert.deepEqual(errs, []);
});

test("個股指標與狀態、回測報告", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 1280 });
  await p.evaluate(() => { select("2330"); setDtab("ovw"); setDsub("state"); });
  await p.waitForFunction(() => document.querySelector('#sxBox [data-sharecard="state"]'), null, { timeout: 20000 }); await shot(p, "state");
  await p.evaluate(() => { setDtab("tech"); $("#klStrat").open = true; const s = $("#stratSel"); s.value = "ma"; s.dispatchEvent(new Event("change")); });
  await p.waitForFunction(() => !$("#btRep").hidden); await p.evaluate(() => { $("#btRep").open = true; }); await p.waitForSelector('#btRepBox [data-sharecard="bt"]'); await shot(p, "bt");
  await ctx.close(); assert.deepEqual(errs, []);
});

test("K線學堂測驗結算、存股模擬", async () => {
  const { ctx, p, errs } = await open(B, S.url, "index.html#quiz", { width: 390, touch: true });
  await p.evaluate(() => { quiz.k = quiz.order.length; quiz.score = 7; quizRender(); }); await shot(p, "quiz");
  await ctx.close(); assert.deepEqual(errs, []);
  const o = await open(B, S.url, "savings.html", { width: 390, touch: true });
  await o.p.waitForFunction(() => typeof SAV_LAST !== "undefined" && SAV_LAST); await shot(o.p, "savings");
  await o.ctx.close(); assert.deepEqual(o.errs, []);
});

// 分享按鈕：沒載 core.css 的頁面（savings）沒有 --surface-2，底色要跟著頁面主題，亮色不能變成深底深字（#333 C1a：原本 1.07:1）
test("分享按鈕亮暗色對比", async () => {
  const { ctx, p, errs } = await open(B, S.url, "savings.html", { width: 390 });
  for (const th of ["light", "dark"]) {
    const r = await p.evaluate(th => { document.documentElement.dataset.theme = th;
      const rgb = c => { const m = c.match(/[\d.]+/g).map(Number); return c.startsWith("color(") ? [m[0] * 255, m[1] * 255, m[2] * 255, m[3] ?? 1] : [m[0], m[1], m[2], m[3] ?? 1]; };
      const b = document.querySelector('.sharebtn[data-sharecard="savings"]'); let e = b.parentElement, base; while (e) { const c = rgb(getComputedStyle(e).backgroundColor); if (c[3] === 1) { base = c; break; } e = e.parentElement; } base ||= [255, 255, 255, 1];
      const bg = rgb(getComputedStyle(b).backgroundColor), mix = bg.slice(0, 3).map((v, i) => v * bg[3] + base[i] * (1 - bg[3])), fg = rgb(getComputedStyle(b).color);
      const L = a => { const [r, g, bl] = a.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; };
      const [x, y] = [L(fg.slice(0, 3)), L(mix)].sort((a, b) => b - a); return (x + 0.05) / (y + 0.05); }, th);
    assert.ok(r >= 4.5, `${th} 分享按鈕對比 ${r.toFixed(2)}:1`);
  }
  await ctx.close(); assert.deepEqual(errs, []);
});

// 備援站（?backup=1）：正式站暫停時網址打不開，圖卡與分享文字只留品牌名稱，也不放備援站網址；正式站的圖卡與分享文字一字不差
const shareOut = async (p, spec) => p.evaluate(async spec => {
  const H = window.top, N = H.navigator, out = [], P = CanvasRenderingContext2D.prototype, f = P.fillText; let shared = null;
  Object.defineProperty(N, "canShare", { configurable: true, value: () => true }); Object.defineProperty(N, "share", { configurable: true, value: async d => { shared = { text: d.text, files: d.files.map(x => x.name), keys: Object.keys(d) }; } });
  P.fillText = function (t, x, y) { out.push([String(t), x, y]); return f.apply(this, arguments); };
  SHARE.probe = () => spec; await shareCardOpen("probe"); P.fillText = f;
  H.document.querySelector('.sc-modal [data-sca="share"]').click(); await new Promise(r => setTimeout(r, 50));
  H.document.querySelector('.sc-modal [data-sca="x"]').click(); return { out, shared };
}, spec);
const SPEC = { title: "測試標題", name: "probe", date: "2026-11-24", stats: [["a", "1", "up"]] };
for (const file of ["index.html", "watch.html", "savings.html"]) test(`分享內容 ${file}：備援站不放任何網址，正式站維持原樣`, async () => {
  const prod = await open(B, S.url, file, { width: 390, touch: true }), a = await shareOut(prod.p, SPEC); await prod.ctx.close();
  assert.deepEqual(a.out.slice(0, 2), [["KLineLab K線情報局", 148, 62], ["kline-school.vercel.app", 148, 94]], "正式站標頭文字與位置不變");
  assert.equal(a.shared.text, "測試標題｜KLineLab K線情報局 kline-school.vercel.app"); assert.deepEqual(a.shared.keys, ["files", "text"]);
  const bk = await open(B, S.url, file + "?backup=1", { width: 390, touch: true }), b = await shareOut(bk.p, SPEC); await bk.ctx.close();
  assert.equal(b.out[0][0], "KLineLab K線情報局"); assert.equal(b.shared.text, "測試標題｜KLineLab K線情報局");
  assert.doesNotMatch(JSON.stringify(b), /vercel|github|https?:|\.app|\.io/);
  assert.deepEqual(b.out.slice(1), a.out.slice(2), "標頭以外的內容兩邊相同");
  assert.deepEqual([...prod.errs, ...bk.errs], []);
});
