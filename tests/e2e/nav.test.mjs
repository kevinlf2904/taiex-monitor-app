// 頂部導覽：情報局／看盤／K線學堂／存股；情報局與看盤共用看盤 iframe（mode 切換）；社群貼文用的網址路由
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });
const frame = async p => { for (let i = 0; i < 50; i++) { const f = p.frames().find(f => /watch\.html/.test(f.url())); if (f) { try { if (await f.evaluate(() => typeof W !== "undefined" && typeof applyRoute === "function")) return f; } catch {} } await p.waitForTimeout(200); } throw new Error("沒有看盤 iframe"); };

test("頂部固定五區：市場、看盤、研究、資產、學堂；學堂的課程與練習在次導覽", async () => {
  for (const width of [390, 1280]) {
    const { ctx, p, errs } = await open(B, S.url, "index.html", { width, touch: width < 500 });
    assert.equal((await p.evaluate(() => $(".tabs").innerText)).replace(/\s+/g, " ").trim(), "市場 自選 研究 資產 學堂");
    await p.click("#tab-btn-school"); assert.ok(await p.evaluate(() => !$("#schoolNav").hidden));
    assert.match(await p.evaluate(() => $("#schoolNav").innerText), /課程[\s\S]*圖表實驗室[\s\S]*AI 截圖診斷[\s\S]*實戰練習/);
    await p.click('#schoolNav [data-tab="practice"]'); assert.ok(await p.evaluate(() => !$("#practiceNav").hidden && !$("#view-challenge").hidden));
    await p.click('#practiceNav [data-tab="quiz"]'); assert.ok(await p.evaluate(() => !$("#view-quiz").hidden && $("#tab-btn-school").getAttribute("aria-selected") === "true" && $("#tab-btn-practice").getAttribute("aria-selected") === "true"));
    await p.click("#tab-btn-asset"); await p.click('#zoneNav [data-zsub="savings"]'); assert.ok(await p.evaluate(() => !$("#view-savings").hidden && $("#practiceNav").hidden));
    await p.click("#tab-btn-school"); assert.ok(await p.evaluate(() => !$("#view-quiz").hidden && !$("#practiceNav").hidden), "回到學堂時打開上次的子頁");
    assert.ok(await p.evaluate(() => $("#socialBtn").hidden), "社群帳號還沒開，按鈕先藏著");
    assert.ok(await noHOverflow(p), "橫向溢出");
    await ctx.close(); assert.deepEqual(errs, []);
  }
});

test("五區分類與舊網址路由相容：#radar/matrix 落市場、看盤不重複研究頁、內層跨區同步外層五區高亮", async () => {
  const { ctx, p, errs } = await open(B, S.url, "index.html#radar/matrix", { width: 1280 });
  let f = await frame(p);
  assert.equal(await p.evaluate(() => $("#tab-btn-market").getAttribute("aria-selected")), "true");
  await p.waitForTimeout(300);
  assert.deepEqual(await f.evaluate(() => [W.lt, W.mf.view]), ["money", "bubble"]);
  assert.equal((await p.evaluate(() => $("#zoneNav").innerText)).replace(/\s+/g, " ").trim(), "今日市場 台股大盤 市場排行 國際總經 資金籌碼 官方公告");
  // 切到看盤：同一個 iframe 換成看盤的分頁組，不重複研究／市場頁
  await p.click("#tab-btn-watch"); await p.waitForTimeout(300);
  assert.equal((await p.evaluate(() => $("#zoneNav").innerText)).replace(/\s+/g, " ").trim(), "自選清單 監控與提醒 ETF 盯盤工具");
  assert.ok(!["money", "earn", "ind", "pod", "cong"].includes(await f.evaluate(() => W.lt)));
  // 看盤裡的連結跳到研究分頁（大戶國會）：外層自動切到研究區
  await f.evaluate(() => setLt("cong")); await p.waitForTimeout(300);
  assert.equal(await p.evaluate(() => $("#tab-btn-research").getAttribute("aria-selected")), "true");
  // 其他舊路由相容
  for (const [r, want] of [["congress/13f", ["cong", "f13"]], ["congress/tw", ["cong", "tw"]], ["supply/diagrams", ["ind", "gallery"]], ["podcast", ["pod", "home"]]]) {
    await p.evaluate(r => { location.hash = r; switchTab(r); }, r); await p.waitForTimeout(400);
    assert.deepEqual(await f.evaluate(() => [W.lt, W.lt === "cong" ? W.cv : W.lt === "ind" ? W.indS.view : POD.view]), want, r);
  }
  await p.waitForTimeout(300); assert.equal(await p.evaluate(() => location.hash), "#podcast/latest");
  await ctx.close(); assert.deepEqual(errs, []);
});

test("watch.html 單獨打開也吃路由；?debug=1 才顯示資料來源狀態", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html#congress/insider", { width: 390, touch: true });
  await p.waitForTimeout(500);
  assert.deepEqual(await p.evaluate(() => [W.lt, W.cv]), ["cong", "ins"]);
  assert.equal(await p.evaluate(() => routeOf()), "congress/insider");
  assert.ok(await p.evaluate(() => DEBUG), "本機開發環境算 debug");
  assert.equal(await p.evaluate(() => { document.documentElement.removeAttribute("data-debug"); return getComputedStyle(document.querySelector(".st-link")).display; }), "none");
  await ctx.close(); assert.deepEqual(errs, []);
});
