// GitHub Pages 備援站（learner/datasrc.js、learner/backup.js）：本機用 ?backup=1 模擬備援站，390×844 與 1280×800
// 1. index、watch、savings 都能打開，提示條可見、390 寬最多 3 行、1280 寬 1 行，不蓋住底部固定的提示條與按鈕
// 2. 沒有任何對 /api/ 的網路請求；console.error 與 pageerror 為 0（含看盤頁切換 2 個分頁）
// 3. 「了解更多」與收合；收合在同一個分頁重新整理後保留
// 4. 離線重新整理可從 Service Worker 快取打開；載入後靜置 10 分鐘（假時鐘）除了 version.json 沒有新請求
// 5. 不帶 ?backup=1 沒有提示條
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, mock } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

async function openB(file, { width, height, sw = false, clock = false, backup = true } = {}) {
  const ctx = await B.newContext({ viewport: { width, height }, hasTouch: width < 500, isMobile: width < 500, serviceWorkers: sw ? "allow" : "block" });
  await ctx.addInitScript(() => { try { localStorage.setItem("kline:watch:onbOff", "true"); } catch {} });
  await mock(ctx);
  const reqs = [], errs = [], p = await ctx.newPage();
  ctx.on("request", r => reqs.push(r.url()));
  p.on("pageerror", e => errs.push(`pageerror ${e.message}`));
  // 測試一律離線（_harness.mjs 擋掉所有外部 https，例如 Google Fonts）：被擋的外部資源產生的 console 錯誤不算，其他都算
  p.on("console", m => { if (m.type() === "error" && !(/^Failed to load resource: net::ERR_FAILED$/.test(m.text()) && !m.location().url.startsWith(S.url))) errs.push(`console ${m.text()} ${m.location().url}`); });
  p.on("dialog", d => d.accept());
  if (clock) await p.clock.install({ time: new Date("2026-12-19T10:00:00+08:00") }); // 週六：不是盤中
  await p.goto(`${S.url}/learner/${file}${backup ? (file.includes("?") ? "&" : "?") + "backup=1" : ""}`);
  return { ctx, p, reqs, errs };
}
const apiReqs = reqs => reqs.filter(u => /^https?:\/\/[^/]+\/(?:[^/]+\/)?api\//.test(u));
// 行數：提示條那一列文字的 client rects 依高度分組
const lines = p => p.evaluate(() => { const row = document.querySelector("#klBackup .kb-row"), r = document.createRange(); r.selectNodeContents(row);
  const tops = []; for (const x of r.getClientRects()) if (x.width > 0 && !tops.some(t => Math.abs(t - x.top) < 8)) tops.push(x.top); return tops.length; });
// 底部固定（position: fixed／sticky 且貼在畫面下半部）的可見元素，和提示條是否重疊
const overlaps = p => p.evaluate(() => { const b = document.getElementById("klBackup").getBoundingClientRect(), out = [];
  for (const e of document.querySelectorAll("body *")) { if (e.closest("#klBackup")) continue; const s = getComputedStyle(e); if (!/fixed|sticky/.test(s.position) || s.display === "none" || s.visibility === "hidden") continue;
    const r = e.getBoundingClientRect(); if (!r.width || !r.height || r.top < innerHeight / 2) continue;
    if (r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top) out.push(e.id || e.className); }
  return out; });

for (const [width, height] of [[390, 844], [1280, 800]]) {
  for (const file of ["index.html", "watch.html", "savings.html"]) {
    test(`備援站 ${file} (${width}×${height})：能打開、提示條可見、行數、不蓋住底部元素、沒有 /api 請求、0 錯誤`, async () => {
      const { ctx, p, reqs, errs } = await openB(file, { width, height });
      const bar = p.locator("#klBackup");
      await bar.waitFor({ state: "visible" });
      await assert.doesNotReject(p.locator("#klBackup .kb-row").first().getByText("KLineLab 正式站暫時無法使用", { exact: false }).waitFor());
      assert.equal(await bar.getAttribute("role"), "status");
      await p.waitForTimeout(1200);
      if (file === "watch.html") for (const lt of ["mkt", "today"]) { await p.evaluate(lt => setLt(lt), lt); await p.waitForTimeout(800); }
      if (file === "index.html") { const f = p.frames().find(f => /watch\.html/.test(f.url())); if (f) assert.equal(await f.locator("#klBackup").count(), 0, "iframe 內不顯示提示條"); }
      const n = await lines(p);
      assert.ok(width < 500 ? n <= 3 : n === 1, `${width}px 提示條 ${n} 行`);
      assert.deepEqual(await overlaps(p), [], "提示條不和底部固定元素重疊");
      assert.ok((await p.evaluate(() => document.body.innerText.length)) > 200, "頁面不是空白");
      assert.deepEqual(apiReqs(reqs), [], "備援站不應送出 /api 請求");
      assert.deepEqual(errs, []);
      await ctx.close();
    });
  }
}

test("備援站：「了解更多」展開面板，收合後只剩小標籤，同一分頁重新整理後仍收合，再點展開", async () => {
  const { ctx, p, errs } = await openB("savings.html", { width: 390, height: 844 });
  await p.locator("#klBackup").waitFor();
  await p.getByRole("button", { name: "了解更多" }).click();
  await p.locator("#klBackupPanel").getByText("可能延遲一天以上，不是即時行情", { exact: false }).waitFor();
  await p.locator("#klBackupPanel").getByText("本機測試版", { exact: false }).waitFor();
  await p.locator("#klBackupPanel").getByText("不構成投資建議", { exact: false }).waitFor();
  await p.locator("#klBackup").getByRole("button", { name: "收合" }).click();
  await p.locator("#klBackup.kb-min").waitFor();
  assert.equal(await p.locator("#klBackupPanel").isVisible(), false);
  await p.reload();
  await p.locator("#klBackup.kb-min").waitFor();
  await p.locator("#klBackup").getByRole("button", { name: "備援站" }).click();
  await p.locator("#klBackup:not(.kb-min)").getByText("不提供即時報價", { exact: false }).waitFor();
  assert.deepEqual(errs, []);
  await ctx.close();
});

test("備援站：離線重新整理可從 Service Worker 快取打開，提示條仍在", async () => {
  const { ctx, p, errs } = await openB("watch.html", { width: 1280, height: 800, sw: true });
  await p.locator("#klBackup").waitFor();
  await p.evaluate(() => navigator.serviceWorker.ready);
  await p.reload(); await p.locator("#klBackup").waitFor(); await p.waitForTimeout(800); // 有 Service Worker 控制後再載一次，頁面與程式才進快取
  await ctx.setOffline(true);
  await p.reload();
  await p.locator("#klBackup").getByText("KLineLab 正式站暫時無法使用", { exact: false }).waitFor();
  assert.ok(await p.evaluate(() => !!navigator.serviceWorker.controller));
  assert.deepEqual(errs.filter(e => !/Failed to load resource|ERR_INTERNET_DISCONNECTED/.test(e)), []);
  await ctx.close();
});

test("備援站：載入後靜置 10 分鐘（假時鐘），除了 version.json 沒有新的請求", async () => {
  for (const file of ["index.html", "watch.html", "savings.html"]) {
    const { ctx, p, reqs, errs } = await openB(file, { width: 1280, height: 800, clock: true });
    await p.locator("#klBackup").waitFor();
    await p.clock.runFor(5000); await p.waitForTimeout(1500); // 開頁的載入跑完
    const before = reqs.length;
    for (let i = 0; i < 10; i++) { await p.clock.runFor(60_000); await p.waitForTimeout(100); }
    const extra = reqs.slice(before).filter(u => !/\/version\.json(\?|$)/.test(u));
    assert.deepEqual(extra, [], `${file} 靜置時多出請求`);
    assert.deepEqual(apiReqs(reqs), []);
    assert.deepEqual(errs, []);
    await ctx.close();
  }
});

test("正式行為不變：不帶 ?backup=1 沒有提示條", async () => {
  for (const file of ["index.html", "savings.html"]) {
    const { ctx, p } = await openB(file, { width: 1280, height: 800, backup: false });
    await p.waitForTimeout(1200);
    assert.equal(await p.locator("#klBackup").count(), 0, file);
    assert.equal(await p.evaluate(() => !!window.__klBackup), false);
    await ctx.close();
  }
});
