// 大盤 → 預測市場 P1b：事件展開顯示「台股關聯」（方向、關聯程度、影響管道、產業受惠／承壓、概念股標籤可點連到站內監控、impact null 不顯示）
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

const DATA = {
  ok: true,
  at: "2026-12-16T00:00:00Z",
  source: "Polymarket",
  events: [
    {
      id: "e1",
      title: "Will the Fed cut rates by 25 bps?",
      url: "https://polymarket.com/event/fed-cut",
      cat: "聯準會與利率",
      by: { src: "title", kw: "Fed" },
      tags: ["Fed Rates"],
      vol: 4e7,
      vol24: 2e6,
      low: false,
      end: "2027-01-29",
      markets: [{ q: "25 bps decrease", label: "25 bps decrease", yes: 0.72, d1: 0.04, vol: 2e6 }],
      impact: {
        dir: "正面",
        level: "高",
        channel: "降息預期使美元走弱、資金回流，電子股估值受惠，金融利差相對承壓",
        sectors: [
          { name: "半導體", dir: "受惠" },
          { name: "金融", dir: "承壓" },
        ],
        stocks: [
          { code: "2330", name: "台積電" },
          { code: "2881", name: "富邦金" },
        ],
      },
    },
    {
      id: "e2",
      title: "China invades Taiwan in 2026?",
      url: "https://polymarket.com/event/tw-conflict",
      cat: "台海與地緣政治",
      by: { src: "title", kw: "Taiwan" },
      tags: ["Taiwan"],
      vol: 1e7,
      vol24: 5e5,
      low: false,
      end: "2026-12-31",
      markets: [{ q: "China invades Taiwan in 2026?", label: "", yes: 0.05, d1: 0.01, vol: 5e5 }],
      impact: {
        dir: "負面",
        level: "高",
        channel: "台海衝突或封鎖風險衝擊全市場與外資持股，軍工族群相對受惠",
        sectors: [
          { name: "全市場", dir: "承壓" },
          { name: "軍工", dir: "受惠" },
        ],
        stocks: [
          { code: "2634", name: "漢翔" },
          { code: "8033", name: "雷虎" },
        ],
      },
    },
    {
      id: "e3",
      title: "Gold price on Dec 31?",
      url: "https://polymarket.com/event/gold-dec",
      cat: "原物料與加密貨幣",
      by: { src: "title", kw: "Gold" },
      tags: ["Gold"],
      vol: 5e6,
      vol24: 2e5,
      low: false,
      end: "2026-12-31",
      markets: [{ q: "Gold price on Dec 31?", label: "", yes: 0.5, d1: 0, vol: 2e5 }],
      impact: null,
    },
    {
      id: "e4",
      title: "Will NVDA beat earnings?",
      url: "https://polymarket.com/event/nvda-xss",
      cat: "美股與企業",
      by: { src: "title", kw: "NVDA" },
      tags: ["NVDA"],
      vol: 3e6,
      vol24: 1e5,
      low: false,
      end: "2026-12-31",
      markets: [{ q: "NVDA beat?", label: "", yes: 0.6, d1: 0.02, vol: 1e5 }],
      impact: {
        dir: "正面",
        level: `<img src=x onerror="window.__xss=1">高`,
        channel: `<img src=x onerror="window.__xss=1">惡意管道<script>window.__xss=2</script>`,
        sectors: [{ name: `<img src=x onerror="window.__xss=3">半導體`, dir: "受惠" }],
        stocks: [{ code: `2330" onclick="window.__xss=4`, name: `<b>台積電</b>` }],
      },
    },
  ],
};

for (const width of [1280, 390]) test(`預測市場 P1b 台股關聯 ${width}`, async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width, touch: width < 500 });
  await ctx.route("**/api/poly", r => r.fulfill({ contentType: "application/json", body: JSON.stringify(DATA) }));
  await p.evaluate(() => setLt("mkt"));
  await p.waitForTimeout(400);
  await p.click('#lx [data-mk="mkReg"][data-v="poly"]');
  await p.waitForFunction(() => document.querySelector("#lx .mk.pm"));

  const card = k => `#lx .mk.pm[data-pmk="c:${k}"]`;

  // 展開 e1：顯示事件關聯分析（台股）（正面、關聯高、影響管道、產業受惠／承壓、概念股標籤、免責文字）並與「分類背景」區隔
  await p.click(`${card("e1")} .pmtog`);
  await p.waitForSelector(`${card("e1")} .pmdet .pmi`);
  const t1 = await p.textContent(`${card("e1")} .pmdet .pmi`);
  assert.match(t1, /事件關聯分析（台股）/);
  assert.match(t1, /正面/);
  assert.match(t1, /關聯高/);
  assert.match(t1, /降息預期使美元走弱/);
  assert.match(t1, /半導體 受惠/);
  assert.match(t1, /金融 承壓/);
  assert.match(t1, /台積電\s*2330/);
  assert.match(t1, /富邦金\s*2881/);
  assert.match(t1, /關聯分析為規則對照，非投資建議/);
  assert.match(await p.textContent(`${card("e1")} .pmdet .pm-imp`), /分類背景/);
  assert.deepEqual(
    await p.$$eval(`${card("e1")} .pmdet .pmi-stk`, L => L.map(x => x.dataset.sel)),
    ["2330", "2881"],
  );

  // 展開 e2：負面＋軍工概念股
  await p.click(`${card("e2")} .pmtog`);
  await p.waitForSelector(`${card("e2")} .pmdet .pmi`);
  const t2 = await p.textContent(`${card("e2")} .pmdet .pmi`);
  assert.match(t2, /負面/);
  assert.match(t2, /全市場 承壓/);
  assert.match(t2, /軍工 受惠/);
  assert.deepEqual(
    await p.$$eval(`${card("e2")} .pmdet .pmi-stk`, L => L.map(x => x.dataset.sel)),
    ["2634", "8033"],
  );

  // 展開 e3（impact: null）：詳情展開但不顯示事件關聯分析，仍保留「分類背景」同存畫面且不誤導
  assert.match(await p.textContent(`${card("e3")} .pm-imp`), /分類背景/);
  await p.click(`${card("e3")} .pmtog`);
  await p.waitForSelector(`${card("e3")} .pmdet`);
  assert.equal(await p.$(`${card("e3")} .pmdet .pmi`), null, "impact null 不顯示事件關聯分析");
  const t3 = await p.textContent(`${card("e3")} .pmdet`);
  assert.doesNotMatch(t3, /事件關聯分析|關聯分析為規則對照/);
  assert.match(await p.textContent(`${card("e3")} .pmdet .pm-imp`), /分類背景.*油價影響通膨與塑化、航運/);

  // 展開 e4（惡意 HTML 字串）：全部轉義為純文字，不注入 img/script/b 元素也不執行事件處理器
  await p.click(`${card("e4")} .pmtog`);
  await p.waitForSelector(`${card("e4")} .pmdet .pmi`);
  assert.equal(await p.evaluate(() => window.__xss), undefined, "惡意 HTML 不得觸發 XSS");
  assert.equal(await p.$(`${card("e4")} .pmdet .pmi img, ${card("e4")} .pmdet .pmi script, ${card("e4")} .pmdet .pmi b`), null, "惡意 HTML 標籤不得被解析為 DOM 元素");
  const t4 = await p.textContent(`${card("e4")} .pmdet .pmi`);
  assert.match(t4, /<img src=x onerror="window\.__xss=1">惡意管道/);
  assert.match(t4, /<b>台積電<\/b>/);

  // 檢查沒有水平溢出
  assert.ok(await noHOverflow(p), `${width}px 展開台股關聯不水平溢出`);

  // 點概念股標籤「台積電 2330」：連到站內監控（select("2330")），展開狀態也不被誤關
  await p.click(`${card("e1")} .pmi-stk[data-sel="2330"]`);
  await p.waitForFunction(() => W.sel === "2330" && document.querySelector("#main").classList.contains("show-detail"));
  assert.equal(await p.evaluate(() => W.sel), "2330");
  assert.ok(await p.evaluate(() => W.pmOpen["c:e1"] !== undefined), "點概念股不收合詳情");

  assert.ok(await noHOverflow(p), `${width}px 跳轉個股後不水平溢出`);
  await ctx.close();
  assert.deepEqual(errs, []);
});
