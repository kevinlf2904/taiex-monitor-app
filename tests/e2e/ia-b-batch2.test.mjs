// IA-B 1.1 第 2 批（#457）：B-03 設定分區、B-04 搜尋／指數不換區＋回原處、B-05 功能／課程搜尋、B-18 換頁收起搜尋
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, watchFrame, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

test("B-03：設定分成資料與同步／通知／安裝，提醒直達監控與提醒的我的提醒", async () => {
  const { ctx, p, errs } = await open(B, S.url, "index.html#research/screen", { width: 1280 });
  const f = await watchFrame(p);
  await p.click("#settingsBtn");
  const heads = await p.evaluate(() => [...$("#settingsDialog").querySelectorAll("h3, legend, .set-h")].map(x => x.textContent.trim()).join("|"));
  for (const h of ["資料與同步", "通知", "安裝"]) assert.ok(heads.includes(h), `設定要有「${h}」區（目前：${heads}）`);
  await p.click('#settingsDialog [data-setgo="watch/monitor/alert"]');
  await f.waitForFunction(() => W.lt === "mon" && W.monPane === "alert", null, { timeout: 10000 });
  await p.waitForFunction(() => CUR_ZONE === "watch" && CUR_SUB === "monitor", null, { timeout: 10000 });
  // 返回鈕帶出原處：回研究
  await p.waitForFunction(() => !$("#navBackFab").hidden && /回研究/.test($("#navBackFab").textContent), null, { timeout: 5000 });
  await p.click("#navBackFab");
  await p.waitForFunction(() => CUR_ZONE === "research" && CUR_SUB === "screen", null, { timeout: 10000 });
  await ctx.close(); assert.deepEqual(errs, []);
});

test("B-04：研究區點指數入口原地打開加權，不換區；從學堂搜尋則有「回學堂」", async () => {
  const { ctx, p, errs } = await open(B, S.url, "index.html#research/screen", { width: 1280 });
  const f = await watchFrame(p);
  await f.waitForFunction(() => W.lt === "screen", null, { timeout: 10000 });
  await p.waitForSelector("#mktChip:not([hidden])", { timeout: 10000 });
  await p.click("#mktChip");
  await f.waitForFunction(() => W.sel === "T00", null, { timeout: 10000 });
  assert.equal(await p.evaluate(() => CUR_ZONE), "research", "看盤 iframe 顯示中時，指數入口不應切區");
  await ctx.close(); assert.deepEqual(errs, []);

  const o = await open(B, S.url, "index.html#learn", { width: 390, touch: true });
  await o.p.click("#gsTop");
  await o.p.waitForFunction(() => $("#gsDlg")?.open === true, null, { timeout: 5000 });
  assert.equal(await o.p.evaluate(() => [CUR_ZONE, $("#watchFrame")?.getAttribute("src") || ""]).then(x => x.join("|")), "school|", "從學堂開搜尋時停留原頁、不載入 watchFrame");
  await o.p.fill("#gsDlgInput", "2330");
  await o.p.waitForSelector('#gsDlgList [data-gs="2330"]', { timeout: 5000 });
  await o.p.click('#gsDlgList [data-gs="2330"]');
  const g = await watchFrame(o.p);
  await g.waitForFunction(() => W.sel === "2330", null, { timeout: 10000 });
  await o.p.waitForFunction(() => !$("#navBackFab").hidden && /回學堂/.test($("#navBackFab").textContent), null, { timeout: 5000 });
  await o.p.click("#navBackFab");
  await o.p.waitForFunction(() => CUR_ZONE === "school" && CUR_SUB === "learn", null, { timeout: 10000 });
  assert.ok(await noHOverflow(o.p));
  await o.ctx.close(); assert.deepEqual(o.errs, []);
});

test("B-05：搜尋可找功能與課程，點了直接前往；B-18：切換分區時搜尋面板收起", async () => {
  const { ctx, p, errs } = await open(B, S.url, "index.html#watch/list", { width: 1280 });
  const f = await watchFrame(p);
  await f.waitForFunction(() => Array.isArray(W.iaIdx) && W.iaIdx.length > 20, null, { timeout: 10000 });
  await p.click("#gsTop");
  await p.waitForFunction(() => $("#gsDlg")?.open === true, null, { timeout: 5000 });
  await p.fill("#gsDlgInput", "法人");
  await p.waitForSelector('#gsDlgList [data-gsnav="market/flow"]', { timeout: 5000 });
  assert.ok(await p.evaluate(() => [...$("#gsDlgList").querySelectorAll(".gs-sec")].some(x => x.textContent === "功能")));
  await p.click('#gsDlgList [data-gsnav="market/flow"]');
  await p.waitForFunction(() => CUR_ZONE === "market" && CUR_SUB === "flow" && !$("#gsDlg").open, null, { timeout: 10000 });
  await f.waitForFunction(() => $("#gsearch").hidden && W.lt === "money", null, { timeout: 10000 });

  // ChatGPT 驗收情境（#457）：指定功能都要搜得到（外層與內層 KLGsCore 一致）
  for (const [q, r] of [["融資維持率", "asset/risk/margin"], ["報稅", "asset/dividend/tax"], ["備份同步", "settings/sync"], ["OpenAPI", "market/official/oapi"], ["圖表實驗室", "lab"], ["退休", "asset/savings"], ["13F", "research/congress"], ["備份", "settings/sync"], ["提醒", "watch/monitor/alert"], ["回測", "lab"], ["ETF", "watch/etf"], ["AI 截圖", "shot"], ["看盤", "watch/list"], ["自選清單", "watch/list"]]) {
    assert.ok(await p.evaluate(([q, r]) => KLGsCore.gsNavHits(q, iaIndex()).some(x => x.r === r), [q, r]), `外層搜尋「${q}」要找到 ${r}`);
    assert.ok(await f.evaluate(([q, r]) => gsNavHits(q).some(x => x.r === r), [q, r]), `內層搜尋「${q}」要找到 ${r}`);
  }
  // 課程：輸入「蠟燭」找到第一課，按 Enter 以鍵盤選取（先往下移到課程那一筆）
  await p.click("#gsTop");
  await p.waitForFunction(() => $("#gsDlg")?.open === true, null, { timeout: 5000 });
  await p.fill("#gsDlgInput", "蠟燭");
  await p.waitForSelector('#gsDlgList [data-gsles="kline"]', { timeout: 5000 });
  const k = await p.evaluate(() => [...$("#gsDlgList").querySelectorAll("[data-gs]")].findIndex(b => b.dataset.gsles === "kline"));
  for (let i = 0; i < k; i++) await p.press("#gsDlgInput", "ArrowDown");
  await p.press("#gsDlgInput", "Enter");
  await p.waitForFunction(() => CUR_ZONE === "school" && CUR_SUB === "learn" && LESSONS[lessonIdx].id === "kline" && !$("#gsDlg").open, null, { timeout: 10000 });

  // B-18：搜尋開著時從外層切到其他區，外層 #gsDlg 與內層 #gsearch 都要收起
  await p.click("#tab-btn-watch");
  await p.click("#gsTop");
  await p.waitForFunction(() => $("#gsDlg")?.open === true, null, { timeout: 5000 });
  await p.evaluate(() => goTab("research"));
  await p.waitForFunction(() => !$("#gsDlg").open && CUR_ZONE === "research", null, { timeout: 10000 });
  await f.waitForFunction(() => W.lt === "screen", null, { timeout: 10000 });

  // 內層「＋加入自選」面板開著時，切外層主分頁也要收起
  await p.click("#tab-btn-watch");
  await f.waitForFunction(() => W.lt === "watch", null, { timeout: 10000 });
  await f.evaluate(() => gsOpen("", true));
  await f.waitForFunction(() => !$("#gsearch").hidden, null, { timeout: 5000 });
  await p.click("#tab-btn-research");
  await f.waitForFunction(() => $("#gsearch").hidden && W.lt === "screen", null, { timeout: 10000 });
  await ctx.close(); assert.deepEqual(errs, []);
});

test("Antigravity #459 審查：看盤區子頁從設定進備份同步也有「‹ 回」；搜尋開著時點加權膠囊會收起搜尋", async () => {
  for (const [route, zone, sub, label] of [["market/rank", "market", "rank", "市場"], ["watch/etf", "watch", "etf", "ETF"], ["watch/list", "watch", "list", "清單"]]) {
    const { ctx, p, errs } = await open(B, S.url, "index.html#" + route, { width: 390, touch: true });
    const f = await watchFrame(p);
    await p.click("#settingsBtn");
    await p.click('#settingsDialog [data-setgo="settings/sync"]');
    await f.waitForFunction(() => W.lt === "tools" && W.tv === "sync", null, { timeout: 10000 });
    await p.waitForFunction(l => !$("#navBackFab").hidden && $("#navBackFab").textContent.includes("回" + l), label, { timeout: 5000 });
    await p.click("#navBackFab");
    await p.waitForFunction(([z, s]) => CUR_ZONE === z && CUR_SUB === s, [zone, sub], { timeout: 10000 });
    await ctx.close(); assert.deepEqual(errs, []);
  }
  // 從盯盤工具進設定頁也要能回盯盤工具（#471 E3：備份同步已不是盯盤工具的分頁）
  const o = await open(B, S.url, "index.html#watch/tools", { width: 1280 });
  const g = await watchFrame(o.p);
  await g.waitForFunction(() => W.lt === "tools" && W.tv === "multi", null, { timeout: 10000 });
  await o.p.click("#settingsBtn");
  await o.p.click('#settingsDialog [data-setgo="settings/sync"]');
  await g.waitForFunction(() => W.tv === "sync", null, { timeout: 10000 });
  await o.p.waitForFunction(() => !$("#navBackFab").hidden && $("#navBackFab").textContent.includes("回盯盤工具"), null, { timeout: 5000 });
  await o.p.click("#navBackFab");
  await g.waitForFunction(() => W.lt === "tools" && W.tv === "multi", null, { timeout: 10000 });
  await o.ctx.close(); assert.deepEqual(o.errs, []);

  // 搜尋面板開著 → 關閉外層搜尋或內層搜尋開著時點頂部加權膠囊：打開加權，搜尋收起
  const { ctx, p, errs } = await open(B, S.url, "index.html#watch/list", { width: 1280 });
  const f = await watchFrame(p);
  await p.waitForSelector("#mktChip:not([hidden])", { timeout: 10000 });
  await f.evaluate(() => gsOpen("", true));
  await f.waitForFunction(() => !$("#gsearch").hidden, null, { timeout: 5000 });
  await p.click("#mktChip");
  await f.waitForFunction(() => W.sel === "T00" && $("#gsearch").hidden, null, { timeout: 10000 });
  await ctx.close(); assert.deepEqual(errs, []);
});
