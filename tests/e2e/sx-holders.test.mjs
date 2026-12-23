// 個股「財務 → 公司資料」的董監持股與大股東名單（/api/oapi?stock= 的 dir／big／pledge 三份公開資料）：
// 名單與資料年月有渲染、抓不到／沒有 API 時出現原因說明（不是「目前沒有資料」）、文案更正（董監持股站內就有、前十大股東仍要到公開資訊觀測站）。
// 全部固定假資料（mock 的 /api/oapi，不連證交所、公開資訊觀測站）。
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

// 證交所 OpenAPI 回傳的欄位照抄（渲染要照 API 回傳欄位，不另外定表頭）
const DIR_ROWS = [
  { 出表日期: "1151205", 資料年月: "11510", 公司代號: "2330", 公司名稱: "台積電", 職稱: "董事長", 姓名: "魏哲家", 選任日期: "1130604", 解任日期: "", 目前持有持股股數: "1293900000", 設質股數: "0" },
  { 出表日期: "1151205", 資料年月: "11510", 公司代號: "2330", 公司名稱: "台積電", 職稱: "董事", 姓名: "曾繁城", 選任日期: "1130604", 解任日期: "", 目前持有持股股數: "25000000", 設質股數: "300000" },
];
const BIG_ROWS = [
  { 出表日期: "1151205", 資料年月: "11510", 公司代號: "2330", 公司名稱: "台積電", 姓名: "飛駝投資", 目前持有持股股數: "1600000000", 持股比例: "6.2" },
];
const PLEDGE_ROWS = [
  { 出表日期: "1151205", 資料年月: "11510", 公司代號: "2330", 公司名稱: "台積電", 全體董監事持有股數合計: "1500000000", 全體董監事設質股數合計: "300000" },
];
const okItems = r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, code: "2330", items: [
  { k: "dir", t: "董監事持股餘額", src: "twse", path: "/opendata/t187ap11_L", rows: DIR_ROWS },
  { k: "big", t: "持股逾 10% 大股東", src: "twse", path: "/opendata/t187ap02_L", rows: BIG_ROWS },
  { k: "pledge", t: "董監持股質押", src: "twse", path: "/opendata/t187ap09_L", rows: PLEDGE_ROWS },
] }) });
// 開公司資料子頁（不呼叫 select，避免載入別的資料蓋掉手動給的 W.co；行動版 detail 預設隱藏，補上 show-detail）
const openInfo = async (p) => {
  await p.evaluate(() => { W.sel = "2330"; W.co = { code: "2330", profile: { name: "台積電", chairman: "魏哲家", capital: 2.6e12, shares: 2.6e10 },
    holders: [{ d: "2026-10-02", b1000: 40.1, r50: 20.3, people1000: 1234 }], dist: { levels: [] }, foreign: [{ d: "2026-10-02", ratio: 72.3 }] };
    W.dsub.fin = "info"; setDtab("fin"); $("#main").classList.add("show-detail"); });
};

for (const width of [1280, 390]) test(`董監持股名單 ${width}：名單與資料年月有渲染、前十大股東的文案保留、其他文案更正`, async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width, touch: width < 500 }), seen = [];
  await ctx.route("**/api/oapi?stock=2330*", r => { seen.push(new URL(r.request().url()).search); okItems(r); });
  await openInfo(p);
  await p.waitForSelector("#sxBox .sxtbl td", { timeout: 30000 });
  const t = await p.evaluate(() => $("#sxBox").innerText);
  assert.ok(seen.some(s => s.includes("stock=2330")), "有打站內 /api/oapi?stock=");
  assert.match(t, /董監事持股餘額/); assert.match(t, /魏哲家/); assert.match(t, /董事長/);
  assert.match(t, /1,293,900,000/, "持股股數加千分位");
  assert.match(t, /持股逾 10% 大股東/); assert.match(t, /飛駝投資/);
  assert.match(t, /董監持股質押/);
  assert.match(t, /資料年月 115\/10/, "標示資料的年月（民國年月轉成 115/10）");
  assert.doesNotMatch(t, /11510|1151205/, "原始民國數字不直接出現（轉成 115/10 或隱藏）");
  assert.match(t, /前十大股東/, "前十大股東沒有免費來源的說明保留");
  assert.match(t, /公開資訊觀測站/, "前十大股東仍指向公開資訊觀測站");
  assert.doesNotMatch(t, /沒有免費 API，所以這裡不列名單/, "舊文案（董監持股不列名單）已更正");
  assert.match(t, /站內就有|\/api\/oapi/, "董監持股改說明站內就查得到");
  assert.ok(await noHOverflow(p), "沒有橫向溢出（表格在自己的框裡捲）");
  await ctx.close();
  assert.deepEqual(errs, []);
});

test("抓取失敗：出現原因說明與再試一次，成功後名單出現；不出現誤導性的「目前沒有資料」", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 390, touch: true });
  await ctx.route("**/api/oapi?stock=2330*", r => r.fulfill({ status: 500, body: "x" }));
  await openInfo(p);
  await p.waitForFunction(() => /董監持股名單這次拿不到/.test($("#sxBox").innerText), null, { timeout: 30000 });
  let t = await p.evaluate(() => $("#sxBox").innerText);
  assert.match(t, /抓取失敗|沒有網站 API/, "說明為什麼看不到");
  assert.doesNotMatch(t, /目前沒有資料|查無資料/, "失敗不能說成查無資料");
  ctx.unroute("**/api/oapi?stock=2330*");
  await ctx.route("**/api/oapi?stock=2330*", okItems);
  await p.click('#sxBox [data-sxho="retry"]');
  await p.waitForSelector("#sxBox .sxtbl td", { timeout: 30000 });
  assert.match(await p.evaluate(() => $("#sxBox").innerText), /魏哲家/, "再試一次成功後名單出現");
  await ctx.close();
  assert.deepEqual(errs, []);
});

test("沒有 /api 的環境（404）：出現原因說明（此環境沒有網站 API），不出現誤導性的「目前沒有資料」", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 1280 });
  await ctx.route("**/api/oapi?stock=2330*", r => r.fulfill({ status: 404, body: "nf" }));
  await openInfo(p);
  await p.waitForFunction(() => /這個環境沒有資料服務|沒有網站 API/.test($("#sxBox").innerText), null, { timeout: 30000 });
  const t = await p.evaluate(() => $("#sxBox").innerText);
  assert.match(t, /部署到網站後就能看|部署到網站後才能用/, "說明為什麼看不到");
  assert.doesNotMatch(t, /目前沒有資料|查無資料/, "沒有 API 不能說成查無資料");
  assert.equal(await p.locator("#sxBox .sxtbl").count(), 0, "沒有名單表格");
  await ctx.close();
  assert.deepEqual(errs, []);
});

test("文案更正：大戶與股權子頁不再說「董監事（內部人）持股要到公開資訊觀測站查」", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 390, touch: true });
  await p.evaluate(() => { W.sel = "2330"; W.co = { code: "2330", profile: { name: "台積電" },
    holders: [{ d: "2026-09-25", b1000: 39.8, b400: 35.2, r50: 20.9, people1000: 1200 }, { d: "2026-10-02", b1000: 40.1, b400: 35.5, r50: 20.3, people1000: 1234 }],
    dist: { d: "2026-10-02", levels: [{ lo: 1, pct: 20.1, people: 5000 }, { lo: 100001, pct: 40.2, people: 1234 }] }, foreign: [] };
    W.dsub.chips = "big"; setDtab("chips"); $("#main").classList.add("show-detail"); });
  await p.waitForSelector("#sxBox .sxtbl td", { timeout: 30000 });
  const t = await p.evaluate(() => $("#sxBox").innerText);
  assert.doesNotMatch(t, /董監事（內部人）持股要到公開資訊觀測站查/, "舊文案已更正");
  assert.match(t, /董監事（內部人）持股/, "仍說明董監持股去哪看");
  assert.match(t, /公司資料/, "指向公司資料子頁");
  await ctx.close();
  assert.deepEqual(errs, []);
});
