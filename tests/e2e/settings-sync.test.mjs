// #471 E3：備份同步與推播從「看盤 › 盯盤工具」移到設定頁 #settings/sync（不屬五區）；舊網址、釘選、舊偏好相容；獨立看盤 PWA 入口不變
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, watchFrame, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

const onSettings = () => location.hash === "#settings/sync" && !$("#setNav").hidden && $("#zoneNav").hidden
  && ["market", "watch", "research", "asset", "school"].every(k => $("#tab-btn-" + k)?.getAttribute("aria-selected") !== "true");

test("設定頁：深連結與舊網址 #watch/tools/sync、無五區選取、不出現盯盤工具分頁、390／1280 不溢位", async () => {
  for (const width of [390, 1280]) {
    for (const hash of ["settings/sync", "watch/tools/sync"]) {
      const { ctx, p, errs } = await open(B, S.url, "index.html#" + hash, { width, touch: width < 500 });
      const f = await watchFrame(p);
      await f.waitForFunction(() => W.lt === "tools" && W.tv === "sync" && !!document.querySelector('#lx [data-sy="export"]'), null, { timeout: 20000 });
      await p.waitForFunction(onSettings, null, { timeout: 10000 });
      assert.equal(await f.evaluate(() => !!document.querySelector("#toolsSeg")), false, "設定頁不顯示盯盤工具分頁");
      assert.match(await p.textContent("#setNav"), /設定 ›\s*資料備份、同步與推播/);
      assert.ok(await noHOverflow(p), `${width} ${hash} 不可橫向溢位`);
      // 設定列只有一列高（標題太長時截斷，不換行把內容往下推）
      assert.ok(await p.evaluate(() => $("#setNav").getBoundingClientRect().height < 64), `${width} 設定列不換行`);
      // 「其他設定」打開設定視窗
      await p.click("#setNavMore");
      assert.equal(await p.evaluate(() => $("#settingsDialog").open), true);
      await p.click('#settingsDialog [data-sp="x"]');
      await ctx.close(); assert.deepEqual(errs, []);
    }
  }
});

test("從資產進設定頁：左上「‹ 回」回原頁；不把設定頁記成上次的區；點主選單離開設定頁", async () => {
  const { ctx, p, errs } = await open(B, S.url, "index.html#asset/overview", { width: 390, touch: true });
  const f = await watchFrame(p);
  await f.waitForFunction(() => W.lt === "hold", null, { timeout: 10000 });
  const zone0 = await p.evaluate(() => localStorage.getItem("kline:nav:v1:zone"));
  await p.click("#settingsBtn");
  await p.click('#settingsDialog [data-setgo="settings/sync"]');
  await f.waitForFunction(() => W.lt === "tools" && W.tv === "sync", null, { timeout: 10000 });
  await p.waitForFunction(onSettings, null, { timeout: 10000 });
  assert.equal(await p.evaluate(() => localStorage.getItem("kline:nav:v1:zone")), zone0, "設定頁不寫入上次的區");
  await p.waitForFunction(() => !$("#navBackFab").hidden && /回資產/.test($("#navBackFab").textContent), null, { timeout: 5000 });
  await p.click("#navBackFab");
  await f.waitForFunction(() => W.lt === "hold", null, { timeout: 10000 });
  await p.waitForFunction(() => CUR_ZONE === "asset" && CUR_SUB === "overview" && $("#setNav").hidden && !$("#zoneNav").hidden, null, { timeout: 10000 });

  // 再進設定頁，改點主選單「看盤」：離開設定頁到看盤（不是被當成已在看盤而只回頂端）
  await p.click("#settingsBtn");
  await p.click('#settingsDialog [data-setgo="settings/sync"]');
  await p.waitForFunction(onSettings, null, { timeout: 10000 });
  await p.click("#tab-btn-watch");
  await p.waitForFunction(() => CUR_ZONE === "watch" && !location.hash.startsWith("#settings") && $("#setNav").hidden && !$("#zoneNav").hidden && $("#tab-btn-watch").getAttribute("aria-selected") === "true", null, { timeout: 10000 });
  await f.waitForFunction(() => W.tv !== "sync" || W.lt !== "tools", null, { timeout: 10000 });
  await ctx.close(); assert.deepEqual(errs, []);
});

test("舊偏好與釘選相容：nav:v1:watchTool=sync 開盯盤工具改開多圖且不改寫；舊釘選 watch/tools/sync 顯示新名稱並開設定頁", async () => {
  const { ctx, p, errs } = await open(B, S.url, "index.html#market/today", { width: 1280 });
  await p.evaluate(() => {
    localStorage.setItem("kline:nav:v1:watchTool", JSON.stringify("sync"));
    localStorage.setItem("kline:nav:v1:pins", JSON.stringify([{ r: "watch/tools/sync", t: "備份與推播" }]));
  });
  await p.goto(S.url + "/learner/index.html#watch/tools");
  const f = await watchFrame(p);
  await f.waitForFunction(() => W.lt === "tools" && W.tv === "multi", null, { timeout: 10000 });
  assert.deepEqual(await f.$$eval("#toolsSeg button", L => L.map(b => b.textContent.trim())), ["多圖並排", "筆記追蹤"]);
  assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem("kline:nav:v1:watchTool"))), "sync", "舊鍵只讀不改寫");
  assert.equal((await p.textContent('#pinBar [data-pin="watch/tools/sync"]')).trim(), "資料備份與雲端同步");
  await p.click('#pinBar [data-pin="watch/tools/sync"]');
  await p.waitForFunction(onSettings, null, { timeout: 10000 });
  await f.waitForFunction(() => W.tv === "sync", null, { timeout: 10000 });
  assert.equal(await p.getAttribute('#pinBar [data-pin="watch/tools/sync"]', "aria-current"), "page");
  // 瀏覽器上一頁回盯盤工具
  await p.goBack();
  await p.waitForFunction(() => location.hash === "#watch/tools" && $("#setNav").hidden, null, { timeout: 10000 });
  await f.waitForFunction(() => W.lt === "tools" && W.tv === "multi", null, { timeout: 10000 });
  await ctx.close(); assert.deepEqual(errs, []);
});

test("看盤內的入口（我的提醒「推播與同步設定」、交易紀錄說明）都指向設定頁；獨立看盤 PWA 仍在工具 → 備份同步", async () => {
  const { ctx, p, errs } = await open(B, S.url, "index.html#watch/monitor/alert", { width: 1280 });
  const f = await watchFrame(p);
  await f.waitForFunction(() => W.lt === "mon" && !!document.querySelector('#lx [data-tv="sync"]'), null, { timeout: 10000 });
  assert.match(await f.textContent("#wlNote"), /⚙ 設定 → 資料與同步/);
  await f.click('#lx [data-tv="sync"]');
  await p.waitForFunction(onSettings, null, { timeout: 10000 });
  await ctx.close(); assert.deepEqual(errs, []);

  const o = await open(B, S.url, "watch.html", { width: 390, touch: true });
  await o.p.click("#menuBtn"); await o.p.click('#sheet [data-m="sync"]');
  await o.p.waitForFunction(() => W.lt === "tools" && W.tv === "sync" && !!document.querySelector('#lx [data-sy="export"]'), null, { timeout: 10000 });
  assert.ok(await o.p.evaluate(() => [...document.querySelectorAll("#toolsSeg button")].some(b => b.dataset.tv === "sync")), "獨立版工具分頁保留備份同步");
  await o.ctx.close(); assert.deepEqual(o.errs, []);
});

test("未知設定子頁 #settings/xyz 不被吞成設定頁（Codex P3）；#settings 仍開設定頁", async () => {
  const { ctx, p, errs } = await open(B, S.url, "index.html#settings/xyz", { width: 1280 });
  await p.waitForFunction(() => !!location.hash && location.hash !== "#settings/xyz", null, { timeout: 10000 });
  assert.notEqual(await p.evaluate(() => location.hash), "#settings/sync");
  assert.equal(await p.evaluate(() => $("#setNav").hidden), true);
  await p.evaluate(() => { location.hash = "#settings"; });
  await p.waitForFunction(onSettings, null, { timeout: 10000 });
  await ctx.close(); assert.deepEqual(errs, []);
});
