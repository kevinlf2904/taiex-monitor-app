// IA-B Phase 4 整合驗收：
// 1. 全站五區 × 24 個二級入口＋實戰練習 3 子模式完整導覽與 popstate／hashchange 回歸
// 2. 全套既有 localStorage 鍵（導覽偏好＋帳本／庫存／學習紀錄）零覆寫相容矩陣
// 3. index ↔ watchFrame ↔ savingsFrame 雙向 postMessage 通訊、隱藏高度防呆與來源安全邊界
// 4. PWA manifest、sw.js siteUrl 保護、推播深連結（./watch.html、./watch.html#monitor）與獨立 watch.html／savings.html 保護
// 5. 6 斷點（375/390/430/768/834/1280）跨區巡檢（溢位／44px 觸控／單列黏性／不遮擋不裁切）與全鍵盤焦點流
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import vm from "node:vm";
import { chromium, serve, open, mock, watchFrame, noHOverflow } from "./_harness.mjs";

const ROOT = resolve(import.meta.dirname, "../..");
const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

async function openQa(path, { width = 1280, touch = false, seed = null, sw = false } = {}) {
  const ctx = await B.newContext({ viewport: { width, height: 860 }, hasTouch: touch, isMobile: touch, serviceWorkers: sw ? "allow" : "block" });
  await ctx.addInitScript(() => { try { localStorage.setItem("kline:watch:onbOff", "true"); } catch {} });
  if (seed) await ctx.addInitScript(s => { for (const [k, v] of Object.entries(s)) localStorage.setItem("kline:" + k, JSON.stringify(v)); }, seed);
  await mock(ctx);
  const p = await ctx.newPage(); const errs = [];
  p.on("pageerror", e => errs.push(e.message));
  await p.goto(`${S.url}/learner/${path}`, { waitUntil: "domcontentloaded" });
  await p.waitForFunction(() => typeof CUR_ZONE === "string", null, { timeout: 10000 });
  return { ctx, p, errs };
}

test("Phase 4.1：五區 × 24 個二級入口＋實戰練習 3 子模式完整導覽與 popstate／hashchange 回歸", async () => {
  const { ctx, p, errs } = await openQa("index.html", { width: 1280 });
  const f = await watchFrame(p);

  const EXPECT = {
    market: {
      labels: ["今日市場", "台股大盤", "市場排行", "國際總經", "資金籌碼", "官方公告"],
      subs: [["today", "today"], ["tw", "mkt"], ["rank", "rank"], ["global", "mkt"], ["flow", "money"], ["official", "mkt"]],
    },
    watch: {
      labels: ["自選清單", "監控與提醒", "ETF", "盯盤工具"],
      subs: [["list", "watch"], ["monitor", "mon"], ["etf", "etf"], ["tools", "tools"]],
    },
    research: {
      labels: ["選股", "財報", "供應鏈", "機構與大戶申報", "財經節目"],
      subs: [["screen", "screen"], ["earnings", "earn"], ["supply", "ind"], ["congress", "cong"], ["podcast", "pod"]],
    },
    asset: {
      labels: ["總覽與持股", "績效與風控", "股利與稅務", "交易與論點", "存股規劃"],
      subs: [["overview", "hold"], ["risk", "hold"], ["dividend", "hold"], ["journal", "hold"], ["savings", null]],
    },
  };

  assert.deepEqual(await p.$$eval(".tabs [role=tab]", L => L.map(b => b.textContent.trim())), ["市場", "自選", "研究", "資產", "學堂"]);

  for (const [zone, spec] of Object.entries(EXPECT)) {
    await p.click(`#tab-btn-${zone}`);
    assert.deepEqual(await p.$$eval("#zoneNav [role=tab]", L => L.map(b => b.textContent.trim())), spec.labels, `${zone} 二級入口清單`);
    for (const [sub, wantLt] of spec.subs) {
      await p.click(`#zoneNav [data-zsub="${sub}"]`);
      assert.deepEqual(await p.evaluate(() => [CUR_ZONE, CUR_SUB, $(`#tab-btn-${CUR_ZONE}`).getAttribute("aria-selected")]), [zone, sub, "true"], `${zone}/${sub}`);
      if (wantLt) {
        await f.waitForFunction(lt => W.lt === lt, wantLt, { timeout: 10000 });
      } else {
        assert.equal(await p.evaluate(() => $("#view-savings").hidden), false, "存股規劃顯示 #view-savings");
      }
    }
  }

  // 學堂 4 個二級入口＋實戰練習 3 子模式
  await p.click("#tab-btn-school");
  assert.deepEqual(await p.$$eval("#schoolNav [role=tab]", L => L.map(b => b.textContent.trim())), ["課程", "圖表實驗室", "AI 截圖診斷", "實戰練習"]);
  for (const sub of ["learn", "lab", "shot"]) {
    await p.click(`#schoolNav [data-tab="${sub}"]`);
    assert.deepEqual(await p.evaluate(s => [CUR_ZONE, CUR_SUB, $(`#view-${s}`).hidden, $("#practiceNav").hidden], sub), ["school", sub, false, true], `school/${sub}`);
  }
  await p.click('#schoolNav [data-tab="practice"]');
  assert.deepEqual(await p.$$eval("#practiceNav [role=tab]", L => L.map(b => b.textContent.trim())), ["判讀挑戰", "觀念測驗", "畫線練習"]);
  for (const mode of ["challenge", "quiz", "draw"]) {
    await p.click(`#practiceNav [data-tab="${mode}"]`);
    assert.deepEqual(await p.evaluate(m => [CUR_ZONE, CUR_SUB, $(`#view-${m}`).hidden, $("#practiceNav").hidden], mode), ["school", mode, false, false], `practice/${mode}`);
  }

  // 瀏覽器上一頁（popstate）：draw → quiz
  await p.goBack();
  await p.waitForFunction(() => CUR_ZONE === "school" && CUR_SUB === "quiz", null, { timeout: 10000 });
  assert.equal(await p.evaluate(() => $("#view-quiz").hidden), false);

  // 直接變更 hash（hashchange）：#research/congress
  await p.evaluate(() => { location.hash = "#research/congress"; });
  await p.waitForFunction(() => CUR_ZONE === "research" && CUR_SUB === "congress", null, { timeout: 10000 });
  await f.waitForFunction(() => W.lt === "cong", null, { timeout: 10000 });

  await ctx.close(); assert.deepEqual(errs, []);
});

test("Phase 4.2：localStorage 完整舊鍵相容性、外資持股分鍵與稅務排除未套用交易", async () => {
  const LEGACY_SEED = {
    tab: "watch",
    schoolTab: "quiz",
    "watch:lt": "mkt",
    "watch:lt:intel": "cong",
    "watch:mkReg": "us",
    "watch:hv": "risk",
    "watch:mfv": "rank",
    "watch:scrg": "kline",
    "watch:er": { reg: "us", view: "rev", usv: "recent", rk: {}, mk: "全部", min: true, big: true, ind: "" },
    "watch:af": "inst",
    "watch:affrm": "上櫃",
    "watch:hold": { 2330: { sh: 1000, cost: 500, d: "2025-01-02" } },
    "pf:v1": {
      v: 1, method: "avg",
      transactions: [
        { id: "b1", v: 1, date: "2025-01-05", type: "buy", symbol: "2330", market: "tw", currency: "TWD", shares: 1000, price: 500, fee: 712, tax: 0 },
        { id: "s_err", v: 1, date: "2025-06-10", type: "sell", symbol: "2330", market: "tw", currency: "TWD", shares: 5000, price: 600, fee: 999, tax: 888 },
      ],
      at: "2025-01-05T00:00:00Z",
    },
    "pf:recon:v1": { v: 1, last: "2025-02-01" },
    doneIds: ["l1", "l2"],
    wrongQ: { 0: { n: 1, at: "2026-10-01", box: 1, due: "2099-01-01" } },
    chWrong: [{ s: 123, dir: "up", at: "2026-10-01", box: 0, due: "2099-01-01" }],
    drawHist: [{ t: "sup", s: 88, at: "2026-10-01" }],
    dailyStreak: { last: "2026-12-01", n: 4, best: 7 },
  };
  const { ctx, p, errs } = await openQa("index.html", { width: 1280, seed: LEGACY_SEED });
  const f = await watchFrame(p);

  // 既有偏好 tab="watch" + watch:lt="mkt" + watch:mkReg="us" 無損映射到「市場 → 國際總經」
  assert.deepEqual(await p.evaluate(() => [CUR_ZONE, CUR_SUB]), ["market", "global"]);
  await f.waitForFunction(() => W.lt === "mkt" && W.mkReg === "us", null, { timeout: 10000 });

  // 跨五區操作所有主要與次級切換（含台股大盤／市場排行／國際總經／官方公告／資金籌碼→法人→外資持股／選股／財報／資產→年度報稅彙整／學堂實戰練習）
  await p.click('#zoneNav [data-zsub="tw"]');
  await f.waitForFunction(() => W.lt === "mkt" && ["tw", "lst", "otc", "esb"].includes(W.mkReg), null, { timeout: 10000 });
  await f.click('#lx [data-mk="mkReg"][data-v="otc"]');
  await p.click('#zoneNav [data-zsub="rank"]');
  await f.waitForFunction(() => W.lt === "rank", null, { timeout: 10000 });
  await p.click('#zoneNav [data-zsub="official"]');
  await f.waitForFunction(() => W.lt === "mkt" && W.mkReg === "off", null, { timeout: 10000 });
  await p.click('#zoneNav [data-zsub="flow"]');
  await f.waitForFunction(() => W.lt === "money", null, { timeout: 10000 });
  // Codex 審查 PR #453 P2／P3：資金籌碼 → 法人 → 外資持股首次唯讀相容舊 watch:affrm="上櫃"，切換「上市」時只寫 nav:v1:afFrM
  await f.click('#lx [data-mv="inst"]');
  await f.waitForSelector('#lx [data-flowinst="fr"]', { timeout: 10000 });
  await f.click('#lx [data-flowinst="fr"]');
  await f.waitForSelector('#lx [data-affrm="上市"]', { timeout: 10000 });
  assert.equal(await f.getAttribute('#lx [data-affrm="上櫃"]', "aria-pressed"), "true", "IA-B 外資持股首次應唯讀相容舊鍵 watch:affrm");
  await f.click('#lx [data-affrm="上市"]');
  await f.waitForFunction(() => W.afFrM === "上市", null, { timeout: 10000 });

  await p.click("#tab-btn-watch");
  await p.click('#zoneNav [data-zsub="tools"]');

  await p.click("#tab-btn-research");
  await f.waitForFunction(() => W.lt === "screen", null, { timeout: 10000 });
  await p.click('#zoneNav [data-zsub="earnings"]');
  await f.waitForFunction(() => W.lt === "earn", null, { timeout: 10000 });

  await p.click("#tab-btn-asset");
  await f.waitForFunction(() => W.lt === "hold", null, { timeout: 10000 });
  await p.click('#zoneNav [data-zsub="dividend"]');
  // Codex 審查 PR #453 P2／P3：年度報稅彙整頁顯示資料不完整提醒，且手續費／證交稅小計排除未套用超賣交易（999／888），只留已套用買進費用 712／0
  await f.waitForSelector('#lx [data-lg="view"][data-v="tax"]', { timeout: 10000 });
  await f.click('#lx [data-lg="view"][data-v="tax"]');
  await f.waitForSelector("#lx .rpttax .rpttx-incomplete", { timeout: 10000 });
  const taxCheck = await f.evaluate(() => {
    const T = W.rptTax, R = KLTaxRpt.build({ L: T.L, txs: T.txs, year: T.y, fx: T.fx });
    return { text: $("#lx .rpttax").textContent, fees: R.tw.fees, tradeTax: R.tw.tradeTax, sold: R.tw.sold, inc: R.incomplete.any };
  });
  assert.equal(taxCheck.inc, true, "有超賣錯誤交易時須標示資料不完整");
  assert.deepEqual([taxCheck.fees, taxCheck.tradeTax, taxCheck.sold], [712, 0, 0], "報稅小計須排除未套用超賣交易的費用與賣出金額");
  assert.match(taxCheck.text, /712／0/, "畫面手續費／證交稅須顯示 712／0");
  assert.doesNotMatch(taxCheck.text, /1,711|888/, "畫面不得把未套用超賣交易的 999／888 混入小計");

  await p.click('#zoneNav [data-zsub="journal"]');
  await p.click('#zoneNav [data-zsub="savings"]');

  await p.click("#tab-btn-school");
  await p.click('#schoolNav [data-tab="practice"]');
  await p.click('#practiceNav [data-tab="draw"]');
  await p.waitForFunction(() => dr.D, null, { timeout: 15000 });

  // 嚴格驗證：全部 19 個既有導覽與使用者資料鍵皆原封不動，僅新增獨立 nav:v1:* 鍵
  const actual = await p.evaluate(keys => Object.fromEntries(keys.map(k => [k, JSON.parse(localStorage.getItem("kline:" + k))])), Object.keys(LEGACY_SEED));
  for (const [k, want] of Object.entries(LEGACY_SEED)) {
    assert.deepEqual(actual[k], want, `舊鍵 kline:${k} 絕不可被清除或改寫`);
  }
  const navKeys = await p.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith("kline:nav:v1:")).sort());
  assert.ok(navKeys.includes("kline:nav:v1:zone") && navKeys.includes("kline:nav:v1:subs") && navKeys.includes("kline:nav:v1:practice") && navKeys.includes("kline:nav:v1:mktTw") && navKeys.includes("kline:nav:v1:afFrM"), `應寫入獨立版本鍵：${navKeys.join(", ")}`);
  assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem("kline:nav:v1:afFrM"))), "上市");

  await ctx.close(); assert.deepEqual(errs, []);
});

test("Phase 4.3：iframe 雙向 postMessage 通訊、open-savings 嚴格白名單、WATCH_QUEUE 預載競態與來源安全邊界", async () => {
  const { ctx, p, errs } = await openQa("index.html#market/today", { width: 1280 });
  const f = await watchFrame(p);
  await f.waitForFunction(() => W.lt === "today", null, { timeout: 10000 });

  // 1. index → watchFrame：#mktChip 原地打開 T00、不換區（#457 B-04），且在同區再點一次 #tab-btn-market 觸發 watch-home 關個股抽屜
  await p.waitForSelector("#mktChip:not([hidden])", { timeout: 10000 });
  await p.click("#mktChip");
  await f.waitForFunction(() => W.sel === "T00" && $("#main").classList.contains("show-detail"), null, { timeout: 10000 });
  assert.deepEqual(await p.evaluate(() => [CUR_ZONE, CUR_SUB]), ["market", "today"]);
  await p.click("#tab-btn-market");
  await f.waitForFunction(() => !$("#main").classList.contains("show-detail"), null, { timeout: 10000 });

  // 2. watchFrame → index：open-shot 帶個股代號進 AI 截圖診斷
  await f.evaluate(() => post({ type: "open-shot", code: "2330" }));
  await p.waitForFunction(() => CUR_ZONE === "school" && CUR_SUB === "shot" && $("#realCode").value === "2330", null, { timeout: 10000 });

  // 3. 安全邊界（ChatGPT 審查 PR #453 P2）：savingsFrame 尚未初始化前，帶有合法 sec= 前綴但混入 add/r/crash、重複鍵、未知區段或空數值的 open-savings 全部拒絕，不得導頁也不得寫入存股資料
  await p.click("#tab-btn-asset");
  await f.waitForFunction(() => W.lt === "hold", null, { timeout: 10000 });
  assert.equal(await p.evaluate(() => !!inited.savings), false);
  for (const badQ of [
    "sec=tax&div=60000&add=9955%20Test&r=12.3&crash=33",
    "sec=tax&sec=sim",
    "sec=evil&div=100",
    "add=9955%20Test&sec=tax",
    "add=9955%20Test&r=&crash=33",
    "javascript:alert(1)",
  ]) {
    await f.evaluate(q => post({ type: "open-savings", q }), badQ);
  }
  await p.waitForTimeout(200);
  assert.deepEqual(await p.evaluate(() => [CUR_ZONE, CUR_SUB, !!inited.savings, $("#savingsFrame").getAttribute("src") || ""]), ["asset", "overview", false, ""], "混雜或非法 open-savings 參數不可載入 savingsFrame");
  assert.equal(await p.evaluate(() => (localStorage.getItem("kline:sav") || "").includes("9955")), false, "非法 open-savings 絕不可寫入存股資料");

  // 4. watchFrame → index → savingsFrame：合法 open-savings（sec=tax&div=60000）跳至資產→存股規劃實拿股息試算
  await f.evaluate(() => post({ type: "open-savings", q: "sec=tax&div=60000" }));
  await p.waitForFunction(() => CUR_ZONE === "asset" && CUR_SUB === "savings" && !$("#view-savings").hidden, null, { timeout: 10000 });
  await p.waitForSelector('#savingsFrame[src*="savings.html"]', { timeout: 10000 });
  const sf = await (await p.$("#savingsFrame")).contentFrame();
  await sf.waitForFunction(() => document.getElementById("tx-div")?.value === "60000", null, { timeout: 10000 });
  await p.waitForFunction(() => parseInt($("#savingsFrame").style.height || "0", 10) >= 600, null, { timeout: 10000 });
  const savHBefore = await p.evaluate(() => parseInt($("#savingsFrame").style.height || "0", 10));

  // 5. 離開存股規劃並由統一設定切換主題為淺色＋宋體：隱藏中 savingsFrame 高度不可塌成 400px，回切後主題與畫布寬度皆同步正常
  await p.click("#tab-btn-market");
  assert.equal(await p.evaluate(() => $("#view-savings").hidden), true);
  await p.click("#settingsBtn");
  await p.click('#settingsDialog [data-spt="light"]');
  await p.click('#settingsDialog [data-spf="song"]');
  await p.click('#settingsDialog [data-sp="x"]');
  await p.waitForTimeout(250);
  assert.equal(await p.evaluate(() => parseInt($("#savingsFrame").style.height || "0", 10)), savHBefore, "隱藏期間 savingsFrame 高度絕不可被 0 高度回報縮回 400px");
  assert.deepEqual(await f.evaluate(() => [document.documentElement.dataset.theme, document.documentElement.dataset.font]), ["light", "song"], "watchFrame 即時同步主題與字體");

  await p.click("#tab-btn-asset");
  await p.click('#zoneNav [data-zsub="savings"]');
  await p.waitForTimeout(250);
  assert.deepEqual(await sf.evaluate(() => [document.documentElement.dataset.theme, document.documentElement.dataset.font]), ["light", "song"], "savingsFrame 即時同步主題與字體");
  assert.ok((await p.evaluate(() => parseInt($("#savingsFrame").style.height || "0", 10))) >= 600, "回到存股規劃後高度維持正常");
  assert.ok((await sf.evaluate(() => document.querySelector(".wrap").getBoundingClientRect().width)) > 300, "存股頁內容寬度正常");

  // 6. 安全邊界：偽造來源（e.source !== iframe.contentWindow）的 postMessage 全部拒絕
  await p.evaluate(() => {
    window.postMessage({ type: "open-shot", code: "2317" }, location.origin);
    window.postMessage({ type: "open-savings", q: "sec=tax&div=999999" }, location.origin);
    window.postMessage({ type: "watch-ia-at", zone: "research", sub: "podcast", seq: 999999 }, location.origin);
    window.postMessage({ type: "savings-height", h: 120 }, location.origin);
    window.postMessage({ type: "watch-height", h: 120 }, location.origin);
  });
  await p.waitForTimeout(200);
  assert.deepEqual(await p.evaluate(() => [CUR_ZONE, CUR_SUB]), ["asset", "savings"], "偽造來源訊息不得切換導覽狀態");
  assert.ok((await p.evaluate(() => parseInt($("#savingsFrame").style.height || "0", 10))) >= 600, "偽造 savings-height 不得改動 iframe 高度");
  assert.equal(await sf.evaluate(() => document.getElementById("tx-div")?.value), "60000", "偽造 open-savings 不得覆寫股息試算值");

  // 7. savingsFrame 已初始化後，混入未允許參數的 open-savings 仍須拒絕；合法 add= 才允許寫入標的
  await f.evaluate(() => post({ type: "open-savings", q: "sec=tax&div=77777&add=9955%20Test&r=12.3&crash=33" }));
  await f.evaluate(() => post({ type: "open-savings", q: "javascript:alert(1)" }));
  await p.waitForTimeout(150);
  assert.equal(await sf.evaluate(() => document.getElementById("tx-div")?.value), "60000");
  assert.equal(await p.evaluate(() => (localStorage.getItem("kline:sav") || "").includes("9955")), false, "已初始化後混雜 open-savings 亦不得寫入存股資料");

  await f.evaluate(() => post({ type: "open-savings", q: "add=0050%20%E5%85%83%E5%A4%A7%E5%8F%B0%E7%81%A350&r=12.3&crash=33" }));
  await p.waitForFunction(() => SAV_READY === true, null, { timeout: 10000 });
  const sf2 = await (await p.$("#savingsFrame")).contentFrame();
  await sf2.waitForFunction(() => document.querySelector(".addnote")?.textContent.includes("0050 元大台灣50"), null, { timeout: 10000 });
  assert.match(await sf2.textContent(".addnote"), /12\.3%.*33%/, "合法 add/r/crash 應正常新增並設為主要標的");

  await ctx.close(); assert.deepEqual(errs, []);

  // 8. WATCH_QUEUE 預載競態回歸（ChatGPT 審查 PR #453 P3）：攔截延遲首次 watch.html 載入，驗證載入前連續呼叫 openWatchTab／openWatch／topSearch 依序排隊並在 load 後有序執行、不被舊啟動路由覆蓋
  const qCtx = await B.newContext({ viewport: { width: 1280, height: 860 }, serviceWorkers: "block" });
  let releaseWatch = null;
  const watchGate = new Promise(r => { releaseWatch = r; });
  try {
    await qCtx.addInitScript(() => { try { localStorage.setItem("kline:watch:onbOff", "true"); } catch {} });
    await mock(qCtx);
    await qCtx.route("**/learner/watch.html*", async route => { await watchGate; await route.continue(); });
    const qp = await qCtx.newPage(), qErrs = [];
    qp.on("pageerror", e => qErrs.push(e.message));
    await qp.goto(`${S.url}/learner/index.html#market/today`, { waitUntil: "domcontentloaded" });
    await qp.waitForFunction(() => typeof CUR_ZONE === "string" && inited.watch === true, null, { timeout: 10000 });

    assert.equal(await qp.evaluate(() => WATCH_READY), false, "放行前 watchFrame 必須維持尚未就緒");
    const queued = await qp.evaluate(() => {
      openWatchTab("tools");
      goTab("watch/list"); // 看盤區已顯示：openWatch 原地開個股、不再自行切區（#457 B-04），所以先明確切到自選
      openWatch("2330");
      sendWatch({ type: "watch-lt", l: "__search" });
      return {
        ready: WATCH_READY,
        items: WATCH_QUEUE.map(m => [m.type, m.route || m.code || m.l || "", m.seq || 0]),
      };
    });
    assert.equal(queued.ready, false);
    assert.deepEqual(queued.items.map(([t, v]) => [t, v]), [
      ["watch-mode", "watch/tools"],
      ["watch-mode", "watch/list"],
      ["watch-select", "2330"],
      ["watch-lt", "__search"],
    ], "載入前所有指令須依原順序進入 WATCH_QUEUE");
    assert.ok(queued.items[1][2] > queued.items[0][2], "watch-mode seq 須嚴格遞增");
    // topSearch() 改開外層覆蓋式 #gsDlg，不等 watchFrame 即可開啟
    await qp.evaluate(() => topSearch());
    assert.equal(await qp.evaluate(() => $("#gsDlg").open), true, "watchFrame 尚未就緒時 topSearch 仍可直接開啟外層 #gsDlg");
    await qp.evaluate(() => gsDlgClose());

    releaseWatch();
    await qp.waitForFunction(() => WATCH_READY === true && WATCH_QUEUE.length === 0, null, { timeout: 10000 });
    const qf = await watchFrame(qp);
    await qf.waitForFunction(() => W.lt === "watch" && W.sel === "2330" && $("#main").classList.contains("show-detail") && !$("#gsearch").hidden, null, { timeout: 10000 });
    // 再等 200ms 確認 watch.html 起始路由 setTimeout 不會把佇列最後狀態蓋回 market/today
    await qp.waitForTimeout(200);
    assert.deepEqual(await qp.evaluate(() => [CUR_ZONE, CUR_SUB]), ["watch", "list"], "放行後外層導覽維持最後指令 watch/list");
    assert.deepEqual(await qf.evaluate(() => [W.lt, W.sel, $("#main").classList.contains("show-detail"), !$("#gsearch").hidden]), ["watch", "2330", true, true], "放行後內層維持最後選股 2330 與開啟全域搜尋");
    assert.deepEqual(qErrs, []);
  } finally {
    if (releaseWatch) releaseWatch();
    await qCtx.close();
  }
});

test("Phase 4.4：PWA manifest、sw.js 站內網址防護、推播深連結與獨立 watch.html／savings.html 保護", async () => {
  // 1. 驗證 app.webmanifest 與 watch.webmanifest 結構與圖示檔案存在
  const appMan = JSON.parse(readFileSync(resolve(ROOT, "learner/app.webmanifest"), "utf8"));
  const watchMan = JSON.parse(readFileSync(resolve(ROOT, "learner/watch.webmanifest"), "utf8"));
  assert.equal(appMan.start_url, "./"); assert.equal(appMan.scope, "./");
  assert.equal(watchMan.start_url, "./watch.html"); assert.equal(watchMan.scope, "./");
  for (const m of [appMan, watchMan]) {
    assert.ok(Array.isArray(m.icons) && m.icons.length >= 2);
    for (const ic of m.icons) {
      const file = ic.src.split("?")[0];
      assert.ok(existsSync(resolve(ROOT, "learner", file)), `PWA 圖示存在：learner/${file}`);
    }
  }

  // 2. 驗證 sw.js 的 siteUrl 防護（同源放行、外站與省略協定 //evil.example 退回 ./）
  const swSrc = readFileSync(resolve(ROOT, "learner/sw.js"), "utf8");
  const mSite = swSrc.match(/^const siteUrl = .*$/m);
  assert.ok(mSite, "sw.js 應含 siteUrl 防護");
  const swSandbox = { URL, self: { location: { origin: "https://kline-school.vercel.app" }, registration: { scope: "https://kline-school.vercel.app/learner/" } } };
  const siteUrl = vm.runInNewContext(`${mSite[0]} siteUrl;`, swSandbox);
  assert.equal(siteUrl("./watch.html#monitor"), "https://kline-school.vercel.app/learner/watch.html#monitor");
  assert.equal(siteUrl("./watch.html"), "https://kline-school.vercel.app/learner/watch.html");
  assert.equal(siteUrl("//evil.example/phish"), "./");
  assert.equal(siteUrl("https://evil.example/phish"), "./");

  // 3. 推播目標網址 ./watch.html 與 ./watch.html#monitor：維持獨立 PWA（IA_B=false, MODE=null, #lTabs 完整可見）
  {
    const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 390, touch: true });
    assert.deepEqual(await p.evaluate(() => [IA_B, MODE, getComputedStyle($("#lTabs")).display !== "none", document.querySelectorAll("#lTabs [data-l]").length >= 14]), [false, null, true, true]);
    assert.ok(await noHOverflow(p), "獨立 watch.html 390px 無溢位");
    await ctx.close(); assert.deepEqual(errs, []);
  }
  {
    const { ctx, p, errs } = await open(B, S.url, "watch.html#monitor", { width: 390, touch: true });
    await p.waitForFunction(() => W.lt === "mon", null, { timeout: 10000 });
    assert.deepEqual(await p.evaluate(() => [IA_B, MODE, W.lt]), [false, null, "mon"]);
    assert.ok(await noHOverflow(p), "推播深連結 watch.html#monitor 無溢位");
    await ctx.close(); assert.deepEqual(errs, []);
  }

  // 4. 獨立 savings.html 與帶參深連結 savings.html?sec=tax&div=50000
  {
    const { ctx, p, errs } = await open(B, S.url, "savings.html?sec=tax&div=50000", { width: 390, touch: true });
    await p.waitForFunction(() => document.getElementById("tx-div")?.value === "50000", null, { timeout: 10000 });
    assert.equal(await p.evaluate(() => document.documentElement.dataset.embed || ""), "", "獨立 savings.html 不進入嵌入模式");
    assert.ok(await noHOverflow(p), "獨立 savings.html 390px 無溢位");
    await ctx.close(); assert.deepEqual(errs, []);
  }
});

test("Phase 4.5：6 斷點（375/390/430/768/834/1280）全站跨區巡檢與完整鍵盤焦點流", async () => {
  const CHECK_ROUTES = ["market/today", "watch/list", "research/screen", "asset/overview", "asset/savings", "school/learn", "school/practice"];

  for (const [width, touch] of [[375, true], [390, true], [430, true], [768, true], [834, true], [1280, false]]) {
    const { ctx, p, errs } = await openQa("index.html", { width, touch });
    await p.waitForSelector("#mktChip:not([hidden])", { timeout: 10000 });

    for (const route of CHECK_ROUTES) {
      await p.evaluate(r => goTab(r), route);
      await p.waitForTimeout(150);
      assert.ok(await noHOverflow(p), `${width}px ${route} 外層不可橫向溢位`);

      const metrics = await p.evaluate(() => {
        const hd = document.querySelector("header.top").getBoundingClientRect();
        const sub = document.querySelector("#schoolNav:not([hidden]), #zoneNav:not([hidden])");
        const prac = document.querySelector("#practiceNav:not([hidden])");
        const back = document.querySelector("#navBackFab:not([hidden])");
        const tabRects = [...document.querySelectorAll(".tabs [role=tab]")].map(b => b.getBoundingClientRect());
        const subHs = sub ? [...sub.querySelectorAll("[role=tab]")].map(b => b.getBoundingClientRect().height) : [];
        const pracHs = prac ? [...prac.querySelectorAll("[role=tab]")].map(b => b.getBoundingClientRect().height) : [];
        const clipped = [...document.querySelectorAll(".tabs [role=tab], #zoneNav:not([hidden]) [role=tab], #schoolNav:not([hidden]) [role=tab], #practiceNav:not([hidden]) [role=tab]")]
          .filter(b => { const s = getComputedStyle(b); return b.scrollWidth > b.clientWidth + 1 && /hidden|clip/.test(s.overflowX); })
          .map(b => b.textContent.trim());
        const backR = back ? back.getBoundingClientRect() : null;
        return {
          topH: Math.round(hd.height),
          subPos: sub ? getComputedStyle(sub).position : "",
          minTabH: Math.min(...tabRects.map(r => r.height)),
          minTabW: Math.min(...tabRects.map(r => r.width)),
          minSubH: subHs.length ? Math.min(...subHs) : 44,
          minPracH: pracHs.length ? Math.min(...pracHs) : 44,
          backH: backR ? backR.height : null,
          backW: backR ? backR.width : null,
          clipped,
        };
      });

      assert.equal(metrics.subPos, "sticky", `${width}px ${route} 二級導覽維持 sticky`);
      assert.deepEqual(metrics.clipped, [], `${width}px ${route} 導覽按鈕文字不可裁切`);
      if (width >= 768) assert.ok(metrics.topH <= 64, `${width}px ${route} 頂部列維持單列（實測 ${metrics.topH}px）`);
      if (touch) {
        assert.ok(metrics.minTabH >= 43.5, `${width}px ${route} 五區主導覽觸控高須 >= 44px（實測 ${metrics.minTabH}）`);
        assert.ok(metrics.minTabW >= 43.5, `${width}px ${route} 五區主導覽觸控寬須 >= 44px（實測 ${metrics.minTabW}）`);
        assert.ok(metrics.minSubH >= 43.5, `${width}px ${route} 二級導覽觸控高須 >= 44px（實測 ${metrics.minSubH}）`);
        assert.ok(metrics.minPracH >= 43.5, `${width}px ${route} 實戰練習切換高須 >= 44px（實測 ${metrics.minPracH}）`);
        if (metrics.backH != null) {
          assert.ok(metrics.backH >= 43.5 && metrics.backW >= 43.5, `${width}px ${route} 返回鈕觸控須 >= 44×44px（實測 ${metrics.backW}×${metrics.backH}）`);
        }
      }
    }
    await ctx.close(); assert.deepEqual(errs, []);
  }

  // Claude Code 驗證 P2-1 回歸：新訪客（無帳本、無舊庫存）進入 #asset/dividend 須顯示股利現金流空狀態與「試算實拿股息與稅負」按鈕，點擊直達存股規劃
  {
    const { ctx, p, errs } = await openQa("index.html#asset/dividend", { width: 1280 });
    const f = await watchFrame(p);
    await f.waitForSelector('#lx [data-gosav="tax"]', { timeout: 10000 });
    const divTxt = await f.textContent("#lx");
    assert.match(divTxt, /股利現金流/, "新訪客進入 #asset/dividend 須顯示股利現金流空狀態而非交易紀錄建帳頁");
    assert.match(divTxt, /試算實拿股息與稅負（存股規劃）/);
    await f.click('#lx [data-gosav="tax"]');
    await p.waitForFunction(() => CUR_ZONE === "asset" && CUR_SUB === "savings" && !$("#view-savings").hidden, null, { timeout: 10000 });
    await ctx.close(); assert.deepEqual(errs, []);
  }

  // 完整鍵盤焦點流：/ 全域搜尋、統一設定 <dialog>、AI 助教面板、五區＋二級＋實戰練習方向鍵
  const { ctx, p, errs } = await openQa("index.html", { width: 1280 });
  const f = await watchFrame(p);
  await f.waitForFunction(() => W.lt === "today", null, { timeout: 10000 });

  // 1. / 鍵開啟外層全域搜尋 #gsDlg，Esc 關閉
  await p.keyboard.press("/");
  await p.waitForFunction(() => $("#gsDlg")?.open === true, null, { timeout: 5000 });
  await p.keyboard.press("Escape");
  await p.waitForFunction(() => $("#gsDlg")?.open === false, null, { timeout: 5000 });

  // 2. 統一設定 <dialog>：開啟與 Esc 焦點回歸 #settingsBtn
  await p.focus("#settingsBtn");
  await p.keyboard.press("Enter");
  assert.equal(await p.evaluate(() => $("#settingsDialog").open), true);
  await p.keyboard.press("Escape");
  assert.equal(await p.evaluate(() => $("#settingsDialog").open), false);
  assert.equal(await p.evaluate(() => document.activeElement?.id), "settingsBtn");

  // 3. AI 助教面板：開啟與 Esc 焦點回歸 #chatFab
  await p.focus("#chatFab");
  await p.keyboard.press("Enter");
  assert.equal(await p.evaluate(() => !$("#chatPanel").hidden), true);
  await p.keyboard.press("Escape");
  assert.equal(await p.evaluate(() => $("#chatPanel").hidden), true);
  assert.equal(await p.evaluate(() => document.activeElement?.id), "chatFab");

  // 4. 主導覽 End → Enter 切學堂，二級導覽 End → Enter 進實戰練習，實戰練習 ArrowRight → Enter 切觀念測驗
  await p.focus("#tab-btn-market");
  await p.keyboard.press("End");
  assert.equal(await p.evaluate(() => document.activeElement?.id), "tab-btn-school");
  await p.keyboard.press("Enter");
  assert.equal(await p.evaluate(() => CUR_ZONE), "school");
  await p.focus("#tab-btn-learn");
  await p.keyboard.press("End");
  await p.keyboard.press("Enter");
  assert.deepEqual(await p.evaluate(() => [CUR_SUB, $("#practiceNav").hidden]), ["challenge", false]);
  await p.focus("#tab-btn-challenge");
  await p.keyboard.press("ArrowRight");
  await p.keyboard.press("Enter");
  assert.equal(await p.evaluate(() => CUR_SUB), "quiz");

  await ctx.close(); assert.deepEqual(errs, []);
});
