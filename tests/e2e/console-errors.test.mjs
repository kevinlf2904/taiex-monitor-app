// E2E 共用 harness 的 console 錯誤檢查本身的測試：
// 程式的 console.error（例如被 catch 後只寫 console.error 的 renderPollViews）要進 open() 回傳的 errs；瀏覽器自己的網路載入訊息不能進。
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, mock, isBrowserNetworkNoise, drainOwnConsoleErrors } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });
const ok = "Failed to load resource: net::ERR_FAILED", u = "http://localhost:3000/x.js", F = new Set([u]);

test("isBrowserNetworkNoise：三個條件（固定格式、行號 0、來源網址是失敗的請求）都成立才放行", () => {
  assert.equal(isBrowserNetworkNoise(ok, u, 0, F), true);
  assert.equal(isBrowserNetworkNoise("Failed to load resource: net::ERR_INTERNET_DISCONNECTED", u, 0, F), true);
  assert.equal(isBrowserNetworkNoise("Failed to load resource: the server responded with a status of 503 (Service Unavailable)", u, 0, F), true);
  assert.equal(isBrowserNetworkNoise("Failed to load resource: the server responded with a status of 404 (Not Found)", u, 0, F), true);
  assert.equal(isBrowserNetworkNoise(ok + "（renderPollViews 失敗）", u, 0, F), false, "整句多了字");
  assert.equal(isBrowserNetworkNoise("poll Error: " + ok, u, 0, F), false, "前面多了字");
  assert.equal(isBrowserNetworkNoise("Failed to load resource: the server responded with a status of 200 (OK)", u, 0, F), false, "非 4xx／5xx");
  assert.equal(isBrowserNetworkNoise(ok, u, 12, F), false, "有程式行號＝程式碼寫的");
  assert.equal(isBrowserNetworkNoise(ok, "http://localhost:3000/app.js", 0, F), false, "來源網址不是失敗的請求");
  assert.equal(isBrowserNetworkNoise(ok, "", 0, F), false);
  assert.equal(isBrowserNetworkNoise("TypeError: x is not a function", u, 0, F), false);
});

test("程式的 console.error 會進 errs", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 1180 });
  assert.deepEqual(errs, [], "開頁後本來沒有錯誤");
  await p.evaluate(() => console.error("程式壞掉了", new Error("boom")));
  await p.waitForTimeout(100); await ctx.close();
  assert.equal(errs.length, 1); assert.match(errs[0], /console\.error: 程式壞掉了/);
});

test("瀏覽器自己的網路載入訊息（外部請求被擋、本機 404／5xx、離線）不進 errs", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 1180 });
  await ctx.route("**/learner/_srv503.png", r => r.fulfill({ status: 503, body: "x" }));
  const img = src => p.evaluate(src => new Promise(r => { const i = new Image(); i.onerror = i.onload = r; i.src = src; }), src);
  await img("https://example.com/blocked.png"); await img(S.url + "/learner/_missing404.png"); await img(S.url + "/learner/_srv503.png");
  await ctx.setOffline(true); await img(S.url + "/learner/_offline.png"); await ctx.setOffline(false);
  await p.waitForTimeout(300); await ctx.close();
  assert.deepEqual(errs, []);
});

test("程式寫的錯誤即使文字跟網路載入失敗一模一樣，仍會進 errs（頁面程式、script 檔都一樣）", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 1180 });
  await ctx.route("**/learner/_fake.js", r => r.fulfill({ contentType: "text/javascript", body: "\n\nconsole.error('Failed to load resource: net::ERR_FAILED');" }));
  await p.evaluate(() => { console.error("Failed to load resource: net::ERR_FAILED"); console.error("poll", new Error("Failed to load resource: net::ERR_FAILED")); });
  await p.evaluate(() => new Promise(r => { const e = document.createElement("script"); e.src = "/learner/_fake.js"; e.onload = r; document.head.append(e); }));
  await p.waitForTimeout(100); await ctx.close();
  assert.equal(errs.length, 3, errs.join("\n"));
});

// 用攔截回應在執行時讓 renderPollViews 的 try 一開始就丟錯（不改 learner/watch.html）；錯誤被函式內的 catch 吃掉、只剩 console.error
export async function injectPollViewsThrow(ctx) {
  await ctx.route("**/learner/watch.html*", async r => {
    const res = await r.fetch(), body = await res.text(), anchor = "W.ticking = true;\n  try {\n    renderTop();";
    if (!body.replace(/\r\n/g, "\n").includes(anchor)) throw new Error("找不到 renderPollViews 的注入位置，watch.html 改版了，請更新這個測試");
    await r.fulfill({ response: res, body: body.replace(/\r\n/g, "\n").replace(anchor, 'W.ticking = true;\n  try {\n    throw new Error("injected-renderPollViews");\n    renderTop();') });
  });
}
test("端到端：renderPollViews 被 catch 的錯誤（只寫 console.error）會讓 errs 非空", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 1180 });
  assert.deepEqual(errs, [], "未注入時乾淨");
  await injectPollViewsThrow(ctx); await p.reload(); await p.waitForTimeout(600);
  await p.waitForFunction(() => !Chart.busy()); await p.evaluate(() => renderPollViews("e2e")); await p.waitForTimeout(100); await ctx.close();
  assert.ok(errs.some(e => /console\.error: e2e Error: injected-renderPollViews/.test(e)), errs.join("\n") || "errs 是空的");
});

// 測試自己 newContext＋mock(ctx) 建頁面（不經 open()，例如 cpu-polling、cpu-idle-gate）：context 層級收集，測試結束時（afterEach）判定
test("自建 context（mock(ctx)）：程式 console.error 與注入的 renderPollViews 錯誤都被收到；瀏覽器網路訊息不收", async () => {
  drainOwnConsoleErrors();
  const ctx = await B.newContext({ serviceWorkers: "block" }); await mock(ctx);
  const p = await ctx.newPage(); await injectPollViewsThrow(ctx);
  await p.goto(`${S.url}/learner/watch.html`); await p.waitForTimeout(500);
  await ctx.route("**/learner/_own503.png", r => r.fulfill({ status: 503, body: "x" }));
  await p.evaluate(() => new Promise(r => { const i = new Image(); i.onerror = i.onload = r; i.src = "/learner/_own503.png"; }));
  await p.waitForFunction(() => !Chart.busy()); await p.evaluate(() => { renderPollViews("own"); console.error("自建頁面的程式錯誤"); }); await p.waitForTimeout(100);
  const got = drainOwnConsoleErrors(); await ctx.close();
  assert.equal(got.filter(e => /503/.test(e)).length, 0, got.join("\n"));
  assert.ok(got.some(e => /console\.error: own Error: injected-renderPollViews/.test(e)), got.join("\n") || "沒有收到");
  assert.ok(got.some(e => /自建頁面的程式錯誤/.test(e)), got.join("\n"));
});
