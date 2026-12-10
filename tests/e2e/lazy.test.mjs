// 分頁用到才載入的程式：還沒載好就打開財報、大盤的上市／櫃買／官方公告、工具官方資料、選股條件組合、庫存總經敏感度，都會先顯示「載入中」再畫出來，不會出錯
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

for (const width of [390, 1280]) test(`分頁程式延後載入：打開就自動載、不出錯 ${width}`, async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width, touch: width < 500, lazy: false });
  const loaded = () => p.evaluate(() => [...document.scripts].map(s => (s.getAttribute("src") || "").split("?")[0]).filter(Boolean));
  assert.ok(!(await loaded()).includes("earn.js"), "一打開不載財報的程式");
  const steps = [["earn", () => { setLt("earn"); }, () => typeof ER === "function" && !/載入中/.test($("#lx").textContent)],
    ["mkx", () => { W.mkReg = "off"; setLt("mkt"); }, () => typeof renderOff === "function" && !/載入中/.test($("#lx").textContent)],
    ["oapi", () => { W.tv = "oapi"; setLt("tools"); }, () => typeof oaToolsBody === "function"]];
  for (const [g, go, done] of steps) {
    await p.evaluate(go); await p.waitForFunction(done, null, { timeout: 15000 });
    assert.ok(await p.evaluate(g => lazyOk(g), g), `${g} 載好了`);
  }
  assert.ok((await loaded()).filter(f => f === "earn.js").length === 1, "同一個檔只載一次");
  assert.ok(await noHOverflow(p));
  await ctx.close(); assert.deepEqual(errs, []);
});

test("分頁程式延後載入：網址直接開財報（#earnings/eps）、事件提醒在背景用到財報資料", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html#earnings/eps", { width: 1280, lazy: false });
  await p.waitForFunction(() => typeof ER === "function" && W.lt === "earn" && !/載入中/.test($("#lx").textContent), null, { timeout: 15000 });
  await p.evaluate(() => evData().catch(() => null));
  await ctx.close(); assert.deepEqual(errs, []);
});

// #465：財報模組還沒載好就切到個股「財務」分頁，同業 PK 不能呼叫 ER()（ER is not defined）。
// 把財報的程式擋住，等財務分頁（含同業 PK 的載入中）畫出來後才放行，確定畫面時財報模組一定還沒載好
for (const width of [390, 1280]) test(`個股財務分頁：財報模組還沒載好時不出錯（#465）${width}`, async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width, touch: width < 500, lazy: false });
  let go; const gate = new Promise(r => { go = r; });
  await ctx.route(/\/learner\/(earn|earnx|earnplus|finrep|fundx)\.js/, async r => { await gate; await r.continue(); });
  // 個股基本資料給最少的假資料（預設 mock 回錯誤時財務分頁不會畫到同業 PK）
  await ctx.route("**/api/stockinfo**", r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, per: [], revenue: [], fin: [], source: "測試" }) }));
  assert.equal(await p.evaluate(() => lazyOk("earn")), false, "一開始財報模組還沒載");
  await p.evaluate(() => { select("2317"); setDtab("fin"); });
  await p.waitForFunction(() => !!document.querySelector("#fundTbl .pkbox"), null, { timeout: 15000 });
  assert.equal(await p.evaluate(() => typeof ER), "undefined", "同業 PK 畫出來時財報模組確實還沒載好");
  go();
  await p.waitForFunction(() => lazyOk("earn"), null, { timeout: 15000 });
  await p.waitForTimeout(500);
  await ctx.close(); assert.deepEqual(errs, []);
});
