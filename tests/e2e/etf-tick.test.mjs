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
