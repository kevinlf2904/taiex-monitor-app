// #471 G3（PR②）：統一動作列（加自選／多圖／提醒／寫論點／模擬單）
// 驗：排行列 ⋯ 選單、個股頁標頭（手機收進 ⋯ 更多）、多圖滿 4 檔要選取代哪一檔、提醒檢查價格、
//     跨區寫論點／模擬單經 watch-go(ret) 回到來源區，F5 後返回狀態清除、既有論點不清空、模擬單不碰真實庫存、390／1280 不溢出、零 console 錯誤
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, watchFrame, noHOverflow, mock } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });
const J = (r, b) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(b) });
const HOT = { ok: true, live: true, date: "2026-11-24", source: "測試", rows: [
  { code: "2330", name: "台積電", price: 1050, chg: 15, chgPct: 1.45, vol: 28500, value: 299.2 },
  { code: "2454", name: "聯發科", price: 1320, chg: 25, chgPct: 1.93, vol: 9100, value: 120.1 }] };

async function openIa(hash, { width = 1280, touch = false, seed = null } = {}) {
  const ctx = await B.newContext({ viewport: { width, height: 860 }, hasTouch: touch, isMobile: touch, serviceWorkers: "block" });
  await ctx.addInitScript(s => { localStorage.setItem("kline:watch:onbOff", "true"); for (const [k, v] of Object.entries(s || {})) localStorage.setItem("kline:" + k, JSON.stringify(v)); }, seed);
  await mock(ctx);
  await ctx.route("**/api/hot**", r => (new URL(r.request().url()).searchParams.get("type") === "rows" ? r.fallback() : J(r, HOT)));
  const p = await ctx.newPage(), errs = []; p.on("pageerror", e => errs.push(e.message)); p.on("dialog", d => d.accept());
  await p.goto(`${S.url}/learner/index.html#${hash}`, { waitUntil: "domcontentloaded" });
  return { ctx, p, errs, f: await watchFrame(p) };
}
const real = p => p.evaluate(() => ["kline:pf:v1", "kline:pf:recon:v1", "kline:watch:hold"].map(k => localStorage.getItem(k)));

for (const [width, touch] of [[1280, false], [390, true]]) {
  test(`動作列：排行 ⋯ → 寫論點跨區往返、既有論點不清空、F5 清除返回（${width}px）`, async () => {
    const TH = { v: 1, items: { "2330": { reason: "先進製程領先", watch: ["毛利率"], kill: [], status: "hold" } } };
    const { ctx, p, errs, f } = await openIa("market/rank", { width, touch, seed: { "pf:thesis:v1": TH } });
    await f.waitForSelector('#wl [data-sactmore="2330"]', { timeout: 15000 });
    const before = await real(p);
    await f.click('#wl [data-sactmore="2330"]');
    await f.waitForSelector('#sheet:not([hidden]) [data-sact="thesis"][data-c="2330"]');
    assert.equal(await f.evaluate(() => W.sel), null, "點 ⋯ 不會開個股");
    if (touch) { const h = await f.evaluate(() => Math.min(...[...document.querySelectorAll("#sheet .sact .btn")].map(b => b.getBoundingClientRect().height))); assert.ok(h >= 44, "底部選單按鈕 ≥ 44px：" + h); }
    await f.click('#sheet [data-sact="thesis"][data-c="2330"]');
    await p.waitForFunction(() => CUR_ZONE === "asset" && CUR_SUB === "journal", null, { timeout: 10000 });
    await f.waitForSelector('#thForm[data-c="2330"]', { timeout: 10000 });
    assert.equal(await f.$eval('#thForm textarea[name="reason"]', t => t.value), "先進製程領先", "既有論點帶進表單，不清空");
    await p.waitForFunction(() => !$("#navBackFab").hidden && /回市場/.test($("#navBackFab").textContent), null, { timeout: 5000 });
    assert.ok(await noHOverflow(p), "論點頁不溢出");
    await p.click("#navBackFab");
    await p.waitForFunction(() => CUR_ZONE === "market" && CUR_SUB === "rank" && $("#navBackFab").hidden, null, { timeout: 10000 });
    assert.deepEqual(JSON.parse(await p.evaluate(() => localStorage.getItem("kline:pf:thesis:v1"))).items["2330"].reason, "先進製程領先");

    // 再走一次，到了論點頁按 F5：返回鈕不殘留
    await f.waitForSelector('#wl [data-sactmore="2454"]'); await f.click('#wl [data-sactmore="2454"]');
    await f.click('#sheet [data-sact="thesis"][data-c="2454"]');
    await f.waitForSelector('#thForm[data-c="2454"]', { timeout: 10000 });
    assert.match(await f.textContent("#lx"), /目前不在持股裡/, "沒持有的股票也能先寫論點");
    await p.reload({ waitUntil: "domcontentloaded" }); await watchFrame(p);
    await p.waitForFunction(() => CUR_ZONE === "asset", null, { timeout: 10000 });
    assert.equal(await p.evaluate(() => !$("#navBackFab") || $("#navBackFab").hidden), true, "F5 後不殘留返回鈕");
    assert.deepEqual(await real(p), before, "沒動真實庫存");
    assert.deepEqual(errs, []);
    await ctx.close();
  });
}

test("動作列：個股頁標頭模擬單（預填代號、練習標示、只寫模擬帳戶）與回到原個股", async () => {
  for (const [width, touch] of [[1280, false], [390, true]]) {
    const { ctx, p, errs, f } = await openIa("market/rank", { width, touch });
    await f.waitForSelector('#wl [data-sel="2330"]', { timeout: 15000 }); await f.click('#wl [data-sel="2330"]');
    await f.waitForFunction(() => W.sel === "2330");
    if (touch) {
      assert.equal(await f.$eval('#detail [data-sact="paper"]', b => getComputedStyle(b).display), "none", "手機標頭不多一列：收進 ⋯ 更多");
      await f.click("#dactMore"); await f.click('#sheet [data-sact="paper"]');
    } else await f.click('#detail [data-sact="paper"]');
    await p.waitForFunction(() => CUR_ZONE === "asset" && CUR_SUB === "journal", null, { timeout: 10000 });
    await f.waitForSelector("#paCode", { timeout: 10000 });
    assert.equal(await f.$eval("#paCode", i => i.value), "2330", "預填代號");
    assert.match(await f.textContent("#lx .pa-badge"), /練習（不計入真實庫存）/);
    const before = await real(p);
    await f.click('[data-paside="buy"]'); await p.waitForTimeout(300);
    assert.ok(JSON.parse(await p.evaluate(() => localStorage.getItem("kline:watch:paper"))).pos["2330"], "寫進模擬帳戶");
    assert.deepEqual(await real(p), before, "kline:pf:v1、kline:pf:recon:v1、kline:watch:hold 都沒寫入");
    await p.waitForFunction(() => !$("#navBackFab").hidden, null, { timeout: 5000 });
    await p.click("#navBackFab");
    await p.waitForFunction(() => CUR_ZONE === "market" && CUR_SUB === "rank", null, { timeout: 10000 });
    await f.waitForFunction(() => W.sel === "2330", null, { timeout: 10000 });
    assert.deepEqual(errs, []);
    await ctx.close();
  }
});

test("動作列：排行 ⋯ → 提醒 → 進階指標提醒，跨區後預填代號（同一個 iframe，390／1280）", async () => {
  for (const [width, touch] of [[1280, false], [390, true]]) {
    const { ctx, p, errs, f } = await openIa("market/rank", { width, touch });
    await f.waitForSelector('#wl [data-sactmore="2454"]', { timeout: 15000 }); await f.click('#wl [data-sactmore="2454"]');
    await f.click('#sheet [data-sact="alert"]'); await f.click("#sactAlert [data-alc]");
    await p.waitForFunction(() => CUR_ROUTE === "watch/monitor/alert", null, { timeout: 10000 });
    await f.waitForSelector("#irCode", { timeout: 10000 });
    assert.equal(await f.$eval("#irCode", i => i.value), "2454", "進階指標提醒預填原股票代號");
    assert.equal(await p.evaluate(() => !$("#navBackFab").hidden), true, "可回原排行");
    assert.deepEqual(errs, []);
    await ctx.close();
  }
});

test("動作列：多圖滿 4 檔要選取代哪一檔；提醒檢查價格；加自選同步星號（獨立 watch.html）", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 1280 });
  await p.evaluate(() => { store.set("watch:multi", ["2317", "2454", "2303", "2882"]); W.groups = [{ name: "測", list: [] }]; W.gi = 0; select("2330"); });
  await p.waitForTimeout(400);
  await p.click('#detail [data-sact="multi"]'); await p.waitForSelector("#sheet:not([hidden]) [data-sactrep]");
  assert.deepEqual(JSON.parse(await p.evaluate(() => localStorage.getItem("kline:watch:multi"))), ["2317", "2454", "2303", "2882"], "還沒選之前不覆寫");
  await p.click("#sheet [data-sactclose]");
  assert.deepEqual(JSON.parse(await p.evaluate(() => localStorage.getItem("kline:watch:multi"))), ["2317", "2454", "2303", "2882"], "取消不覆寫");
  await p.click('#detail [data-sact="multi"]'); await p.click('#sheet [data-sactrep="2"]');
  await p.waitForFunction(() => W.lt === "tools" || W.lt === "watch", null, { timeout: 5000 });
  assert.deepEqual(JSON.parse(await p.evaluate(() => localStorage.getItem("kline:watch:multi"))), ["2317", "2454", "2330", "2882"], "只取代選的那一檔");
  // 未滿：加入並提示
  await p.evaluate(() => { store.set("watch:multi", ["2317"]); select("2330"); }); await p.waitForTimeout(300);
  await p.click('#detail [data-sact="multi"]'); await p.waitForSelector("#sheet:not([hidden]) [data-sactgo]");
  assert.match(await p.textContent("#sheet"), /已加入多股同看（2\/4）/);
  await p.click("#sheet [data-sactclose]");

  // 提醒：從列上的 ⋯ 打開（同一個委派：排行／選股／申報列都用這顆），現價 102（假報價），漲到要高於現價
  await p.evaluate(() => { showList(true); document.body.insertAdjacentHTML("beforeend", `<div id="sactProbe">${sactMore("2454")}</div>`); }); await p.waitForTimeout(300);
  await p.click('#sactProbe [data-sactmore="2454"]');
  await p.click('#sheet [data-sact="alert"]'); await p.waitForSelector("#sactAlert");
  await p.fill('#sactAlert [name="up"]', "1"); await p.click('#sactAlert [type="submit"]');
  assert.equal(await p.evaluate(() => W.alerts["2454"]), undefined, "漲到低於現價不儲存");
  await p.fill('#sactAlert [name="up"]', "999"); await p.click('#sactAlert [type="submit"]');
  assert.deepEqual(await p.evaluate(() => JSON.parse(localStorage.getItem("kline:watch:alerts"))["2454"]), { up: 999, dn: null, name: await p.evaluate(() => nameOf("2454")) });

  // 加自選：⋯ 選單裡的「加自選」和清單星號同步
  await p.evaluate(() => { W.groups = [{ name: "測", list: [] }]; renderList(); select("2603"); }); await p.waitForTimeout(300);
  await p.evaluate(() => openSheet(stockActionBarHtml("2603"), false));
  await p.click('#sheet [data-sact="watch"]');
  assert.equal(await p.evaluate(() => inWatch("2603")), true);
  assert.equal(await p.$eval('#sheet [data-sact="watch"]', b => b.textContent), "★ 已自選");
  // 指數：標頭不顯示多圖等按鈕
  await p.evaluate(() => select("T00")); await p.waitForTimeout(300);
  assert.equal(await p.$eval('#detail [data-sact="multi"]', b => getComputedStyle(b).display), "none");
  assert.deepEqual(errs, []);
  await ctx.close();
});
