// 任務 C 階段 2：大盤盤後區的「上櫃」三大法人（億元）與融資融券（張），資料來自 /api/tpexinsti。
// 上市、上櫃分開顯示、各標單位、不加總；還沒公布顯示前一日並標日期；拿不到時該區塊寫明缺資料、不報錯、不影響上市區塊。
// 固定假資料，不連外部。
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, hOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });
const sec = (t, body, extra = "") => `<section class="mk"><h3>${t}${extra ? `<span class="note">${extra}</span>` : ""}</h3>${body}</section>`;
const twMks = { ok: true, fetchedAt: "2026-12-09T08:00:00.000Z", at: Date.parse("2026-12-09T08:00:00Z"), margin: { date: "2026-12-09", finBal: 3200.5, finChg: 12.3, shortBal: 210000, shortChg: -1200, source: "證交所 MI_MARGN" }, futures: null };
const tpi = (d = "2026-12-09", extra = {}) => ({ ok: true, fetchedAt: "2026-12-09T09:00:00.000Z", market: "上櫃", datesMatch: true, missing: [],
  inst: { date: d, dataDate: d, source: "櫃買中心 三大法人買賣金額彙總表", unit: "億元", updateMode: "after_close", foreign: 12.34, trust: -3.21, dealer: 1.5, total: 10.63 },
  margin: { date: d, dataDate: d, source: "櫃買中心 OpenAPI tpex_mainboard_margin_balance", unit: "張", updateMode: "after_close", finBal: 1234567, finChg: 2345, shortBal: 45678, shortChg: -890 }, ...extra });
// 在頁面裡產生上櫃與上市盤後區塊的 HTML（直接呼叫 watch.html 的函式）
const render = (p, t, mks = twMks, setup = "") => p.evaluate(([t, mks, secSrc, setup]) => {
  W.lt = "mkt"; W.mkReg = "tw"; W.tpi = t; W.mks = mks; if (setup) eval(setup);
  const sec = eval(secSrc); return { inst: tpexInstHtml(sec), margin: tpexMarginHtml(sec), post: mktPostStatsHtml(sec) };
}, [t, mks, `(${sec})`, setup]);
const strip = h => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

for (const width of [390, 1280]) test(`上櫃盤後區 ${width}px：成功、前一日、缺資料、單位與不加總`, async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width, touch: width < 1000 });
  // 1. 成功：上櫃法人億元、上櫃資券張；數字照 API，不和上市加總
  let r = await render(p, tpi());
  assert.match(r.inst, /<h3>三大法人買賣超（上櫃）/);
  const inst = strip(r.inst);
  assert.match(inst, /外資 \+12\.34 億/); assert.match(inst, /投信 -3\.21 億/); assert.match(inst, /自營商 \+1\.50 億/); assert.match(inst, /合計 \+10\.63 億/);
  assert.match(inst, /單位：億元/); assert.doesNotMatch(inst, /張/, "法人區塊不混用張");
  assert.match(r.margin, /<h3>融資融券（上櫃）/);
  const mg = strip(r.margin);
  assert.match(mg, /融資餘額 1,234,567 張 \+2,345 張/); assert.match(mg, /融券餘額 45,678 張 -890 張/);
  assert.doesNotMatch(mg.replace(/上市融資是億元/, ""), /億/, "上櫃資券只用張");
  // 上市區塊照舊、數字沒被加上上櫃（上市融資 3200.5 億、融券 210,000 張）
  assert.match(r.post, /<h3>融資融券（上市）/); assert.match(strip(r.post), /融資餘額 3,200\.5 億/); assert.match(strip(r.post), /融券餘額 210,000 張/);
  assert.ok(r.post.indexOf("融資融券（上市）") < r.post.indexOf("融資融券（上櫃）"), "上櫃緊接在上市之後");
  assert.doesNotMatch(r.post + r.inst, /未提供大盤合計/, "舊的兩句加註已移除");
  assert.doesNotMatch(r.inst, /明細加總/, "API 沒標加總時不標");

  // 2. 尚未公布：顯示前一日並標日期（今天有開盤、盤後）
  r = await render(p, tpi("2026-12-09"), twMks, `W.session = "closed"; W.today = "2026-12-10"; window.__t00 = W.quotes.get("T00"); W.quotes.set("T00", { ...(window.__t00 || {}), code: "T00", date: "2026-12-10" });`);
  assert.match(r.inst, /今日盤後籌碼結算中，下面先顯示 12\/09 的資料/);
  assert.match(r.inst, /12\/09/); assert.match(r.margin, /12\/09/, "資券標資料日期");
  await p.evaluate(() => { if (window.__t00) W.quotes.set("T00", window.__t00); else W.quotes.delete("T00"); });

  // 3. API 整個失敗（ok:false，兩塊都 null）：兩塊各自顯示缺資料說明，上市照常
  r = await render(p, { ok: false, error: "暫時拿不到櫃買中心的三大法人與融資融券資料", inst: null, margin: null, missing: ["inst", "margin"], errors: { inst: "櫃買中心最近幾天都沒有資料", margin: "櫃買中心融資融券沒有資料" }, at: Date.now() });
  assert.match(r.inst, /暫時拿不到上櫃三大法人資料（櫃買中心最近幾天都沒有資料）/); assert.match(r.margin, /暫時拿不到上櫃融資融券資料（櫃買中心融資融券沒有資料）/);
  assert.doesNotMatch(r.inst + r.margin, /億 |\d 張/, "失敗時不顯示假數字");
  assert.match(r.post, /融資融券（上市）/); assert.match(r.post, /暫時拿不到上櫃融資融券/);
  // 4. 只缺一塊：另一塊照常
  r = await render(p, tpi("2026-12-09", { margin: null, missing: ["margin"], errors: { margin: "櫃買中心融資融券資料日期不一致（2026-12-08,2026-12-09）" }, datesMatch: null }));
  assert.match(strip(r.inst), /外資 \+12\.34 億/); assert.match(r.margin, /暫時拿不到上櫃融資融券資料（櫃買中心融資融券資料日期不一致/);
  // 5. 連線失敗（getJ 丟錯）與原因跳脫 HTML
  r = await render(p, { err: "<img src=x onerror=alert(1)>", at: Date.now() });
  assert.ok(!(r.inst + r.margin).includes("<img"), "原因要跳脫"); assert.match(r.inst, /&lt;img/);
  // 6. 上市（/api/mktstats）拿不到：上櫃資券仍顯示
  r = await render(p, tpi(), { err: "HTTP 500", at: Date.now() });
  assert.match(r.post, /融資融券（上櫃）/); assert.doesNotMatch(r.post, /融資融券（上市）/);
  // 7. 單項是 null（明細不齊）顯示 —，不當成 0；API 若標 summed 才標「（明細加總）」
  r = await render(p, tpi("2026-12-09", { inst: { ...tpi().inst, dealer: null, summed: ["foreign"] } }));
  assert.match(strip(r.inst), /自營商 — 億/); assert.match(strip(r.inst), /外資 （明細加總） \+12\.34 億/);
  // 7b. 上櫃資券 finBal 是 null（來源缺值）：顯示「—」，不當成 0；其餘欄位照常（#502 審查 P3）
  r = await render(p, tpi("2026-12-09", { margin: { ...tpi().margin, finBal: null } }));
  assert.match(strip(r.margin), /融資餘額 — 張/); assert.doesNotMatch(strip(r.margin), /融資餘額 0 張/);
  assert.match(strip(r.margin), /融資餘額 — 張 \+2,345 張/); assert.match(strip(r.margin), /融券餘額 45,678 張/);
  // 8. 還沒載入：顯示載入中，不報錯
  r = await render(p, undefined);
  assert.match(r.inst, /載入中/); assert.match(r.margin, /載入中/);

  // 9. 放進頁面看版面：不溢出
  await p.evaluate(([secSrc]) => { const sec = eval(secSrc); W.tpi = { ok: true, inst: { date: "2026-12-09", foreign: -1234.56, trust: -321.09, dealer: 99.9, total: -1455.75 }, margin: { date: "2026-12-09", finBal: 12345678, finChg: -123456, shortBal: 1234567, shortChg: 98765 }, at: Date.now() };
    const d = document.createElement("div"); d.id = "tpexProbe"; d.innerHTML = tpexInstHtml(sec) + tpexMarginHtml(sec); document.querySelector(".w-main, main, body").prepend(d); }, [`(${sec})`]);
  assert.ok(await hOverflow(p) <= 1, "不溢出");
  assert.deepEqual(errs, []);
  await ctx.close();
});
