// #471 G1（PR③c）：自選清單 4 組欄位視圖（行情／估值／籌碼／營收）
// 驗：切換與記憶（kline:watch:v1:cols）、只用批次資料（切換視圖不會對每一檔各發請求）、缺值顯示「—」、390px 不溢出、零 console 錯誤
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });
const J = (r, b) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(b) });

async function setup(width, touch) {
  const o = await open(B, S.url, "watch.html", { width, touch }), { ctx, p } = o, hits = [];
  p.on("request", q => { const u = q.url(); if (/\/api\/(screen\?bw|daily|oapi\?earn)/.test(u)) hits.push(u); });
  await ctx.route(/\/api\/screen\?bw=1/, r => J(r, { ok: true, rows: { 2330: [25.3, 6.12, 1.6], 2317: [0, 1.5, 0] } }));
  await ctx.route(/\/api\/daily\?date=/, r => J(r, { ok: true, date: "2026-10-05", tpex: true, source: "t", rows: [["2330", "台積電", 1000, 1, 5234, -120, 33, 30000], ["2317", "鴻海", 200, -1, -800, null, 0, 20000]] }));
  await ctx.route(/\/api\/daily\?meta=1/, r => J(r, { ok: true, ind: {} }));
  await ctx.route(/\/api\/oapi\?earn=1/, r => J(r, { ok: true, ym: "11510", yq: "115Q3", rows: [["2330", "台積電", "半導體", "上市", 3456.7, 3.21, 25.4, 30.1, 40, 9000, 3000, 59, 49, 42]] }));
  await p.evaluate(() => { W.groups = [{ name: "測試", list: ["2330", "2317", "AAPL"] }]; W.gi = 0; setLt("watch"); });
  await p.waitForTimeout(400);
  return { ...o, hits };
}
const sub = (p, c) => p.$eval(`#wl [data-sel="${c}"] .sub`, e => e.textContent.replace(/\s+/g, " ").trim());

for (const [w, touch] of [[1280, false], [390, true]]) {
  test(`自選欄位視圖：切換、記憶、只抓批次資料、缺值「—」（${w}px）`, async () => {
    const { ctx, p, errs, hits } = await setup(w, touch);
    assert.equal(await p.$eval('#wcolSeg [data-wcol="quote"]', b => b.getAttribute("aria-pressed")), "true", "預設是行情");
    assert.match(await sub(p, "2330"), /量/, "行情視圖照舊顯示成交量");

    await p.click('#wcolSeg [data-wcol="val"]'); await p.waitForTimeout(500);
    assert.match(await sub(p, "2330"), /本益比 25\.3・淨值比 6\.12・殖利率 1\.60%/);
    assert.match(await sub(p, "2317"), /本益比 —・淨值比 1\.50・殖利率 —/, "本益比 0（虧損）、殖利率 0 顯示 —");
    assert.match(await sub(p, "AAPL"), /本益比 —・淨值比 —・殖利率 —/, "美股沒有台股估值資料，顯示 —");

    await p.click('#wcolSeg [data-wcol="chips"]'); await p.waitForTimeout(800);
    assert.match(await sub(p, "2330"), /外資 \+5,234・投信 −120・自營 \+33 張/);
    assert.match(await sub(p, "2317"), /投信 —/, "法人缺值（null）顯示 —，不當成 0");
    assert.match(await p.textContent("#wlNote"), /三大法人買賣超（張），2026\/10\/05/);

    await p.click('#wcolSeg [data-wcol="rev"]'); await p.waitForTimeout(800);
    assert.match(await sub(p, "2330"), /營收 3,456\.7 億・月增 \+3\.2%・年增 \+25\.4%/);
    assert.match(await sub(p, "2317"), /營收 —・月增 —・年增 —/, "沒收錄的股票顯示 —");
    assert.match(await p.textContent("#wlNote"), /2026 年 10 月/);
    assert.equal(await p.evaluate(() => localStorage.getItem("kline:watch:v1:cols")), '"rev"', "寫入獨立版本鍵");
    assert.equal(await p.evaluate(() => localStorage.getItem("kline:watch:sort")), null, "不動排序鍵");

    // 再切來切去、自動更新重畫：批次資料各只抓一次，沒有逐檔請求
    for (const v of ["val", "chips", "rev", "quote", "val"]) { await p.click(`#wcolSeg [data-wcol="${v}"]`); await p.waitForTimeout(150); }
    await p.evaluate(() => { W.ticking = true; renderList(); W.ticking = false; });
    const n = re => hits.filter(u => re.test(u)).length;
    assert.equal(n(/screen\?bw/), 1, "估值只抓一次：" + hits.join(" "));
    assert.equal(n(/daily\?date/), 1, "籌碼只抓最近一個交易日一次：" + hits.join(" "));
    assert.equal(n(/oapi\?earn/), 1, "營收只抓一次：" + hits.join(" "));
    assert.ok(!hits.some(u => /codes=|code=/.test(u)), "沒有逐檔請求");

    if (touch) assert.ok(await noHOverflow(p), "390px 不水平溢出");
    // 重新整理後記得上次的視圖
    await p.reload(); await p.waitForTimeout(600);
    await p.evaluate(() => { W.groups = [{ name: "測試", list: ["2330"] }]; W.gi = 0; setLt("watch"); }); await p.waitForTimeout(300);
    assert.equal(await p.$eval('#wcolSeg [data-wcol="val"]', b => b.getAttribute("aria-pressed")), "true", "重新整理後記得估值視圖");
    assert.deepEqual(errs, []);
    await ctx.close();
  });
}

test("自選欄位視圖：舊值或亂值安全降級為行情，不覆寫其他鍵", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 1280 });
  await p.evaluate(() => { localStorage.setItem("kline:watch:v1:cols", '"bogus"'); }); await p.reload(); await p.waitForTimeout(600);
  await p.evaluate(() => setLt("watch")); await p.waitForTimeout(200);
  assert.equal(await p.$eval('#wcolSeg [data-wcol="quote"]', b => b.getAttribute("aria-pressed")), "true");
  assert.equal(await p.evaluate(() => localStorage.getItem("kline:watch:v1:cols")), '"bogus"', "沒點之前不改寫使用者的鍵");
  assert.deepEqual(errs, []);
  await ctx.close();
});
