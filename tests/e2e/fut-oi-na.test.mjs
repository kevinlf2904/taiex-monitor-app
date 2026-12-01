// #409：期交所 OpenAPI 與 CSV 都拿不到時（/api/mktstats 回 futures: null、futuresError），
// 大盤頁的「期貨淨未平倉」要保留標題並寫明暫時拿不到與原因，不能整塊消失，也不能顯示假數字。固定假資料，不連外部。
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, hOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });
const base = { ok: true, fetchedAt: "2026-12-01T02:00:00.000Z", at: Date.parse("2026-12-01T02:00:00Z"), margin: { date: "2026-11-30", finBal: 3200.5, finChg: 12.3, shortBal: 210000, shortChg: -1200, source: "證交所 MI_MARGN" } };
const sec = (t, body, extra = "") => `<section class="mk"><h3>${t}${extra ? `<span class="note">${extra}</span>` : ""}</h3>${body}</section>`;

for (const width of [390, 1280]) test(`期貨淨未平倉 ${width}px：拿不到時顯示「暫時拿不到」與原因；有資料時照常顯示表格`, async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width, touch: width < 1000 });
  const html = async mks => p.evaluate(([m, secSrc]) => { W.mks = m; const sec = eval(secSrc); return mktPostStatsHtml(sec); }, [mks, `(${sec})`]);
  // 1. 拿不到，有原因：標題在、寫明原因、沒有表格與數字
  let h = await html({ ...base, futures: null, futuresError: "期交所 OpenAPI：HTTP 403；CSV：期交所回錯誤頁（日期）" });
  assert.match(h, /<h3>期貨淨未平倉/); assert.match(h, /暫時拿不到期交所的三大法人未平倉資料（期交所 OpenAPI：HTTP 403；CSV：期交所回錯誤頁（日期））/);
  assert.ok(!/<table class="mkst">[\s\S]*台指期/.test(h), "不顯示表格");
  assert.match(h, /融資融券/, "其他區塊照常");
  // 2. 拿不到、沒有原因（舊版 API）：仍顯示暫時拿不到；原因會跳脫 HTML
  h = await html({ ...base, futures: null });
  assert.match(h, /暫時拿不到期交所的三大法人未平倉資料，稍後/);
  h = await html({ ...base, futures: null, futuresError: "<img src=x onerror=alert(1)>" });
  assert.ok(!h.includes("<img"), "原因要跳脫"); assert.match(h, /&lt;img/);
  // 3. 有資料：照常顯示表格，不出現「暫時拿不到」
  h = await html({ ...base, futures: { date: "2026-11-30", source: "期交所三大法人", rows: [{ who: "外資", tx: -110584, txChg: -601, mtx: 6151, mtxChg: -591 }, { who: "投信", tx: 106311, txChg: 151, mtx: -25, mtxChg: 4 }, { who: "自營商", tx: -3889, txChg: 58, mtx: -1471, mtxChg: -258 }], retail: { mtx: -4655, mtxChg: 845 } } });
  assert.match(h, /台指期/); assert.ok(!/暫時拿不到/.test(h));
  // 4. 放進頁面看版面：不溢出
  await p.evaluate(([m, secSrc]) => { W.mks = m; const d = document.createElement("div"); d.id = "futNaProbe"; d.innerHTML = mktPostStatsHtml(eval(secSrc)); document.querySelector(".w-main, main, body").prepend(d); }, [{ ...base, futures: null, futuresError: "期交所 OpenAPI：HTTP 403；CSV：期交所回錯誤頁（日期）" }, `(${sec})`]);
  assert.ok(await hOverflow(p) <= 1, "不溢出");
  assert.deepEqual(errs, []);
  await ctx.close();
});
