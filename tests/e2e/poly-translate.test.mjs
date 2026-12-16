// 大盤 → 預測市場標題翻譯（D+A）E2E（390／1280）：中文標題＋原文保留＋機器翻譯標示、無譯文 fallback 英文、中英文搜尋、惡意字串不注入、404 降級
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

const POLY_DATA = {
  ok: true,
  at: "2026-12-16T00:00:00.000Z",
  source: "Polymarket",
  events: [
    {
      id: "ev-fed",
      title: "Fed Decision in October 2026?",
      url: "https://polymarket.com/event/fed-oct",
      cat: "聯準會與利率",
      by: { src: "title", kw: "Fed" },
      vol: 3e7,
      vol24: 5e6,
      low: false,
      end: "2026-12-31",
      endAt: "2026-12-31T16:00:00.000Z",
      markets: [
        { q: "25 bps decrease?", label: "25 bps decrease", yes: 0.62, d1: 0.06, vol: 3e6 },
        { q: "No change?", label: "No change", yes: 0.38, d1: -0.06, vol: 2e6 },
      ],
    },
    {
      id: "ev-fallback",
      title: "Nvidia market cap above $5T in 2026?",
      url: "https://polymarket.com/event/nvda-5t",
      cat: "美股與企業",
      by: { src: "title", kw: "Nvidia" },
      vol: 8e6,
      vol24: 1e6,
      low: false,
      end: "2026-12-31",
      endAt: "2026-12-31T16:00:00.000Z",
      markets: [{ q: "Above $5T?", label: "Yes", yes: 0.45, d1: 0.01, vol: 1e6 }],
    },
    {
      id: "ev-xss",
      title: 'Taiwan <img src=x onerror="window.__xss=1"> Strait 2026?',
      url: "https://polymarket.com/event/tw-xss",
      cat: "台海與地緣政治",
      by: { src: "title", kw: "Taiwan" },
      vol: 5e6,
      vol24: 5e5,
      low: false,
      end: "2026-12-31",
      endAt: "2026-12-31T16:00:00.000Z",
      markets: [{ q: "Yes?", label: "Yes", yes: 0.12, d1: 0, vol: 5e5 }],
    },
    {
      id: "ev-stale",
      title: "Apple market cap above $4T in 2026?",
      url: "https://polymarket.com/event/aapl-4t",
      cat: "美股與企業",
      by: { src: "title", kw: "Apple" },
      vol: 4e6,
      vol24: 4e5,
      low: false,
      end: "2026-12-31",
      endAt: "2026-12-31T16:00:00.000Z",
      markets: [{ q: "Yes?", label: "Yes", yes: 0.55, d1: 0.02, vol: 4e5 }],
    },
    {
      id: "ev-empty",
      title: "Tesla deliveries above 2M in 2026?",
      url: "https://polymarket.com/event/tsla-2m",
      cat: "美股與企業",
      by: { src: "title", kw: "Tesla" },
      vol: 3e6,
      vol24: 3e5,
      low: false,
      end: "2026-12-31",
      endAt: "2026-12-31T16:00:00.000Z",
      markets: [{ q: "Yes?", label: "Yes", yes: 0.30, d1: -0.01, vol: 3e5 }],
    },
  ],
};

const ZH_DATA = {
  updated: "2026-12-16T00:00:00.000Z",
  items: {
    "ev-fed": {
      id: "ev-fed",
      hash: "0123456789abcdef",
      source_title: "Fed Decision in October 2026?",
      zh: "聯準會 2026 年 10 月利率決議？",
      translated_at: "2026-12-16T00:00:00.000Z",
      model: "gemini-3.5-flash-lite",
    },
    "ev-xss": {
      id: "ev-xss",
      hash: "fedcba9876543210",
      source_title: 'Taiwan <img src=x onerror="window.__xss=1"> Strait 2026?',
      zh: '<img src=x onerror="window.__xss=2"><script>window.__xss=3</script>台海 2026 年局勢？',
      translated_at: "2026-12-16T00:00:00.000Z",
      model: "gemini-3.5-flash-lite",
    },
    "ev-stale": {
      id: "ev-stale",
      hash: "1111222233334444",
      source_title: "Apple market cap above $3T in 2025?",
      zh: "蘋果 2025 年市值高於 3 兆美元？",
      translated_at: "2026-12-15T00:00:00.000Z",
      model: "gemini-3.5-flash-lite",
    },
    "ev-empty": {
      id: "ev-empty",
      hash: "5555666677778888",
      source_title: "Tesla deliveries above 2M in 2026?",
      zh: "   ",
      translated_at: "2026-12-16T00:00:00.000Z",
      model: "gemini-3.5-flash-lite",
    },
  },
};

for (const width of [1280, 390]) test(`預測市場標題翻譯 ${width}px：中文＋原文＋機器翻譯、fallback 英文、XSS 防護`, async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width, touch: width < 500 });
  await ctx.route("**/api/poly", r => r.fulfill({ contentType: "application/json", body: JSON.stringify(POLY_DATA) }));
  await ctx.route("**/data/poly-zh.json", r => r.fulfill({ contentType: "application/json", body: JSON.stringify(ZH_DATA) }));
  await p.evaluate(() => setLt("mkt"));
  await p.waitForTimeout(300);
  await p.click('#lx [data-mk="mkReg"][data-v="poly"]');
  await p.waitForSelector('#lx .mk.pm[data-pmk="c:ev-fed"]');

  // 1. 有譯文：卡片顯示中文標題＋機器翻譯標示＋原文保留
  const fedTitle = await p.textContent('#lx .mk.pm[data-pmk="c:ev-fed"] h3 a');
  const fedMt = await p.textContent('#lx .mk.pm[data-pmk="c:ev-fed"] .pm-mt');
  const fedOrig = await p.textContent('#lx .mk.pm[data-pmk="c:ev-fed"] .pm-orig');
  assert.equal(fedTitle, "聯準會 2026 年 10 月利率決議？");
  assert.equal(fedMt, "機器翻譯");
  assert.match(fedOrig, /原文：Fed Decision in October 2026\?/);

  // 分析區（macrox.js）與「機率變化最大」也顯示中文標題＋機器翻譯標示＋原文
  const mxFedTxt = await p.textContent('#lx [data-pmk="a:fed:ev-fed"]');
  assert.match(mxFedTxt, /聯準會 2026 年 10 月利率決議？/);
  assert.match(mxFedTxt, /機器翻譯/);
  assert.match(mxFedTxt, /Fed Decision in October 2026\?/);

  const mvFedTxt = await p.textContent('#lx [data-pmk="a:mv:ev-fed"]');
  assert.match(mvFedTxt, /聯準會 2026 年 10 月利率決議？/);
  assert.match(mvFedTxt, /機器翻譯/);
  assert.match(mvFedTxt, /Fed Decision in October 2026\?/);

  // 2. 無譯文／source_title 不符／空譯文：fallback 顯示英文原文，無機器翻譯標示與重複原文列
  const fbTitle = await p.textContent('#lx .mk.pm[data-pmk="c:ev-fallback"] h3 a');
  assert.equal(fbTitle, "Nvidia market cap above $5T in 2026?");
  assert.equal(await p.$('#lx .mk.pm[data-pmk="c:ev-fallback"] .pm-mt'), null);
  assert.equal(await p.$('#lx .mk.pm[data-pmk="c:ev-fallback"] .pm-orig'), null);

  const staleTitle = await p.textContent('#lx .mk.pm[data-pmk="c:ev-stale"] h3 a');
  assert.equal(staleTitle, "Apple market cap above $4T in 2026?");
  assert.equal(await p.$('#lx .mk.pm[data-pmk="c:ev-stale"] .pm-mt'), null);

  // watch.html fallback（無 mxPolyZh 時）同樣須比對 source_title
  const fallbackCheck = await p.evaluate(() => {
    const orig = window.mxPolyZh;
    window.mxPolyZh = undefined;
    try {
      return {
        matched: pmZh({ id: "ev-fed", title: "Fed Decision in October 2026?" }),
        mismatched: pmZh({ id: "ev-stale", title: "Apple market cap above $4T in 2026?" }),
      };
    } finally {
      window.mxPolyZh = orig;
    }
  });
  assert.equal(fallbackCheck.matched, "聯準會 2026 年 10 月利率決議？");
  assert.equal(fallbackCheck.mismatched, "");

  const emptyTitle = await p.textContent('#lx .mk.pm[data-pmk="c:ev-empty"] h3 a');
  assert.equal(emptyTitle, "Tesla deliveries above 2M in 2026?");
  assert.equal(await p.$('#lx .mk.pm[data-pmk="c:ev-empty"] .pm-mt'), null);

  // 3. 惡意字串不注入（poly-zh.json 的 zh 與 api/poly 的 title 皆以純文字轉義）
  assert.equal(await p.evaluate(() => window.__xss), undefined, "惡意字串不得觸發 XSS");
  assert.equal(await p.$$eval("#lx .mk.pm img, #lx .mk.pm script", L => L.length), 0, "惡意標籤不得注入 DOM");
  const xssTitle = await p.textContent('#lx .mk.pm[data-pmk="c:ev-xss"] h3 a');
  assert.match(xssTitle, /<img src=x/);
  assert.match(xssTitle, /台海 2026 年局勢？/);

  // 4. 中英文皆可搜尋
  await p.fill("#pmQ", "聯準會");
  assert.equal(await p.$$eval("#lx .mk.pm", L => L.length), 1);
  assert.ok(await p.$('#lx .mk.pm[data-pmk="c:ev-fed"]'));

  await p.fill("#pmQ", "Nvidia");
  assert.equal(await p.$$eval("#lx .mk.pm", L => L.length), 1);
  assert.ok(await p.$('#lx .mk.pm[data-pmk="c:ev-fallback"]'));

  await p.fill("#pmQ", "");
  assert.ok(await noHOverflow(p), `${width}px 無水平溢出`);

  await ctx.close();
  assert.deepEqual(errs, []);
});

test("poly-zh.json 404 時優雅降級為英文且無錯誤", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 1280 });
  await ctx.route("**/api/poly", r => r.fulfill({ contentType: "application/json", body: JSON.stringify(POLY_DATA) }));
  await ctx.route("**/data/poly-zh.json", r => r.fulfill({ status: 404, body: "not found" }));
  await p.evaluate(() => setLt("mkt"));
  await p.waitForTimeout(300);
  await p.click('#lx [data-mk="mkReg"][data-v="poly"]');
  await p.waitForSelector('#lx .mk.pm[data-pmk="c:ev-fed"]');

  assert.equal(await p.textContent('#lx .mk.pm[data-pmk="c:ev-fed"] h3 a'), "Fed Decision in October 2026?");
  assert.equal(await p.$('#lx .mk.pm[data-pmk="c:ev-fed"] .pm-mt'), null);
  await ctx.close();
  assert.deepEqual(errs, []);
});
