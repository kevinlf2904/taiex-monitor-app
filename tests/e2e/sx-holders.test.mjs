// 個股「財務 → 公司資料」的董監持股與大股東名單（/api/oapi?stock= 的 dir／big／pledge 三份公開資料）：
// 名單與資料年月有渲染、抓不到／沒有 API 時出現原因說明（不是「目前沒有資料」）、文案更正（董監持股站內就有、前十大股東仍要到公開資訊觀測站）。
// 全部固定假資料（mock 的 /api/oapi，不連證交所、公開資訊觀測站）。
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

// 證交所 OpenAPI 回傳的欄位照抄真實資料（t187ap11：上市「選任時持股 」尾端有空白；t187ap02 只有大股東名稱、沒有持股比例；質押彙總表 t187ap09 沒有公司代號，不用）
const P = (職稱, 姓名, 選任, 目前, 質, 比) => ({ 出表日期: "1151205", 資料年月: "11510", 公司代號: "2330", 公司名稱: "台積電", 職稱, 姓名, "選任時持股 ": 選任, 目前持股: 目前, 設質股數: 質, 設質股數佔持股比例: 比, 內部人關係人目前持股合計: "1500000000", 內部人關係人設質股數: "300000", 內部人關係人設質比例: "0.02%" });
const MGR = Array.from({ length: 40 }, (_, i) => P(i % 5 === 0 ? "財務主管" : "副總經理", `經理人${i}`, "1000", String(5000 + i), "0", "0%"));
// 真實順序是董事長、董事在前；這裡故意打亂（獨立董事、監察人、副董事長排在經理人後面），驗證畫面依職稱排序
const DIR_ROWS = [P("董事長", "魏哲家", "1000000", "1293900000", "0", "0%"), P("董事", "曾繁城", "20000000", "25000000", "300000", "1.20%"), ...MGR,
  P("獨立董事", "陳獨立", "0", "10000", "0", "0%"), P("監察人", "林監察", "0", "20000", "0", "0%"), P("副董事長", "劉副座", "5000000", "6000000", "0", "0%")];
const BIG_ROWS = [{ 出表日期: "1151205", 資料年月: "11510", 公司代號: "2330", 公司名稱: "台積電", 大股東名稱: "飛駝投資" }];
const okItems = r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, code: "2330", items: [
  { k: "big", t: "持股逾 10% 大股東", src: "twse", path: "/opendata/t187ap02_L", rows: BIG_ROWS },
  { k: "dir", t: "董監事持股餘額", src: "twse", path: "/opendata/t187ap11_L", rows: DIR_ROWS },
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
  assert.doesNotMatch(t, /董監持股質押|含質押/, "質押彙總表沒有公司代號、查不到個股：不列這份，也不說含質押");
  assert.match(t, /1,293,900,000/, "持股股數加千分位");
  assert.match(t, /持股逾 10% 大股東/); assert.match(t, /飛駝投資/);
  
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

test("董監事優先、經理人收合：董事長、副董事長、董事、獨立董事、監察人依序在前；經理人與財會主管收在後面（不一次攤開）；設質股數與比例用真實欄位", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 390, touch: true });
  await ctx.route("**/api/oapi?stock=2330*", okItems);
  await openInfo(p);
  await p.waitForSelector("#sxBox .sxtbl td", { timeout: 30000 });
  const tbls = await p.evaluate(() => [...document.querySelectorAll("#sxBox .sxtbl")].map(t => ({ head: [...t.querySelectorAll("th")].map(x => x.innerText), rows: [...t.querySelectorAll("tbody tr")].map(r => [...r.children].map(c => c.innerText)), inMore: !!t.closest("details") })));
  const main = tbls.find(t => !t.inMore && t.head.includes("職稱")), more = tbls.find(t => t.inMore);
  const iT = main.head.indexOf("職稱"), iN = main.head.indexOf("姓名");
  assert.deepEqual(main.rows.map(r => [r[iT], r[iN]]), [["董事長", "魏哲家"], ["副董事長", "劉副座"], ["董事", "曾繁城"], ["獨立董事", "陳獨立"], ["監察人", "林監察"]], "董監事依職稱排序、不含經理人");
  assert.ok(main.head.includes("選任時持股") && main.head.includes("設質股數") && main.head.includes("設質股數佔持股比例"), "欄名照真實欄位（尾端空白去掉）");
  assert.ok(main.rows.some(r => r.includes("1.20%") && r.includes("300,000")), "個人設質股數與比例");
  assert.ok(main.rows.some(r => r.includes("1,293,900,000")));
  assert.equal(more.rows.length, 40, "經理人、財會主管全部在收合區");
  assert.equal(await p.evaluate(() => document.querySelector("#sxBox details.sxho-more").open), false, "預設收合");
  const t = await p.evaluate(() => $("#sxBox").innerText);
  assert.match(t, /經理人、財會主管與其他（40 人）/); assert.doesNotMatch(t, /經理人7/, "收合時經理人不攤開在畫面上");
  assert.match(t, /持股單位：股/); assert.match(t, /沒有持股比例/, "大股東只有名稱：文案不暗示有比例");
  assert.equal(await p.evaluate(() => [...document.querySelectorAll("#sxBox .sxtbl")].filter(t => !t.querySelector("th") || ![...t.querySelectorAll("th")].some(x => x.innerText === "職稱")).flatMap(t => [...t.querySelectorAll("th")]).filter(x => /比例/.test(x.innerText)).length), 0, "大股東表沒有比例欄");
  await p.click("#sxBox details.sxho-more summary"); assert.equal(await p.evaluate(() => document.querySelector("#sxBox details.sxho-more").open), true, "點開可看全部");
  assert.ok(await noHOverflow(p), "沒有橫向溢出");
  if (process.env.SHOT) { await p.evaluate(() => document.querySelector("#sxBox .sxho-more").scrollIntoView({ block: "end" })); }
  await ctx.close(); assert.deepEqual(errs, []);
});

test("上櫃：真實欄位（big 的 Date／SecuritiesCompanyCode／CompanyName 是英文欄名）對應成中文表頭，和上市一致；同一檔連續重畫只送一次 /api/oapi", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 1280 });
  let n = 0;
  await ctx.route("**/api/oapi?stock=2330*", r => { n++; r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, code: "2330", items: [
    { k: "dir", t: "董監事持股餘額", src: "tpex", path: "/mopsfin_t187ap11_O", rows: [{ 出表日期: "1151218", 資料年月: "11511", 公司代號: "2330", 公司名稱: "台積電", 職稱: "董事長本人", 姓名: "魏哲家", 選任時持股: "714925", 目前持股: "1293900000", 設質股數: "0", 設質股數佔持股比例: "0.00%" }] },
    { k: "big", t: "持股逾 10% 大股東", src: "tpex", path: "/mopsfin_t187ap02_O", rows: [{ Date: "1151223", SecuritiesCompanyCode: "2330", CompanyName: "台積電", 大股東名稱: "飛駝投資" }] }] }) }); });
  await openInfo(p);
  await p.evaluate(() => { sxRender(); sxRender(); sxRender(); }); // 連續重畫：載入中不重複排程
  await p.waitForSelector("#sxBox .sxtbl td", { timeout: 30000 });
  await p.evaluate(() => { sxRender(); });
  await p.waitForTimeout(300);
  const t = await p.evaluate(() => $("#sxBox").innerText), th = await p.evaluate(() => [...document.querySelectorAll("#sxBox .sxtbl")].map(x => [...x.querySelectorAll("th")].map(y => y.innerText)));
  assert.match(t, /上櫃/); assert.match(t, /魏哲家/); assert.match(t, /董事長本人/); assert.match(t, /飛駝投資/); assert.match(t, /1,293,900,000/);
  const big = th.find(h => h.includes("大股東名稱"));
  assert.deepEqual(big, ["公司代號", "公司名稱", "大股東名稱"], "英文欄名對應成中文表頭（出表日期放在標題旁）");
  assert.ok(!th.flat().some(x => /SecuritiesCompanyCode|CompanyName|Date/.test(x)), "表頭沒有英文欄名：" + th.flat());
  assert.match(t, /出表日期 115\/12\/23/, "大股東沒有資料年月欄：標出表日期");
  assert.equal(n, 1, "同一檔只送一次 /api/oapi");
  await ctx.close(); assert.deepEqual(errs, []);
});
