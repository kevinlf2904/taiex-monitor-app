// #393 FIN-02：台股 ETF 50 元以上升降單位是 0.05，價格要留 2 位小數；五檔 97.05／97.00／96.95 不能撞成同一個 97.0
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

for (const width of [390, 1280]) test(`ETF 價格級距與五檔 ${width}`, async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width, touch: width < 500 });
  assert.deepEqual(await p.evaluate(() => [fmtPx(96.95, "0050"), fmtPx(97, "0050"), fmtPx(45.67, "00878"), fmtPx(97.5, "2330"), fmtPx(512, "2330"), fmtPx(97.05, "00631L"), fmtPx(512.3, "SPY")]),
    ["96.95", "97.00", "45.67", "97.5", "512", "97.05", "512.30"], "ETF ≥50 元留 2 位；股票照升降單位；美股 2 位");
  await p.evaluate(() => { select("0050"); }); await p.waitForTimeout(300);
  const book = await p.evaluate(() => {
    W.detailQ = { code: "0050", price: 96.95, prev: 96.9, chg: 0.05, chgPct: 0.05, date: W.today, time: "10:30:05",
      asks: [{ p: 97, v: 97 }, { p: 97.05, v: 1254 }, { p: 97.1, v: 376 }, { p: 97.15, v: 889 }, { p: 97.2, v: 1708 }], bids: [{ p: 96.95, v: 500 }, { p: 96.9, v: 400 }, { p: 96.85, v: 300 }, { p: 96.8, v: 200 }, { p: 96.75, v: 100 }] };
    renderBook(); return [...document.querySelectorAll("#book td.down, #book td.up")].map(td => td.textContent);
  });
  assert.deepEqual(book, ["97.20", "97.15", "97.10", "97.05", "97.00", "96.95", "96.90", "96.85", "96.80", "96.75"]);
  assert.equal(new Set(book).size, 10, "十個價位都不同");
  assert.ok(await noHOverflow(p));
  await ctx.close(); assert.deepEqual(errs, []);
});

test("供應鏈 → ETF 子分頁：0050 這類 50 元以上的 ETF 價格留 2 位小數（#399）390", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 390, touch: true });
  await p.evaluate(() => { showList(); setLt("ind"); W.indS.view = "themes"; W.indS.mk = "tw"; W.indS.sub = "etf"; W.indS.open = null; });
  await p.evaluate(() => { const E = IND.etfs.tw || []; for (const [c] of E) W.quotes.set(c, { code: c, price: 96.9, chg: 0.1, chgPct: 0.1 }); renderInd(); });
  const t = await p.evaluate(() => { const b = document.querySelector('#lx .slist button[data-sel="0050"] b'); return b && b.firstChild.textContent; });
  assert.equal(t, "96.90", "不是 96.9");
  await ctx.close(); assert.deepEqual(errs, []);
});

test("K 線價位標籤與 analysis.js：0050 留 2 位小數，一般個股 2330 不變（#399）", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 1280, touch: false });
  const res = await p.evaluate(() => {
    const fmtCheck = [fmtP(96.95, "0050"), fmtP(97, "0050"), fmtP(97.05, "00631L"), fmtP(97.5, "2330"), fmtP(512, "2330"), fmtP(97.5)];
    const mkBars = base => Array.from({ length: 40 }, (_, i) => {
      const c = +(base + Math.sin(i / 4) * 1.15).toFixed(2);
      return { d: `2026-10-${String((i % 28) + 1).padStart(2, "0")}`, o: +(c - 0.15).toFixed(2), h: +(c + 0.35).toFixed(2), l: +(c - 0.35).toFixed(2), c, v: 10000 + i * 100 };
    });
    const probeChart = (code, base) => {
      const host = document.createElement("div");
      host.style.cssText = "width:640px;height:360px;";
      document.body.appendChild(host);
      const ch = new Chart(host), D = mkBars(base), I = indicators(D);
      const texts = [];
      const origFill = ch.ctx.fillText.bind(ch.ctx);
      ch.ctx.fillText = (t, x, y, ...rest) => { texts.push(String(t)); return origFill(t, x, y, ...rest); };
      ch.set(D, { I, code, ariaName: code, ma: [5], hlines: [{ price: base, kind: "支撐" }] });
      ch.draw();
      const out = {
        texts,
        legend: ch.legend.textContent,
        aria: ch.canvas.getAttribute("aria-label"),
        fib: fibLines(D, false, code).map(x => x.label),
        ta: trendAnalysis(D, I, "trend", code).find(x => x.k === "均線趨勢")?.t || "",
      };
      host.remove();
      return out;
    };
    return { fmtCheck, etf: probeChart("0050", 97), stk: probeChart("2330", 512) };
  });
  assert.deepEqual(res.fmtCheck, ["96.95", "97.00", "97.05", "97.5", "512", "97.5"]);
  // 0050：價格軸、支撐標籤、legend、aria-label、fibLines、trendAnalysis 皆為 2 位小數
  const etfAxisNums = res.etf.texts.filter(t => /^\d+\.\d+$/.test(t));
  assert.ok(etfAxisNums.length >= 2 && etfAxisNums.every(t => /^\d+\.\d{2}$/.test(t)), `0050 價格軸應全為 2 位小數: ${etfAxisNums}`);
  assert.ok(res.etf.texts.some(t => t === "支撐 97.00"), "0050 支撐標籤應為 97.00");
  assert.match(res.etf.legend, /收\d+\.\d{2}/, "0050 legend 收盤應為 2 位小數");
  assert.match(res.etf.aria, /最後收盤 \d+\.\d{2}/, "0050 aria-label 應為 2 位小數");
  assert.ok(res.etf.fib.every(t => /\d+\.\d{2}$/.test(t)), `0050 fibLines 應為 2 位小數: ${res.etf.fib}`);
  assert.match(res.etf.ta, /月線（\d+\.\d{2}）/, `0050 trendAnalysis 應為 2 位小數: ${res.etf.ta}`);
  // 2330（500 元以上一般個股）：維持 0 位小數，不變
  const stkAxisNums = res.stk.texts.filter(t => /^\d+(?:\.\d+)?$/.test(t) && +t >= 500);
  assert.ok(stkAxisNums.length >= 2 && stkAxisNums.every(t => /^\d+$/.test(t)), `2330 價格軸應維持整數: ${stkAxisNums}`);
  assert.ok(res.stk.texts.some(t => t === "支撐 512"), "2330 支撐標籤應維持 512");
  assert.match(res.stk.legend, /收\d{3}(?!\.)/, "2330 legend 收盤應維持整數");
  assert.match(res.stk.aria, /最後收盤 \d{3}(?!\.)/, "2330 aria-label 應維持整數");
  assert.match(res.stk.ta, /月線（\d{3}）/, `2330 trendAnalysis 應維持整數: ${res.stk.ta}`);
  await ctx.close(); assert.deepEqual(errs, []);
});

