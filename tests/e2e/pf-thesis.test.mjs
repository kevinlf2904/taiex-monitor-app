// 投資組合「論點」分頁：持股的近期事件（除權息、法說會、美股財報、論點檢視；只列持股）、寫論點、加檢視紀錄（狀態、下次檢視日）、
// 過期的檢視排最前面、存檔前檢查、備份匯入時用論點模組檢查；手機與桌面不溢出。全部固定假資料（行事曆、美股財報都用 mock）
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });
const TX = [{ id: "a", v: 1, date: "2026-01-05", type: "buy", symbol: "2330", market: "tw", currency: "TWD", shares: 1000, price: 900, fee: 0, tax: 0 },
  { id: "b", v: 1, date: "2026-01-06", type: "buy", symbol: "NVDA", market: "us", currency: "USD", shares: 10, price: 100, fee: 0, tax: 0 }];
const day = n => new Date(Date.now() + 8 * 3600e3 + n * 864e5).toISOString().slice(0, 10); // 台北日期往後 n 天
async function page(width) {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width, touch: width < 500 });
  await ctx.route("**/api/calendar**", r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, rows: [{ date: day(12), code: "2330", name: "台積電", kind: "除息", cash: 5 }, { date: day(5), code: "9999", kind: "除息" }], conf: [{ date: day(7), code: "2330", time: "14:00", place: "台北" }], hol: [] }) }));
  await ctx.route("**/data/us-earn.json*", r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, at: new Date().toISOString(), rows: [[day(10), "NVDA", "NVIDIA", 4000, null, 1.2, null, "盤後", "Q3"], [day(10), "AAPL", "Apple", 3000, null, 2, null, "盤後", "Q4"]] }) }));
  await ctx.route("**/api/oapi?earn=1*", r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, ym: "11510", yq: "115Q3", rows: [["2330", "台積電", "半導體業", "上市", 3000, -5.2, 12.34, 30, 15.2, 8000, 3000, 59.14, 49.5, 43.1], ["2454", "聯發科", "半導體業", "上市", 500, 1, -8, 2, 20, 1500, 300, 48, 20, 18],
    ["2303", "聯電", "半導體業", "上市", 200, 1, 1, 1, 1, 600, 100, 30, 20, 15], ["3711", "日月光", "半導體業", "上市", 500, 1, 1, 1, 2, 1500, 200, 16, 8, 6], ["2317", "鴻海", "其他電子業", "上市", 6000, 1, 1, 1, 3, 1e4, 400, 6, 3, 2]] }) }));
  await ctx.route("**/api/screen?bw=1*", r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, rows: { 2330: [20, 5, 2.1], 2454: [18, 4, 3], 2303: [12, 1.5, 5], 3711: [25, 3, 2], 2317: [99, 1, 1] } }) }));
  await ctx.route("**/api/stockinfo?code=2330*", r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, code: "2330", per: Array.from({ length: 100 }, (_, i) => ({ d: `2026-0${1 + Math.floor(i / 30)}-${String(1 + i % 28).padStart(2, "0")}`, pe: +(10 + i * 0.1).toFixed(1) })), revenue: [], fin: [], inst: [], margin: [], short: [] }) }));
  await p.evaluate(tx => { localStorage.removeItem("kline:pf:thesis:v1"); W.cal = null; W.thD = null; /* 開頁時大盤可能已經用預設的假資料載入過行事曆 */ store.set("pf:v1", { v: 1, method: "avg", transactions: tx, at: "x" }); W.lg = { view: "thesis" }; W.holdView = "tx"; setLt("hold"); }, TX);
  await p.waitForSelector("#lx .thev, #lx .thsum", { timeout: 30000 });
  await p.waitForFunction(() => /近期事件/.test($("#lx").innerText) && !/載入持股的除權息/.test($("#lx").innerText), null, { timeout: 30000 });
  return { ctx, p, errs };
}
const lx = p => p.evaluate(() => $("#lx").innerText);

for (const width of [390, 1280]) test(`論點分頁 ${width}：近期事件、寫論點、檢視紀錄、過期排前面`, async () => {
  const { ctx, p, errs } = await page(width);
  let t = await lx(p);
  assert.match(t, /已寫論點\s*0\/2/);
  // 逐筆比對事件（不能只找字：底下的說明也有「除權息」「法說會」這些字）
  const ev = await p.evaluate(() => [...document.querySelectorAll("#lx .thev li")].map(li => [li.querySelector(".thd").innerText, li.querySelector(".linkbtn").dataset.sel, li.querySelector(".thk").innerText]));
  assert.deepEqual(ev, [[day(7).slice(5), "2330", "法說會"], [day(10).slice(5), "NVDA", "財報（美股）"], [day(12).slice(5), "2330", "除權息"]]);
  assert.ok(await p.evaluate(() => [...document.querySelectorAll("#lx .thev .thd")].every(e => e.getBoundingClientRect().height < 30)), "日期一行");
  assert.doesNotMatch(t, /9999|Apple|AAPL/, "只列持股");
  assert.ok(await p.evaluate(w => document.documentElement.scrollWidth <= w + 1, width), "沒有水平溢出");
  // 寫 2330 的論點
  await p.click('[data-th=edit][data-c="2330"]'); await p.waitForSelector("#thForm");
  await p.fill("#thForm [name=reason]", "先進製程領先、AI 需求"); await p.fill("#thForm [name=watch]", "毛利率\n\n海外廠進度"); await p.fill("#thForm [name=kill]", "毛利率連兩季低於 50%");
  await p.click("#thForm button[type=submit]"); await p.waitForFunction(() => !document.querySelector("#thForm"), null, { timeout: 10000 });
  const s1 = await p.evaluate(() => JSON.parse(localStorage.getItem("kline:pf:thesis:v1")));
  assert.equal(s1.items["2330"].reason, "先進製程領先、AI 需求"); assert.deepEqual(s1.items["2330"].watch, ["毛利率", "海外廠進度"]); assert.equal(s1.items["2330"].status, "hold");
  t = await lx(p); assert.match(t, /已儲存 .*的投資論點/); assert.match(t, /已寫論點\s*1\/2/); assert.match(t, /論點成立/);
  // 加檢視紀錄：狀態改成動搖，下次檢視 90 天後
  await p.click('[data-th=log][data-c="2330"]'); await p.waitForSelector("#thLogForm");
  await p.selectOption("#thLogForm [name=status]", "weak"); await p.fill("#thLogForm [name=note]", "毛利率季減 2 個百分點");
  await p.click("#thLogForm button[type=submit]"); await p.waitForFunction(() => !document.querySelector("#thLogForm"), null, { timeout: 10000 });
  const s2 = await p.evaluate(() => JSON.parse(localStorage.getItem("kline:pf:thesis:v1")).items["2330"]);
  assert.equal(s2.status, "weak"); assert.equal(s2.log.length, 1); assert.equal(s2.review, await p.evaluate(() => KLThesis.addDays(lgToday(), 90)));
  t = await lx(p); assert.match(t, /論點動搖/); assert.match(t, /最近檢視 .*毛利率季減 2 個百分點/); assert.match(t, /論點動搖／失效\s*1／0/);
  // 檢視日改成已過：排在近期事件最前面、標該檢視
  await p.evaluate(d => { const s = JSON.parse(localStorage.getItem("kline:pf:thesis:v1")); s.items["2330"].review = d; localStorage.setItem("kline:pf:thesis:v1", JSON.stringify(s)); renderList(); }, day(-3));
  const first = await p.evaluate(() => $("#lx .thev li").innerText); assert.match(first, /論點檢視/); assert.match(first, /已過 3 天/);
  assert.match(await lx(p), /該檢視\s*1/);
  assert.ok(await p.evaluate(w => document.documentElement.scrollWidth <= w + 1, width), "沒有水平溢出（有內容後）");
  await ctx.close(); assert.deepEqual(errs, []);
});

test("停損／停利：百分比相對成本、接近與觸及的狀態、設成到價提醒（已觸及的那邊不寫、原本有提醒先確認）", async () => {
  const { ctx, p, errs } = await page(390); // 假報價：2330＝100（成本 900，已跌破）、NVDA＝101（成本 100）
  await p.click('[data-th=edit][data-c="NVDA"]'); await p.waitForSelector("#thForm");
  await p.fill("#thForm [name=reason]", "GPU"); await p.fill("#thForm [name=stop]", "3"); await p.selectOption("#thForm [name=stopMode]", "pct"); await p.fill("#thForm [name=take]", "120");
  await p.click("#thForm button[type=submit]"); await p.waitForFunction(() => !document.querySelector("#thForm"), null, { timeout: 10000 });
  assert.deepEqual(await p.evaluate(() => JSON.parse(localStorage.getItem("kline:pf:thesis:v1")).items.NVDA.stop), { mode: "pct", v: -3 }, "停損打 3 存成 −3%");
  await p.click('[data-th=edit][data-c="NVDA"]'); await p.waitForSelector("#thForm");
  assert.ok(await p.evaluate(() => ["stop", "take"].every(n => document.querySelector(`#thForm [name=${n}]`).getBoundingClientRect().width >= 60)), "數字欄位夠寬（不被單位選單擠掉）");
  assert.equal(await p.evaluate(() => $("#thForm [name=stop]").value), "3"); await p.click("#thForm [data-th=close]");
  await p.click('[data-th=edit][data-c="2330"]'); await p.waitForSelector("#thForm");
  await p.fill("#thForm [name=reason]", "製程"); await p.fill("#thForm [name=stop]", "10"); await p.selectOption("#thForm [name=stopMode]", "pct");
  await p.click("#thForm button[type=submit]"); await p.waitForFunction(() => !document.querySelector("#thForm"), null, { timeout: 10000 });
  await p.waitForFunction(() => /接近停損/.test($("#lx").innerText) && /已跌破停損/.test($("#lx").innerText), null, { timeout: 30000 });
  const card = c => p.evaluate(c => [...document.querySelectorAll("#lx .thcard")].find(x => x.querySelector(`[data-sel="${c}"]`)).innerText, c);
  assert.match(await card("NVDA"), /停損 97 美元（-4.0%）＝成本 -3%/); assert.match(await card("NVDA"), /停利 120 美元（\+18.8%）/);
  assert.match(await card("2330"), /已跌破停損\s*停損 810＝成本 -10%/, "已觸及：不顯示距離"); assert.match(await lx(p), /觸及停損／停利\s*1／0/);
  // 2330 已跌破：不設提醒
  await p.click('[data-th=alert][data-c="2330"]'); await p.waitForFunction(() => /現價已經超過停損或停利/.test($("#lx").innerText));
  assert.equal(await p.evaluate(() => W.alerts["2330"] ?? null), null);
  // NVDA 原本有提醒：先確認；取消不改，確定才換
  await p.evaluate(() => { W.alerts.NVDA = { up: 150, dn: null, name: "NVIDIA" }; });
  p.removeAllListeners("dialog"); p.once("dialog", d => d.dismiss()); await p.click('[data-th=alert][data-c="NVDA"]'); await p.waitForTimeout(200);
  assert.deepEqual(await p.evaluate(() => W.alerts.NVDA.up), 150, "取消：不改");
  let msg = ""; p.once("dialog", d => { msg = d.message(); d.accept(); }); await p.click('[data-th=alert][data-c="NVDA"]');
  await p.waitForFunction(() => /已設 .*的到價提醒/.test($("#lx").innerText));
  assert.match(msg, /漲到 150/); const a = await p.evaluate(() => JSON.parse(localStorage.getItem("kline:watch:alerts")).NVDA);
  assert.equal(a.up, 120); assert.equal(a.dn, 97);
  assert.ok(await p.evaluate(w => document.documentElement.scrollWidth <= w + 1, 390), "沒有水平溢出");
  await ctx.close(); assert.deepEqual(errs, []);
});

for (const width of [390, 1280]) test(`財報指標 ${width}：台股帶入最新指標、要觀察的項目旁邊標目前數字；美股不顯示`, async () => {
  const { ctx, p, errs } = await page(width);
  await p.click('[data-th=edit][data-c="2330"]'); await p.waitForSelector("#thForm");
  await p.fill("#thForm [name=reason]", "製程"); await p.fill("#thForm [name=watch]", "毛利率維持 55% 以上\n海外廠進度\n累計營收年增");
  await p.click("#thForm button[type=submit]"); await p.waitForFunction(() => !document.querySelector("#thForm"), null, { timeout: 10000 });
  await p.waitForFunction(() => document.querySelector("#lx .thkpi b"), null, { timeout: 30000 });
  const card = c => p.evaluate(c => [...document.querySelectorAll("#lx .thcard")].find(x => x.querySelector(`[data-sel="${c}"]`)).innerText, c);
  const t = await card("2330");
  assert.match(t, /最新財報（營收 2026 年 10 月・季報 2026 年第 3 季）/); assert.match(t, /月營收年增 \+12\.3%/); assert.match(t, /EPS 15\.2/); assert.match(t, /營益率 49\.5%/);
  const W2 = await p.evaluate(() => [...[...document.querySelectorAll("#lx .thcard")].find(x => x.querySelector('[data-sel="2330"]')).querySelectorAll(".thgrid li")].map(li => li.innerText));
  assert.deepEqual(W2, ["毛利率維持 55% 以上 目前 59.1%", "海外廠進度", "累計營收年增 目前 +30.0%"], "對到的才標");
  assert.doesNotMatch(await card("NVDA"), /最新財報|財報指標/, "美股不顯示");
  assert.ok(await p.evaluate(w => document.documentElement.scrollWidth <= w + 1, width), "沒有水平溢出");
  await ctx.close(); assert.deepEqual(errs, []);
});

for (const width of [390, 1280]) test(`簡易估值 ${width}：本益比、淨值比、殖利率、同產業中位數；按了才查歷史區間，情境價和公式一致；美股不顯示`, async () => {
  const { ctx, p, errs } = await page(width); // 假報價 2330＝100、本益比 20 → EPS 5；同業 18、12、25 → 中位數 18；歷史 10.0～19.9 → 12／15／18
  const card = c => p.evaluate(c => [...document.querySelectorAll("#lx .thcard")].find(x => x.querySelector(`[data-sel="${c}"]`)).innerText, c);
  await p.waitForFunction(() => document.querySelector('#lx [data-th=val][data-c="2330"]'), null, { timeout: 30000 });
  let t = await card("2330");
  assert.match(t, /本益比 20（半導體業中位數 18，3 家）/); assert.match(t, /淨值比 5/); assert.match(t, /殖利率 2\.1%/);
  assert.equal(await p.evaluate(() => W.thVal?.["2330"] ?? null), null, "還沒按：不查歷史");
  await p.click('[data-th=val][data-c="2330"]'); await p.waitForFunction(() => document.querySelector("#lx .thscen"), null, { timeout: 30000 });
  t = await card("2330");
  assert.match(t, /2026\/01\/01～2026\/04\/16，100 筆的本益比，20%～80% 落在 12～18，目前在 100% 的位置/, "期間用實際起訖日期與筆數，不用筆數換算年數");
  const sc = await p.evaluate(() => [...document.querySelectorAll("#lx .thscen li")].map(li => li.innerText.replace(/\s+/g, " ")));
  assert.deepEqual(sc, ["悲觀（本益比 12） 60 -40.0%", "中性（本益比 15） 75 -25.0%", "樂觀（本益比 18） 90 -10.0%"]);
  assert.match(t, /近四季 EPS（5，用現價 ÷ 本益比反推）.*同產業中位數算是 90/); assert.match(t, /不是目標價或投資建議/);
  assert.doesNotMatch(await card("NVDA"), /本益比|估值/, "美股不顯示");
  assert.ok(await p.evaluate(w => document.documentElement.scrollWidth <= w + 1, width), "沒有水平溢出");
  await ctx.close(); assert.deepEqual(errs, []);
});

test("停損／停利沒有報價：兩邊都寫進到價提醒、原本的單邊提醒確認後整個換掉；報價回來後每邊只通知一次", async () => {
  const { ctx, p, errs } = await page(390);
  await ctx.route("**/api/quote**", r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, source: "t", quotes: [] }) })); // 之後的報價都拿不到
  await p.evaluate(() => { localStorage.setItem("kline:pf:thesis:v1", JSON.stringify({ v: 1, items: { NVDA: { reason: "GPU", stop: { mode: "price", v: 90 }, take: { mode: "price", v: 130 } } } }));
    W.lgAl = null; W.alerts.NVDA = { up: 150, dn: null, name: "NVIDIA" }; renderList(); });
  await p.waitForFunction(() => [...document.querySelectorAll("#lx .thcard")].some(x => x.querySelector('[data-sel="NVDA"]') && /沒有報價/.test(x.innerText)), null, { timeout: 30000 });
  let msg = ""; p.removeAllListeners("dialog"); p.once("dialog", d => { msg = d.message(); d.accept(); });
  await p.click('[data-th=alert][data-c="NVDA"]'); await p.waitForFunction(() => /已設 .*的到價提醒/.test($("#lx").innerText), null, { timeout: 10000 });
  assert.match(msg, /漲到 150/, "原本有提醒：先確認");
  const a = await p.evaluate(() => JSON.parse(localStorage.getItem("kline:watch:alerts")).NVDA);
  assert.deepEqual([a.up, a.dn], [130, 90], "沒有報價：兩邊都寫，原本的 150 被換掉");
  // 報價回來：跌到 88 → 停損提醒觸發一次就清掉；停利還在；再檢查一次不會重複通知
  const n = await p.evaluate(() => { let k = 0; const o = window.notify; window.notify = () => { k++; }; W.quotes.set("NVDA", { code: "NVDA", price: 88, us: true, date: W.today }); checkAlerts(); checkAlerts(); window.notify = o; return k; });
  assert.equal(n, 1, "只通知一次");
  assert.deepEqual(await p.evaluate(() => [W.alerts.NVDA?.dn ?? null, W.alerts.NVDA?.up]), [null, 130]);
  await ctx.close(); assert.deepEqual(errs, []);
});

for (const [kind, fail] of [["連不上", r => r.fulfill({ status: 500, body: "x" })], ["ok:false", r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: false, error: "來源維護中" }) })]])
  test(`財報指標第一次${kind}：標「拿不到」（不是「不在資料裡」），節流時間到了重抓成功就換成數字`, async () => {
    const { ctx, p, errs } = await page(390);
    await p.waitForFunction(() => document.querySelector("#lx .thkpi b"), null, { timeout: 30000 }); // 開頁那次先載完
    let n = 0; const bad = r => { n++; return fail(r); };
    await ctx.route("**/api/oapi?earn=1*", bad); // 後註冊的先用：先失敗
    await p.evaluate(() => { W.fresh = Date.now() + 36e5; /* 不用快取，真的去問 */ ER().data = null; W.thEF = 0; renderList(); });
    await p.waitForFunction(() => /財報指標這次拿不到/.test($("#lx").innerText), null, { timeout: 30000 });
    const t = await p.evaluate(() => $("#lx").innerText);
    assert.doesNotMatch(t, /不在月營收／季報資料裡/, "來源失敗不能說成這檔沒資料"); assert.match(t, /1 分鐘後自動再試/);
    const n1 = n; await p.evaluate(() => renderList()); await p.waitForTimeout(300); assert.equal(n, n1, "1 分鐘內重畫不重抓");
    await ctx.unroute("**/api/oapi?earn=1*", bad);
    await p.evaluate(() => { W.thEF = Date.now() - 61e3; ER().data.at = Date.now() - 61e3; renderList(); }); // 假裝 1 分鐘過了
    await p.waitForFunction(() => document.querySelector("#lx .thkpi b"), null, { timeout: 30000 });
    assert.match(await p.evaluate(() => $("#lx").innerText), /月營收年增 \+12\.3%/); assert.doesNotMatch(await p.evaluate(() => $("#lx").innerText), /財報指標這次拿不到/);
    await ctx.close(); assert.deepEqual(errs, []);
  });

test("估值資料狀態：全市場估值失敗標「拿不到」（不是這檔沒資料）且 1 分鐘後重抓成功；歷史本益比 ok:false 標拿不到可再查；本益比缺值不說成虧損", async () => {
  const { ctx, p, errs } = await page(390);
  const card = c => p.evaluate(c => [...document.querySelectorAll("#lx .thcard")].find(x => x.querySelector(`[data-sel="${c}"]`)).innerText, c);
  await p.waitForFunction(() => document.querySelector('#lx [data-th=val][data-c="2330"]'), null, { timeout: 30000 }); // 開頁那次先載完
  const bad = r => r.fulfill({ status: 500, body: "x" });
  await ctx.route("**/api/screen?bw=1*", bad);
  await p.evaluate(() => { W.fresh = Date.now() + 36e5; W.mfVal = {}; /* 模擬選股那邊失敗留下的空物件 */ W.thBwD = null; renderList(); });
  await p.waitForFunction(() => /估值資料這次拿不到/.test($("#lx").innerText), null, { timeout: 30000 });
  assert.doesNotMatch(await card("2330"), /沒有本益比資料/, "來源失敗不能說成這檔沒資料");
  await ctx.unroute("**/api/screen?bw=1*", bad);
  await p.evaluate(() => { W.thBwD.at = Date.now() - 61e3; renderList(); });
  await p.waitForFunction(() => /本益比 20/.test($("#lx").innerText), null, { timeout: 30000 });
  // 歷史本益比 ok:false
  const no = r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: false, error: "查不到這檔" }) });
  await ctx.route("**/api/stockinfo?code=2330*", no);
  await p.click('[data-th=val][data-c="2330"]'); await p.waitForFunction(() => /歷史本益比這次拿不到（查不到這檔）/.test($("#lx").innerText), null, { timeout: 30000 });
  assert.doesNotMatch(await card("2330"), /不到 60 筆/, "查詢失敗不能說成資料不足");
  await ctx.unroute("**/api/stockinfo?code=2330*", no);
  await p.click('#lx [data-th=val][data-c="2330"]'); await p.waitForSelector("#lx .thscen", { timeout: 30000 }); // 再查一次成功
  // 本益比缺值
  await p.evaluate(() => { W.thBwD = { rows: { ...W.thBwD.rows, 2330: [null, 5, 0] }, at: Date.now() }; W.mfVal = W.thBwD.rows; renderList(); });
  const t = await card("2330"); assert.match(t, /本益比 無資料/); assert.match(t, /這檔目前沒有本益比資料，不算情境價/); assert.doesNotMatch(t, /虧損/);
  await ctx.close(); assert.deepEqual(errs, []);
});

test("存檔前檢查擋下太長的內容；備份匯入要用論點模組檢查（沒有檢查程式不匯入）", async () => {
  const { ctx, p, errs } = await page(1280);
  await p.click('[data-th=edit][data-c="2330"]'); await p.waitForSelector("#thForm");
  await p.evaluate(() => { $("#thForm [name=reason]").removeAttribute("maxlength"); $("#thForm [name=reason]").value = "x".repeat(2001); });
  // fromForm 會截到 2000 字：仍然能存（不讓使用者打的字整段消失），但不會超過上限
  await p.click("#thForm button[type=submit]"); await p.waitForFunction(() => !document.querySelector("#thForm"), null, { timeout: 10000 });
  assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem("kline:pf:thesis:v1")).items["2330"].reason.length), 2000);
  const r = await p.evaluate(() => {
    const good = JSON.stringify({ v: 1, items: { 2330: { reason: "x", status: "hold" } } }), bad = JSON.stringify({ v: 1, items: { 2330: { status: "爆了" } } });
    return [KLLedger.checkBackup({ "kline:pf:thesis:v1": good }, { thesis: KLThesis }).ok, KLLedger.checkBackup({ "kline:pf:thesis:v1": bad }, { thesis: KLThesis }).ok, KLLedger.checkBackup({ "kline:pf:thesis:v1": good }, {}).ok,
      Object.keys(syncSnap(true)).includes("kline:pf:thesis:v1")];
  });
  assert.deepEqual(r, [true, false, false, true], "好的可以、壞的不行、沒有檢查程式不行；備份檔會帶論點");
  await ctx.close(); assert.deepEqual(errs, []);
});

for (const width of [390, 1280]) test(`論點三組 ${width}：持有中／研究中（沒買過）／已賣出都看得到，未持有的也能修改、加檢視紀錄`, async () => {
  const { ctx, p, errs } = await page(width);
  await p.evaluate(tx => {
    const sell = { id: "c", v: 1, date: "2026-02-01", type: "sell", symbol: "1101", market: "tw", currency: "TWD", shares: 1000, price: 40, fee: 0, tax: 0 };
    store.set("pf:v1", { v: 1, method: "avg", transactions: [...tx, { ...sell, id: "d", type: "buy", date: "2026-01-10", price: 35 }, sell], at: "x" });
    localStorage.setItem("kline:pf:thesis:v1", JSON.stringify({ v: 1, items: {
      2330: { reason: "持有中的論點", status: "hold" },
      2454: { reason: "還沒買進的研究論點", watch: ["手機晶片出貨"], status: "watch" },
      1101: { reason: "已賣出的論點", kill: ["水泥價格下跌"], status: "broken" },
      9999: { status: "hold" } } })); // 沒有內容的空項目不列
    renderList(); }, TX);
  await p.waitForSelector('#lx [data-thgroup="research"]', { timeout: 30000 });
  const t = await lx(p);
  assert.match(t, /持有中\s*2 檔・目前持有/); assert.match(t, /研究中\s*1 檔/); assert.match(t, /已賣出\s*1 檔/);
  const groups = await p.evaluate(() => Object.fromEntries([...document.querySelectorAll("#lx [data-thgroup]")].map(s => [s.dataset.thgroup, s.querySelector("[data-sel]").dataset.sel])));
  assert.deepEqual(groups, { research: "2454", gone: "1101" }, "未持有的論點各歸一組");
  assert.match(t, /還沒買進的研究論點/); assert.match(t, /手機晶片出貨/); assert.match(t, /已賣出的論點/); assert.match(t, /水泥價格下跌/);
  assert.match(t, /已寫論點\s*1\/2/, "持有中的統計不受未持有論點影響"); assert.doesNotMatch(t, /9999/);
  // 未持有的也能修改：表單出現在最上面，儲存後回到研究中那組
  await p.click('[data-th=edit][data-c="2454"]'); await p.waitForSelector("#thForm");
  await p.fill("#thForm [name=reason]", "改過的研究論點"); await p.click("#thForm button[type=submit]");
  await p.waitForFunction(() => !document.querySelector("#thForm"), null, { timeout: 10000 });
  assert.match(await lx(p), /改過的研究論點/);
  await p.click('[data-th=log][data-c="1101"]'); await p.waitForSelector("#thLogForm"); await p.fill("#thLogForm [name=note]", "出清後回顧");
  await p.click("#thLogForm button[type=submit]"); await p.waitForFunction(() => !document.querySelector("#thLogForm"), null, { timeout: 10000 });
  assert.match(await lx(p), /最近檢視 .*出清後回顧/);
  assert.ok(await p.evaluate(w => document.documentElement.scrollWidth <= w + 1, width), "沒有水平溢出");
  if (process.env.SHOT) { await p.setViewportSize({ width, height: width < 500 ? 844 : 800 }); await p.evaluate(() => document.querySelector('#lx [data-thgroup-h="research"]').scrollIntoView()); await p.screenshot({ path: `${process.env.SHOT}-${width}.png` }); }
  await ctx.close(); assert.deepEqual(errs, []);
});

test("論點三組：完全沒有持股、只有未持有的論點時也看得到（研究中）", async () => {
  const { ctx, p, errs } = await page(390);
  await p.evaluate(() => { store.set("pf:v1", { v: 1, method: "avg", transactions: [], at: "x" });
    localStorage.setItem("kline:pf:thesis:v1", JSON.stringify({ v: 1, items: { 2454: { reason: "只有研究", status: "watch" } } })); renderList(); });
  await p.waitForSelector('#lx [data-thgroup="research"]', { timeout: 30000 });
  assert.match(await lx(p), /目前沒有持股[\s\S]*研究中[\s\S]*只有研究/);
  await ctx.close(); assert.deepEqual(errs, []);
});

test("論點三組：檢視日提醒涵蓋研究中與已賣出（今天到期、已過期、未到期各一）；已寫論點 N/M 仍只算持有中", async () => {
  const { ctx, p, errs } = await page(390);
  await p.evaluate(([tx, d0, dPast, dFut]) => {
    const sell = { id: "c", v: 1, date: "2026-02-01", type: "sell", symbol: "1101", market: "tw", currency: "TWD", shares: 1000, price: 40, fee: 0, tax: 0 };
    store.set("pf:v1", { v: 1, method: "avg", transactions: [...tx, { ...sell, id: "d", type: "buy", date: "2026-01-10", price: 35 }, sell], at: "x" });
    localStorage.setItem("kline:pf:thesis:v1", JSON.stringify({ v: 1, items: {
      2454: { reason: "研究：今天到期", status: "watch", review: d0 },
      1101: { reason: "已賣出：已過期", status: "hold", review: dPast },
      2303: { reason: "研究：未到期", status: "watch", review: dFut } } }));
    renderList(); }, [TX, day(0), day(-3), day(30)]);
  await p.waitForSelector('#lx [data-thgroup="research"]', { timeout: 30000 });
  const t = await lx(p);
  assert.match(t, /該檢視\s*2/, "今天到期與已過期各算一，未到期不算");
  assert.match(t, /已寫論點\s*0\/2/, "已寫論點只算持有中");
  const rv = await p.evaluate(() => [...document.querySelectorAll("#lx .thev li")].filter(li => /論點檢視|該檢視/.test(li.innerText)).map(li => [li.querySelector(".linkbtn").dataset.sel, /已過 3 天/.test(li.innerText)]));
  assert.deepEqual(rv, [["1101", true], ["2454", false], ["2303", false]], "已過期排最前面，其次今天、再來未到期的");
  await ctx.close(); assert.deepEqual(errs, []);
});

test("論點鍵是小寫／含空白（備份匯入）：歸組與持股一致、近期事件不重複、持有中卡片讀得到論點；賣光後歸已賣出", async () => {
  const { ctx, p, errs } = await page(390);
  await p.evaluate(([d]) => { localStorage.setItem("kline:pf:thesis:v1", JSON.stringify({ v: 1, items: { " nvda ": { reason: "GPU 論點", status: "hold", review: d } } })); renderList(); }, [day(-2)]);
  await p.waitForFunction(() => /GPU 論點/.test($("#lx").innerText), null, { timeout: 30000 });
  const t = await lx(p);
  assert.match(t, /已寫論點\s*1\/2/, "持有中的 NVDA 讀得到小寫鍵的論點");
  assert.equal(await p.evaluate(() => [...document.querySelectorAll("#lx .thev li")].filter(li => li.querySelector(".linkbtn").dataset.sel === "NVDA" && /論點檢視/.test(li.innerText)).length), 1, "同一筆檢視日只出現一次");
  assert.equal(await p.evaluate(() => document.querySelectorAll('#lx [data-thgroup]').length), 0, "沒有被誤歸研究中／已賣出");
  // NVDA 賣光：同一筆論點歸已賣出（不是研究中）
  await p.evaluate(tx => { store.set("pf:v1", { v: 1, method: "avg", transactions: [...tx, { id: "z", v: 1, date: "2026-02-01", type: "sell", symbol: "NVDA", market: "us", currency: "USD", shares: 10, price: 110, fee: 0, tax: 0 }], at: "x" }); renderList(); }, TX);
  await p.waitForSelector('#lx [data-thgroup="gone"]', { timeout: 30000 });
  assert.equal(await p.evaluate(() => document.querySelector('#lx [data-thgroup="gone"] [data-sel]').dataset.sel), "NVDA");
  assert.equal(await p.evaluate(() => document.querySelectorAll('#lx [data-thgroup="research"]').length), 0);
  await ctx.close(); assert.deepEqual(errs, []);
});

test("完全沒有持股：研究中／已賣出的過期檢視日也有提醒（該檢視計數、事件列、到期標記）；研究中的表單沒有停損停利、持有中的有", async () => {
  const { ctx, p, errs } = await page(390);
  await p.evaluate(([d0, dPast]) => { store.set("pf:v1", { v: 1, method: "avg", transactions: [], at: "x" });
    localStorage.setItem("kline:pf:thesis:v1", JSON.stringify({ v: 1, items: { 2454: { reason: "過期的研究", status: "watch", review: dPast }, 2303: { reason: "今天到期", status: "watch", review: d0 } } })); renderList(); }, [day(0), day(-3)]);
  await p.waitForSelector('#lx [data-thgroup="research"]', { timeout: 30000 });
  const t = await lx(p);
  assert.match(t, /該檢視 2 檔/); assert.match(t, /論點檢視提醒/);
  assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll("#lx .thev li")].map(li => [li.querySelector(".linkbtn").dataset.sel, /已過 3 天/.test(li.innerText)])), [["2454", true], ["2303", false]], "已過期排最前面");
  assert.equal(await p.evaluate(() => document.querySelectorAll("#lx .thx .lgwarn").length), 2, "兩張卡片都標到期");
  await p.click('[data-th=edit][data-c="2454"]'); await p.waitForSelector("#thForm");
  assert.equal(await p.evaluate(() => document.querySelectorAll("#thForm [name=stop], #thForm [name=take]").length), 0, "研究中的表單不放停損停利（要有成本才算）");
  assert.match(await lx(p), /正在編輯，表單在最上面/);
  await p.click("#thForm [data-th=close]");
  await p.evaluate(tx => { store.set("pf:v1", { v: 1, method: "avg", transactions: tx, at: "x" }); renderList(); }, TX);
  await p.click('[data-th=edit][data-c="2330"]'); await p.waitForSelector("#thForm");
  assert.equal(await p.evaluate(() => document.querySelectorAll("#thForm [name=stop], #thForm [name=take]").length), 2, "持有中的表單有停損停利");
  await ctx.close(); assert.deepEqual(errs, []);
});
