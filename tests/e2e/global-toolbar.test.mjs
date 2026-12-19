// IA-B Phase 1：全域工具列（搜尋、大盤指數入口、統一設定 <dialog>、平板 768/834 黏性列、6 斷點無水平溢位與焦點回歸）
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, watchFrame, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

test("大盤指數入口 #mktChip 點擊進入看盤頁加權指數（T00），不再誤跳 AI 截圖診斷", async () => {
  const { ctx, p, errs } = await open(B, S.url, "index.html#learn", { width: 1280 });
  await p.waitForSelector("#mktChip:not([hidden])", { timeout: 10000 });
  await p.click("#mktChip");
  const f = await watchFrame(p);
  await p.waitForFunction(() => document.getElementById("tab-btn-watch")?.getAttribute("aria-selected") === "true", null, { timeout: 10000 });
  assert.equal(await p.evaluate(() => $("#view-shot").hidden), true, "不可跳入 AI 截圖診斷");
  await f.waitForFunction(() => typeof W !== "undefined" && W.sel === "T00", null, { timeout: 10000 });
  assert.equal(await f.evaluate(() => W.sel), "T00");
  await ctx.close(); assert.deepEqual(errs, []);
});

test("統一設定 <dialog>：主題、字體、大按鈕、版面風格即套用且跨 iframe 同步，Esc 關閉後焦點回 #settingsBtn", async () => {
  const { ctx, p, errs } = await open(B, S.url, "index.html#watch", { width: 1280 });
  const f = await watchFrame(p);
  assert.equal(await p.evaluate(() => $("#progChip").hidden), true, "非學堂區塊不顯示課堂進度");
  await p.focus("#settingsBtn");
  await p.click("#settingsBtn");
  assert.equal(await p.evaluate(() => $("#settingsDialog").open), true, "原生 dialog 以 modal 開啟");
  assert.equal(await p.evaluate(() => $("#settingsDialog").getAttribute("closedby")), "any", "支援 closedby=any");

  // 切換淺色主題與宋體字型，確認本頁與看盤 iframe 同步
  await p.click('#settingsDialog [data-spt="light"]');
  await p.click('#settingsDialog [data-spf="song"]');
  await p.click('#settingsDialog [data-sps="blue"]');
  await p.waitForFunction(() => document.documentElement.dataset.theme === "light" && document.documentElement.dataset.font === "song" && document.documentElement.dataset.style === "blue");
  await f.waitForFunction(() => document.documentElement.dataset.theme === "light" && document.documentElement.dataset.font === "song" && document.documentElement.dataset.style === "blue");
  assert.equal(await p.evaluate(() => store.get("theme")), "light");
  assert.equal(await p.evaluate(() => store.get("font")), "song");
  assert.equal(await p.evaluate(() => store.get("style")), "blue");

  // 設定視窗開啟時按 / 不應觸發全域搜尋
  await p.keyboard.press("/");
  assert.equal(await p.evaluate(() => $("#settingsDialog").open), true, "按 / 不應關閉設定視窗");
  assert.equal(await p.evaluate(() => $("#gsDlg").open), false, "設定視窗開啟時 / 不應打開外層全域搜尋");
  assert.equal(await f.evaluate(() => $("#gsearch").hidden), true, "設定視窗開啟時 / 不應打開看盤搜尋");

  // 鍵盤 Esc 關閉後焦點回歸觸發鈕 #settingsBtn
  await p.keyboard.press("Escape");
  assert.equal(await p.evaluate(() => $("#settingsDialog").open), false, "Esc 關閉設定視窗");
  assert.equal(await p.evaluate(() => document.activeElement?.id), "settingsBtn", "關閉後焦點回到 #settingsBtn");

  // 輕點背景遮罩可關閉設定視窗（closedby="any"）
  await p.click("#settingsBtn");
  assert.equal(await p.evaluate(() => $("#settingsDialog").open), true);
  await p.mouse.click(8, 8);
  assert.equal(await p.evaluate(() => $("#settingsDialog").open), false, "輕點背景可關閉設定視窗");

  // 透過設定進入設定頁（備份同步與推播，#471 E3）
  await p.click("#settingsBtn");
  await p.click('#settingsDialog [data-setgo="settings/sync"]');
  assert.equal(await p.evaluate(() => $("#settingsDialog").open), false);
  await f.waitForFunction(() => W.lt === "tools" && W.tv === "sync", null, { timeout: 10000 });
  assert.deepEqual(await f.evaluate(() => [W.lt, W.tv]), ["tools", "sync"]);

  // 切回 K線學堂時 #progChip 正常顯示
  await p.click("#tab-btn-school");
  assert.equal(await p.evaluate(() => $("#progChip").hidden), false, "進入 K線學堂才顯示課堂進度");
  await ctx.close(); assert.deepEqual(errs, []);
});

test("6 斷點（375/390/430/768/834/1280）：#intel 與 #learn 全域工具列無溢位，平板／桌面維持單列 sticky", async () => {
  for (const hash of ["intel", "learn"]) {
    for (const width of [375, 390, 430, 768, 834, 1280]) {
      const touch = width < 700;
      const { ctx, p, errs } = await open(B, S.url, `index.html#${hash}`, { width, touch });
      await p.waitForSelector("#mktChip:not([hidden])", { timeout: 10000 });
      assert.ok(await noHOverflow(p), `#${hash} 寬度 ${width} 不可橫向溢位`);
      const pos = await p.evaluate(() => getComputedStyle(document.querySelector("header.top")).position);
      if (width >= 641) assert.equal(pos, "sticky", `#${hash} 平板／桌面 ${width}px 頂部列須維持 sticky`);
      else assert.equal(pos, "static", `#${hash} 手機 ${width}px 頂部列為 static（主選單已置底）`);
      const m = await p.evaluate(() => {
        const top = document.querySelector("header.top")?.getBoundingClientRect();
        const b = document.querySelector(".brand .bl-t b")?.getBoundingClientRect();
        const g = document.querySelector("#gsTop")?.getBoundingClientRect();
        return { topH: Math.round(top?.height || 0), overlap: !b || !g ? false : b.right > g.left + 1 };
      });
      assert.equal(m.overlap, false, `#${hash} 寬度 ${width} 品牌字標與搜尋鈕不可重疊`);
      if (width >= 768) assert.ok(m.topH <= 64, `#${hash} ${width}px 頂部列須維持單列緊湊（目前 ${m.topH}px）`);
      await ctx.close(); assert.deepEqual(errs, []);
    }
  }
});
