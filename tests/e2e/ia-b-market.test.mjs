// IA-B Phase 3.1：市場區 5 個二級入口內容整理（今日市場／台股大盤／國際總經／資金籌碼／官方公告）、獨立子視圖記憶、深連結、6 斷點與獨立 watch.html 保護
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, watchFrame, noHOverflow } from "./_harness.mjs";
import { officialPack } from "../../api/_lib/official.js";
import { readFileSync } from "node:fs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const roc = d => `${+d.slice(0, 4) - 1911}${d.slice(5, 7)}${d.slice(8, 10)}`;
const AFTER_FIX = {
  date: "2026-11-24",
  updated: "2026-11-24T09:45:00Z",
  hist: [
    { d: "2026-11-23", inst: { foreign: 50.2, trust: 12.1, dealer: -5.3, total: 57.0 }, margin: { finBal: 3120, finChg: 15.2, shortBal: 280000, shortChg: 1200 } },
    { d: "2026-11-24", inst: { foreign: -25.4, trust: 18.6, dealer: 3.1, total: -3.7 }, margin: { finBal: 3132, finChg: 12.0, shortBal: 278500, shortChg: -1500 } },
  ],
  frDate: "2026-11-24",
  fr: { 2330: 74.5, 2317: 41.2 },
  frPrev: { 2330: 74.1, 2317: 41.6 },
  ranks: [
    { id: "chips", title: "籌碼總覽排行", desc: "三大法人買賣超與資券增減", tabs: [{ id: "ab", t: "法人買超", keys: ["f", "t", "a"], rows: [{ c: "2330", n: "台積電", p: 1050, pct: 1.45, f: 12000, t: 1500, a: 13500 }] }, { id: "as", t: "法人賣超", keys: ["f", "t", "a"], rows: [{ c: "2317", n: "鴻海", p: 210, pct: -0.9, f: -8000, t: -500, a: -8500 }] }] },
    { id: "inst", title: "法人買賣超排行", desc: "外資投信買賣超張數", tabs: [{ id: "fb", t: "外資買超", keys: ["f"], rows: [{ c: "2330", n: "台積電", p: 1050, pct: 1.45, f: 12000 }] }, { id: "tb", t: "投信買超", keys: ["t"], rows: [{ c: "2454", n: "聯發科", p: 1320, pct: 2.1, t: 2200 }] }] },
  ],
};
const CHIPX_FIX = {
  date: "2026-11-24",
  lend: { 2330: [1200, 45000] },
  dt: { 2330: 28.4 },
  pcr: [["2026-11-24", 112.5, 118.4]],
  notes: [],
  txo: {
    date: "2026-11-24",
    exps: [
      { exp: "202611W4", label: "11 月第 4 週", mp: 23500, cOI: 30, pOI: 40, pcr: 133.33, cMax: 23500, pMax: 23500, rows: [[23500, 30, 40]] },
      { exp: "202612", label: "12 月（月選）", mp: 23500, cOI: 2100, pOI: 750, pcr: 35.71, cMax: 24000, pMax: 23000, rows: [[23000, 100, 500], [23500, 800, 200], [24000, 1200, 50]] },
    ],
  },
};
const OFF_PACK = {
  ok: true, at: new Date().toISOString(), source: "測試", miss: [],
  ...officialPack({
    newsL: [{ "發言日期": roc(today), "發言時間": "143000", "公司代號": "2330", "公司名稱": "台積電", "主旨 ": "公告董事會決議股利", "符合條款": "第14款", "說明": "說明" }],
    abn: [{ Number: "1", Code: "2603", Name: "長榮", Date: roc(today) }],
    fineL: [{ "發函日期": roc(today), "股票代號": "2330", "公司名稱": "台積電", "違規事由": "測試事由", "違反法規": "證交法", "裁處情形": "處罰鍰 24 萬元" }],
  }),
};

async function mockMarketApis(ctx) {
  await ctx.route("**/data/market/after.json**", r => r.fulfill({ contentType: "application/json", body: JSON.stringify(AFTER_FIX) }));
  await ctx.route("**/data/chipx.json**", r => r.fulfill({ contentType: "application/json", body: JSON.stringify(CHIPX_FIX) }));
  await ctx.route("**/api/oapi**", r => {
    const u = new URL(r.request().url());
    if (u.searchParams.get("official") === "1") return r.fulfill({ contentType: "application/json", body: JSON.stringify(OFF_PACK) });
    if (u.searchParams.get("stock")) return r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, code: "2330", items: [{ k: "div", t: "股利分派", src: "twse", path: "/opendata/t187ap45_L", rows: [{ 公司代號: "2330", 公司名稱: "台積電", 股利年度: "114", "現金股利": "18.0" }] }] }) });
    if ((u.searchParams.get("p") || "").includes("MI_QFIIS_cat")) return r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, rows: [{ IndustryCat: "半導體業", Percentage: "58.2", Numbers: "32" }] }) });
    if ((u.searchParams.get("p") || "").includes("MI_QFIIS_sort_20")) return r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, rows: [{ Code: "2330", Name: "台積電", SharesHeldPer: "74.5", Upperlimit: "100" }] }) });
    if ((u.searchParams.get("p") || "").includes("tpex_3insti_qfii")) return r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, rows: [{ Industry: "電子零組件", PercentageOfShares: "21.4", NumberOfCompanies: "18", SecuritiesCompanyCode: "8069", CompanyName: "元太", PercentageOfSharesOC: "45.1" }] }) });
    const code = u.searchParams.get("code");
    const rows = [{ 公司代號: "2330", 公司名稱: "台積電", 股利年度: "114", 決議日期: "1150210" }, { 公司代號: "2317", 公司名稱: "鴻海", 股利年度: "114", 決議日期: "1150301" }].filter(x => !code || x.公司代號 === code);
    return r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, src: u.searchParams.get("src"), path: u.searchParams.get("p"), total: rows.length, all: 2, cols: Object.keys(rows[0] || { 公司代號: 1 }), codeKey: "公司代號", rows, more: false }) });
  });
}

async function openMkt(path, { width = 1280, touch = false, seed = null } = {}) {
  const ctx = await B.newContext({ viewport: { width, height: 860 }, hasTouch: touch, isMobile: touch, serviceWorkers: "block" });
  const { mock } = await import("./_harness.mjs");
  await mock(ctx);
  await mockMarketApis(ctx);
  if (seed) await ctx.addInitScript(s => { for (const [k, v] of Object.entries(s)) localStorage.setItem("kline:" + k, JSON.stringify(v)); }, seed);
  const p = await ctx.newPage(); const errs = []; p.on("pageerror", e => errs.push(e.message));
  await p.goto(`${S.url}/learner/${path}`, { waitUntil: "domcontentloaded" });
  return { ctx, p, errs };
}

test("台股大盤與國際總經：子導覽各司其職（含平級興櫃）、無跨分類冗餘按鈕、獨立記憶子分頁與深連結", async () => {
  const { ctx, p, errs } = await openMkt("index.html#market/tw", { width: 1280 });
  const f = await watchFrame(p);
  await f.waitForFunction(() => W.lt === "mkt" && W.mkReg === "tw", null, { timeout: 10000 });

  // IA-B 2.0：台股大盤顯示「大盤總覽／上市／櫃買／興櫃」4 項平級，不混入國際總經或官方公告
  assert.deepEqual(await f.$$eval("#lx .mkreg .mkseg button", L => L.map(b => b.textContent.trim())), ["大盤總覽", "上市", "櫃買", "興櫃"]);
  assert.deepEqual(await f.$$eval("#lx .mkreg .mkseg button", L => L.map(b => b.dataset.v)), ["tw", "lst", "otc", "esb"], "IA 台股大盤子頁順序與 MK_REGS 一致");

  // 切到興櫃 → 再切國際總經 → 切總經數據 → 切回台股大盤仍記得興櫃、切回國際總經仍記得總經數據
  await f.click('#lx [data-mk="mkReg"][data-v="esb"]');
  await f.waitForFunction(() => W.mkReg === "esb");
  assert.equal(await f.evaluate(() => JSON.parse(localStorage.getItem("kline:nav:v1:mktTw"))), "esb");
  await p.click('#zoneNav [data-zsub="global"]');
  await f.waitForFunction(() => W.lt === "mkt" && W.mkReg === "us", null, { timeout: 10000 });
  assert.deepEqual(await f.$$eval("#lx .mkreg .mkseg button", L => L.map(b => b.textContent.trim())), ["美股大盤", "原物料外匯", "總經消息", "總經數據", "預測市場"]);

  await f.click('#lx [data-mk="mkReg"][data-v="macro"]');
  await f.waitForFunction(() => W.mkReg === "macro");

  await p.click('#zoneNav [data-zsub="tw"]');
  await f.waitForFunction(() => W.mkReg === "esb", null, { timeout: 10000 });
  await p.click('#zoneNav [data-zsub="global"]');
  await f.waitForFunction(() => W.mkReg === "macro", null, { timeout: 10000 });

  // 深連結直達子視圖（含 market/tw/esb）
  await p.evaluate(() => goTab("market/tw/lst"));
  await f.waitForFunction(() => W.lt === "mkt" && W.mkReg === "lst", null, { timeout: 10000 });
  await p.evaluate(() => goTab("market/tw/esb"));
  await f.waitForFunction(() => W.lt === "mkt" && W.mkReg === "esb", null, { timeout: 10000 });
  await p.evaluate(() => goTab("market/global/poly"));
  await f.waitForFunction(() => W.lt === "mkt" && W.mkReg === "poly", null, { timeout: 10000 });
  assert.deepEqual(await p.evaluate(() => [CUR_ZONE, CUR_SUB]), ["market", "global"]);

  // 上市 → 籌碼卡片（otcGo）在 IA-B 模式下留於「市場 → 資金籌碼」而非跳離看盤
  await p.evaluate(() => goTab("market/tw/lst"));
  await f.waitForFunction(() => W.mkReg === "lst" && typeof otcMk === "function", null, { timeout: 10000 });
  await f.evaluate(() => otcMk("otcGo", "margin"));
  await f.waitForFunction(() => W.lt === "money" && W.mf.view === "inst" && W.mf.instSub === "margin", null, { timeout: 10000 });
  await p.waitForFunction(() => CUR_ZONE === "market" && CUR_SUB === "flow", null, { timeout: 10000 });

  await ctx.close(); assert.deepEqual(errs, []);
});

test("資金籌碼：整合動能矩陣／板塊排行／法人資券／籌碼動向／盤後籌碼榜（6 榜＋F5 還原），且絕不覆寫舊鍵", async () => {
  const { ctx, p, errs } = await openMkt("index.html#market/flow", { width: 1280, seed: { "watch:mfv": "rank", "nav:v1:afRank": "r:mcap" } });
  const f = await watchFrame(p);
  await f.waitForFunction(() => W.lt === "money" && document.querySelectorAll("#lx .scrseg [data-mv]").length === 5, null, { timeout: 10000 });
  assert.deepEqual(await f.$$eval("#lx .scrseg [data-mv]", L => L.map(b => b.textContent.trim())), ["動能矩陣", "板塊排行", "法人資券", "籌碼動向", "盤後籌碼榜"]);

  // 切換法人資券：驗證法人總表／三大法人歷史／融資融券／外資持股（含上市上櫃切換）
  await f.click('#lx .scrseg [data-mv="inst"]');
  await f.waitForSelector("#lx .flow-inst .aftbl", { timeout: 10000 });
  assert.match(await f.textContent("#lx .flow-inst"), /外資[\s\S]*投信[\s\S]*融資餘額[\s\S]*3132/);
  await f.click('#lx [data-flowinst="inst"]');
  await f.waitForFunction(() => W.mf.instSub === "inst");
  assert.match(await f.textContent("#lx .flow-inst"), /11\/24/);
  await f.click('#lx [data-flowinst="margin"]');
  await f.waitForFunction(() => W.mf.instSub === "margin");
  assert.match(await f.textContent("#lx .flow-inst"), /融資餘額\(億\)/);
  await f.click('#lx [data-flowinst="fr"]');
  await f.waitForFunction(() => /半導體業[\s\S]*台積電/.test($("#lx .flow-inst")?.innerText || ""), null, { timeout: 10000 });
  await f.click('#lx [data-affrm="上櫃"]');
  await f.waitForFunction(() => /電子零組件[\s\S]*元太/.test($("#lx .flow-inst")?.innerText || ""), null, { timeout: 10000 });

  // 切換籌碼動向：驗證臺指選擇權未平倉與最大痛點切換
  await f.click('#lx .scrseg [data-mv="chips"]');
  await f.click('#lx [data-flowchips="deriv"]'); // #471 G4：選擇權未平倉與最大痛點集中到「期權籌碼」
  await f.waitForSelector("#lx .txo .txo-r.mp", { timeout: 10000 });
  assert.match(await f.textContent("#lx"), /臺指選擇權未平倉分佈與最大痛點[\s\S]*23,500/);
  await f.click('#lx [data-txo="1"]');
  await f.waitForFunction(() => /12 月（月選）/.test($("#lx")?.innerText || ""));

  // 切換盤後籌碼榜（6 榜）：切換榜單與子分頁 [data-aft]、寫入 nav:v2:flowAfChip、絕不動 watch:mfv 與 nav:v1:afRank
  await f.click('#lx .scrseg [data-mv="afchips"]');
  await f.waitForSelector("#lx .flow-afchips .afrank tbody tr", { timeout: 10000 });
  assert.deepEqual(await f.$$eval("#lx [data-afchip]", L => L.map(b => b.dataset.afchip)), ["chips", "inst", "hold", "vs", "ty", "mg"]);
  await f.click('#lx [data-afchip="inst"]');
  await f.waitForFunction(() => W.mf.afChip === "inst", null, { timeout: 5000 });
  await f.click('#lx [data-aft="inst:tb"]');
  await f.waitForFunction(() => /聯發科/.test($("#lx .flow-afchips")?.innerText || ""), null, { timeout: 5000 });
  assert.equal(await f.evaluate(() => JSON.parse(localStorage.getItem("kline:nav:v1:flowv"))), "afchips");
  assert.equal(await f.evaluate(() => JSON.parse(localStorage.getItem("kline:nav:v2:flowAfChip"))), "inst");
  assert.equal(await f.evaluate(() => JSON.parse(localStorage.getItem("kline:watch:mfv"))), "rank", "絕不可覆寫既有 kline:watch:mfv");
  assert.equal(await f.evaluate(() => JSON.parse(localStorage.getItem("kline:nav:v1:afRank"))), "r:mcap", "絕不可覆寫既有 kline:nav:v1:afRank");

  // 籌碼動向 [data-tsel] 開個股抽屜
  await f.click('#lx .scrseg [data-mv="chips"]');
  await f.click('#lx [data-flowchips="overview"]'); // 借券、當沖等個股清單在籌碼總覽
  await f.waitForSelector('#lx [data-tsel="2330"]', { timeout: 10000 });
  await f.click('#lx [data-tsel="2330"]');
  await f.waitForFunction(() => W.sel === "2330", null, { timeout: 10000 });

  // 深連結直達與舊 #radar/* 相容
  await p.evaluate(() => goTab("market/flow/inst/margin"));
  await f.waitForFunction(() => W.lt === "money" && W.mf.view === "inst" && W.mf.instSub === "margin", null, { timeout: 10000 });
  await p.evaluate(() => goTab("market/flow/afchips/inst"));
  await f.waitForFunction(() => W.lt === "money" && W.mf.view === "afchips" && W.mf.afChip === "inst", null, { timeout: 10000 });
  await p.evaluate(() => goTab("radar/matrix"));
  await f.waitForFunction(() => W.lt === "money" && W.mf.view === "bubble", null, { timeout: 10000 });

  await ctx.close(); assert.deepEqual(errs, []);
});

test("官方公告：公告快覽／OpenAPI 原始表雙視圖整合、深連結與個股「看整份資料」導流", async () => {
  const { ctx, p, errs } = await openMkt("index.html#market/official", { width: 1280 });
  const f = await watchFrame(p);
  await f.waitForSelector("#lx .offbox", { timeout: 10000 });

  // 頂部僅顯示「公告快覽／OpenAPI 原始表」雙視圖，不再出現舊 9 項大盤列
  assert.deepEqual(await f.$$eval("#lx .mkreg .mkseg button", L => L.map(b => b.textContent.trim())), ["公告快覽", "OpenAPI 原始表"]);
  assert.match(await f.textContent("#lx .offbox"), /上市櫃每日重大訊息[\s\S]*台積電[\s\S]*公告董事會決議股利/);

  // 切到 OpenAPI 原始表：搜尋、選資料集、查個股、點代號開個股詳情
  await f.click('#lx [data-mk="offMode"][data-v="oapi"]');
  await f.waitForSelector("#lx .oalist button", { timeout: 10000 });
  await f.fill("#lx .oas", "股利分派");
  await f.click('#lx .oalist button[data-oads="上市|/opendata/t187ap45_L"]');
  await f.waitForSelector("#lx .oatbl td", { timeout: 10000 });
  assert.equal(await f.locator("#lx .oatbl tbody tr").count(), 2);
  await f.click('#lx .oatbl [data-tsel="2330"]');
  await f.waitForFunction(() => W.sel === "2330", null, { timeout: 10000 });

  // 個股「財務 → 官方資料 → 看整份資料 ›」在 IA-B 導回「市場 → 官方公告 → OpenAPI 原始表」
  await f.evaluate(() => { W.dsub.fin = "oapi"; setDtab("fin"); });
  await f.waitForSelector("#sxBox [data-oaopen]", { timeout: 10000 });
  await f.click("#sxBox [data-oaopen]");
  await f.waitForFunction(() => W.lt === "mkt" && W.mkReg === "off" && W.offMode === "oapi", null, { timeout: 10000 });
  await p.waitForFunction(() => CUR_ZONE === "market" && CUR_SUB === "official", null, { timeout: 10000 });

  // 深連結直達特定公告子頁（risk）與 OpenAPI（oapi）
  await p.evaluate(() => goTab("market/official/risk"));
  await f.waitForFunction(() => W.lt === "mkt" && W.mkReg === "off" && W.offMode === "ann" && OFFS().view === "risk", null, { timeout: 10000 });
  assert.match(await f.textContent("#lx .offbox"), /異常推介個股[\s\S]*長榮/);
  await p.evaluate(() => goTab("market/official/oapi"));
  await f.waitForFunction(() => W.lt === "mkt" && W.mkReg === "off" && W.offMode === "oapi", null, { timeout: 10000 });

  await ctx.close(); assert.deepEqual(errs, []);
});

test("6 斷點（375/390/430/768/834/1280）無橫向溢位與 44px 觸控目標＋獨立 watch.html 完整保護", async () => {
  for (const width of [375, 390, 430, 768, 834, 1280]) {
    const touch = width < 700;
    const { ctx, p, errs } = await openMkt("index.html#market/tw", { width, touch });
    const f = await watchFrame(p);
    await f.waitForFunction(() => W.lt === "mkt" && W.mkReg === "tw", null, { timeout: 10000 });
    assert.ok(await noHOverflow(p), `market/tw 外層 ${width}px 不可溢位`);
    if (touch) {
      const minH = await f.evaluate(() => Math.min(...[...document.querySelectorAll("#lx .mkreg .mkseg button")].map(b => Math.round(b.getBoundingClientRect().height))));
      assert.ok(minH >= 44, `market/tw 手機 ${width}px 子導覽觸控高須 >=44px（目前 ${minH}px）`);
    }
    await p.click('#zoneNav [data-zsub="flow"]');
    await f.waitForFunction(() => W.lt === "money", null, { timeout: 10000 });
    await f.click('#lx .scrseg [data-mv="chips"]');
    await f.click('#lx [data-flowchips="deriv"]');
    await f.waitForSelector("#lx .txo .txo-r.mp", { timeout: 10000 });
    assert.ok(await noHOverflow(p), `market/flow/chips 外層 ${width}px 不可溢位`);
    if (touch) {
      const minH = await f.evaluate(() => Math.min(...[...document.querySelectorAll("#lx .scrseg button")].map(b => Math.round(b.getBoundingClientRect().height))));
      assert.ok(minH >= 44, `market/flow 手機 ${width}px 子導覽觸控高須 >=44px（目前 ${minH}px）`);
    }
    await p.click('#zoneNav [data-zsub="official"]');
    await f.waitForSelector("#lx .offbox", { timeout: 10000 });
    assert.ok(await noHOverflow(p), `market/official 外層 ${width}px 不可溢位`);
    await ctx.close(); assert.deepEqual(errs, []);
  }

  // 獨立 watch.html PWA：完整保留舊 9 項大盤列與 2 項資金雷達頁籤，不受 IA-B 嵌入影響
  {
    const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 390, touch: true });
    await p.evaluate(() => setLt("mkt"));
    await p.waitForSelector("#lx .mkreg .mkseg button");
    assert.equal(await p.locator("#lx .mkreg .mkseg button:not(.segall)").count(), 9, "獨立 watch.html 保留完整 9 項大盤分頁");
    // #492：獨立版標籤與 IA 統一為「大盤總覽」；順序、分組標題固定，不含興櫃（P2-2）、含官方公告
    assert.deepEqual(await p.$$eval("#lx .mkreg .mkseg > :not(.segall)", L => L.map(b => (b.classList.contains("tgrp") ? "|" : b.dataset.v) + ":" + b.textContent.trim())),
      ["|:台股", "tw:大盤總覽", "lst:上市", "otc:櫃買", "off:官方公告", "|:國際", "us:美股大盤", "gl:原物料外匯", "|:總經", "news:總經消息", "macro:總經數據", "poly:預測市場"]);
    assert.equal(await p.locator('#lx .mkreg [data-v="esb"]').count(), 0, "獨立版不得出現興櫃");
    assert.equal(await p.locator('#lx .mkreg [data-v="off"]').count(), 1, "獨立版保留官方公告");
    await p.evaluate(() => setLt("money"));
    await p.waitForSelector("#lx .scrseg [data-mv]");
    assert.deepEqual(await p.$$eval("#lx .scrseg [data-mv]", L => L.map(b => b.textContent.trim())), ["動能矩陣", "排行"]);
    await ctx.close(); assert.deepEqual(errs, []);
  }
});

// #492：大盤子頁清單收斂成 MK_REGS 單一來源；IA 與獨立版只差 esb／off，白名單都由同一張表導出，index.html 舊偏好轉址的國際 key 要同步
test("MK_REGS 單一來源：IA／獨立版清單差集只有 esb、off，白名單與選單一致，index.html 國際 key 同步", async () => {
  const { ctx, p, errs } = await openMkt("index.html#market/tw", { width: 1280 });
  const f = await watchFrame(p);
  await f.waitForFunction(() => W.lt === "mkt" && W.mkReg === "tw", null, { timeout: 10000 });
  const M = await f.evaluate(() => ({ regs: MK_REGS, tw: MK_TW_KEYS, twSa: MK_TW_SA_KEYS, gl: MK_GL_KEYS, ia: MK_IA_KEYS, sa: MK_SA_KEYS, twOpts: MK_TW_OPTS, glOpts: MK_GL_OPTS, saOpts: MK_SA_OPTS }));
  await ctx.close(); assert.deepEqual(errs, []);
  const keys = M.regs.map(x => x.k);
  assert.equal(new Set(keys).size, keys.length, "MK_REGS key 不可重複");
  const iaShown = [...M.twOpts, ...M.glOpts].map(x => x[0]), saShown = M.saOpts.filter(x => x[0] !== "|").map(x => x[0]);
  const diff = [...iaShown.filter(k => !saShown.includes(k)), ...saShown.filter(k => !iaShown.includes(k))].sort();
  assert.deepEqual(diff, ["esb", "off"], "IA 子導覽與獨立版大盤列只差興櫃（IA 才有）與官方公告（IA 另有專區）");
  assert.deepEqual(M.twOpts.map(x => x[0]), M.tw, "IA 台股白名單＝IA 台股選單");
  assert.deepEqual(M.glOpts.map(x => x[0]), M.gl, "國際白名單＝國際選單");
  assert.deepEqual(saShown, M.sa, "獨立版白名單＝獨立版選單");
  assert.deepEqual(M.twSa, M.tw.filter(k => k !== "esb"), "獨立版台股白名單＝IA 台股白名單去掉興櫃");
  assert.deepEqual(M.ia, keys, "IA 白名單涵蓋全部子頁");
  assert.ok(!M.sa.includes("esb") && !M.twSa.includes("esb"), "P2-2：獨立版白名單不得含 esb");
  assert.equal(M.twOpts.find(x => x[0] === "tw")[1], M.saOpts.find(x => x[0] === "tw")[1], "兩邊標籤一致");
  assert.equal(M.twOpts.find(x => x[0] === "tw")[1], "大盤總覽");
  // learner/index.html 舊偏好（watch:mkReg）轉址用的國際 key 與 watch.html 的 MK_GL_KEYS 相同
  const idx = readFileSync(new URL("../../learner/index.html", import.meta.url), "utf8");
  const m = idx.match(/const r = store\.get\("watch:mkReg", "tw"\);[\s\S]{0,300}?return r === "off" \? "market\/official" : (\[[^\]]*\])\.includes\(r\) \? "market\/global"/);
  assert.ok(m, "找不到 index.html 舊偏好轉址的國際 key 清單");
  assert.deepEqual(JSON.parse(m[1]).sort(), [...M.gl].sort(), "index.html 與 watch.html 國際 key 相同");
});

test("P2-2 回歸（#492）：獨立 watch.html 舊值 esb 回落大盤總覽、點 esb 與 navApply esb 都不寫入 watch:mkReg", async () => {
  const ctx = await B.newContext({ viewport: { width: 390, height: 860 }, serviceWorkers: "block" });
  await mockMarketApis(ctx);
  await ctx.addInitScript(() => { localStorage.setItem("kline:watch:onbOff", "true"); localStorage.setItem("kline:watch:lt", JSON.stringify("mkt")); localStorage.setItem("kline:watch:mkReg", JSON.stringify("esb")); });
  const p = await ctx.newPage(); const errs = []; p.on("pageerror", e => errs.push(e.message));
  await p.goto(`${S.url}/learner/watch.html`, { waitUntil: "domcontentloaded" });
  await p.waitForFunction(() => typeof W === "object" && W.lt === "mkt");
  assert.equal(await p.evaluate(() => W.mkReg), "tw", "獨立版讀到舊的 esb 要回落 tw");
  await p.evaluate(() => localStorage.setItem("kline:watch:mkReg", JSON.stringify("lst")));
  // 模擬有人塞進一顆 data-v="esb" 的大盤按鈕：獨立版不得切換、不得寫入
  await p.evaluate(() => { const b = document.createElement("button"); b.dataset.mk = "mkReg"; b.dataset.v = "esb"; b.id = "esbProbe"; document.querySelector("#lx").prepend(b); });
  await p.click("#esbProbe");
  assert.equal(await p.evaluate(() => W.mkReg), "tw");
  assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem("kline:watch:mkReg"))), "lst", "點 esb 不可寫入 watch:mkReg");
  await p.evaluate(() => navApply({ lt: "mkt", mk: "esb" }, 0));
  assert.notEqual(await p.evaluate(() => W.mkReg), "esb", "返回鍵還原 esb 也不可在獨立版生效");
  assert.notEqual(await p.evaluate(() => JSON.parse(localStorage.getItem("kline:watch:mkReg"))), "esb");
  await ctx.close(); assert.deepEqual(errs, []);
});

// #492：大盤總覽的委買委賣、融資融券、三大法人都是上市資料，標題要寫明。
// 任務 C 階段 2：上櫃另有「三大法人買賣超（上櫃）」（億元）與「融資融券（上櫃）」（張）區塊（/api/tpexinsti），取代原本「上櫃…目前未提供大盤合計」兩句加註
for (const width of [390, 1280]) test(`大盤總覽 ${width}px：委買委賣／融資融券／三大法人標題含「上市」，上櫃分開顯示各標單位，且不溢出`, async () => {
  const touch = width < 700;
  const ctx = await B.newContext({ viewport: { width, height: 860 }, hasTouch: touch, isMobile: touch, serviceWorkers: "block" });
  await mockMarketApis(ctx);
  await ctx.route("**/api/market**", r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, source: "測試", date: today, indices: [], inst: { date: today, foreign: 120.5, trust: 18.2, dealer: -5.4, total: 133.3 } }) }));
  await ctx.route("**/api/mktstats**", r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, at: Date.now(), orders: { date: today, time: "13:30:00", bidVol: 5200000, bidCnt: 1200000, askVol: 4800000, askCnt: 1100000, dealVol: 3000000, dealCnt: 900000, dealAmt: 3500 }, margin: { date: today, finBal: 3200.5, finChg: 12.3, shortBal: 210000, shortChg: -1200 } }) }));
  await ctx.route("**/api/tpexinsti**", r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, market: "上櫃", missing: [], datesMatch: true, inst: { date: today, unit: "億元", foreign: 7.25, trust: 1.1, dealer: -0.4, total: 7.95 }, margin: { date: today, unit: "張", finBal: 1234567, finChg: 2345, shortBal: 45678, shortChg: -890 } }) }));
  await ctx.addInitScript(() => localStorage.setItem("kline:watch:onbOff", "true"));
  const p = await ctx.newPage(); const errs = []; p.on("pageerror", e => errs.push(e.message));
  await p.goto(`${S.url}/learner/index.html#market/tw`, { waitUntil: "domcontentloaded" });
  const f = await watchFrame(p);
  await f.waitForFunction(() => W.lt === "mkt" && W.mkReg === "tw" && /融資融券（上市）/.test(document.querySelector("#lx")?.textContent || "") && /1,234,567 張/.test(document.querySelector("#lx")?.textContent || ""), null, { timeout: 10000 });
  const h3 = await f.$$eval("#lx section.mk > h3", L => L.map(h => h.firstChild?.textContent?.trim() || ""));
  for (const t of ["委買委賣（上市）", "融資融券（上市）", "三大法人買賣超（上市）"]) assert.ok(h3.some(x => x.startsWith(t)), `h3 要有「${t}」（目前：${h3.join("、")}）`);
  assert.ok(!h3.some(x => /^(委買委賣|融資融券)$/.test(x)), "不可再有沒標市場的委買委賣／融資融券標題");
  const secText = re => f.$$eval("#lx section.mk", (L, src) => L.filter(s => new RegExp(src).test(s.querySelector("h3")?.textContent || "")).map(s => s.textContent), re);
  const inst = await secText("^三大法人買賣超（上市）"), mg = await secText("^融資融券（上市）");
  assert.equal(inst.length, 1); assert.equal(mg.length, 1);
  // 上櫃有資料時顯示上櫃區塊，不再出現「目前未提供大盤合計」加註；上市數字不含上櫃（不加總）
  assert.doesNotMatch(inst[0] + mg[0], /未提供大盤合計|上櫃法人、資券/);
  assert.match(inst[0], /\+120\.50 億/); assert.match(mg[0], /3,200\.5 億/); assert.match(mg[0], /210,000 張/);
  const oInst = await secText("^三大法人買賣超（上櫃）"), oMg = await secText("^融資融券（上櫃）");
  assert.equal(oInst.length, 1, "要有上櫃三大法人區塊"); assert.equal(oMg.length, 1, "要有上櫃融資融券區塊");
  assert.match(oInst[0], /\+7\.25 億/); assert.match(oInst[0], /單位：億元/); assert.doesNotMatch(oInst[0], /張/);
  assert.match(oMg[0], /1,234,567 張/); assert.match(oMg[0], /單位：張/);
  assert.ok(h3.findIndex(x => x.startsWith("三大法人買賣超（上市）")) + 1 === h3.findIndex(x => x.startsWith("三大法人買賣超（上櫃）")), "上櫃法人緊接在上市之後");
  assert.ok(await noHOverflow(p), `market/tw 外層 ${width}px 不可溢位`);
  assert.ok(await f.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `大盤頁 iframe ${width}px 不可溢位`);
  await ctx.close(); assert.deepEqual(errs, []);
});

// Owner 回報（2026-12-10）：獨立版開 #market/tw/esb 後重新整理，網址還停在 IA 專用的 esb、storage 卻是 otc。
// 網址進入的路由也要套 esb 護欄：退回獨立版有效子頁（櫃買 › 興櫃 EPS），網址用 replaceState 改成 #market/tw/otc/esb（不多一筆上一頁），storage 不寫 esb
test("獨立 watch.html 直接開 #market/tw/esb 與重新整理：網址、畫面都退回櫃買 › 興櫃 EPS，不多歷史、不寫 esb", async () => {
  const land = async p => {
    await p.waitForFunction(() => W.lt === "mkt" && W.mkReg === "otc" && typeof OTC === "function" && OTC("otc").view === "esb" && !!document.querySelector('#lx .mkreg [data-v="otc"][aria-pressed="true"]'), null, { timeout: 10000 });
    return p.evaluate(() => ({ hash: location.hash, hist: history.length, mk: W.mkReg, ls: JSON.parse(localStorage.getItem("kline:watch:mkReg")), pressed: [...document.querySelectorAll('#lx .mkreg [aria-pressed="true"]')].map(b => b.dataset.v), esbBtn: document.querySelectorAll('#lx .mkreg [data-v="esb"]').length }));
  };
  // 基準：本來就有效的 #market/tw/otc/esb 不改網址
  let base;
  { const { ctx, p, errs } = await open(B, S.url, "watch.html#market/tw/otc/esb", { width: 1280 });
    base = await land(p); assert.equal(base.hash, "#market/tw/otc/esb"); await ctx.close(); assert.deepEqual(errs, []); }
  for (const width of [390, 1280]) {
    const { ctx, p, errs } = await open(B, S.url, "watch.html#market/tw/esb", { width, touch: width < 700 });
    for (const step of ["直接開", "重新整理"]) {
      if (step === "重新整理") await p.reload({ waitUntil: "domcontentloaded" });
      const r = await land(p);
      assert.equal(r.hash, "#market/tw/otc/esb", `${width}px ${step}：網址要退回有效子頁`);
      assert.equal(r.hist, base.hist, `${width}px ${step}：改網址用 replaceState，不可多一筆上一頁`);
      assert.deepEqual(r.pressed, ["otc"], `${width}px ${step}：畫面停在櫃買`);
      assert.equal(r.esbBtn, 0, `${width}px ${step}：獨立版沒有興櫃子頁`);
      assert.equal(r.ls, "otc", `${width}px ${step}：P2-2 storage 不寫 esb`);
    }
    await ctx.close(); assert.deepEqual(errs, []);
  }
});
