// 備援站讀得到既有靜態檔（learner/datasrc.js 的 self.__klIsBackup；sigstudy.js、fundx.js、earn.js 的 loader）
// 備援站（本機 ?backup=1），390×844 與 1280×800，財報分 IA（?ia=b）與非 IA 兩種模式：
// 1. 選股 › 訊號回測、財報 › 事件回測、美股財報：各自發出 data/*.json 請求，畫面出現資料日期
// 2. 沒有任何 /api 網路請求；console.error、pageerror 為 0；需要 /api/oapi 的台股檢視仍顯示「需要部署到網站才有財報資料。」
// 正式站不變（不帶 backup）：
// 3. /api 回非 JSON 404（W.off=true）：三個 loader 都不發資料請求，訊息和改之前一樣
// 4. /api 回 JSON：照常載入
// 全部用固定假資料（_harness.mjs mock＋本檔的 data/*.json），不連外部網站
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, mock, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });
const J = (r, o) => r.fulfill({ contentType: "application/json", body: JSON.stringify(o) });
const st = (n, avg, ex) => ({ n, avg, med: avg / 2, p25: -0.05, p75: 0.08, win: 0.54, ex, exWin: 0.52, exN: n });
const SIG = { updated: "2026-11-12T08:30:00Z", from: "2025-10-20", to: "2026-11-12", stocks: 1700, ns: [5, 10, 20], cost: 0.00585, minN: 30, defs: [
  { id: "k:boom", group: "kline", side: "bull", name: "放量突破盤整", desc: "前 10 天盤整，今天放量突破", stats: { 5: st(330, 0.011, 0.004), 10: st(320, 0.02, 0.008), 20: st(312, 0.034, 0.012) }, hist: [5, 8, 20, 40, 60, 70, 50, 25, 12, 22], recent: [] }] };
const EVS = { updated: "2026-10-21T10:00:00Z", from: "2025-10-01", to: "2026-10-21", stocks: 1800, ns: [5, 10, 20],
  types: [{ t: "high", name: "月營收創新高", desc: "當月營收比過去至少 24 個月都高", stats: { 5: st(320, 0.012, 0.004), 10: st(310, 0.021, 0.007), 20: st(300, 0.034, 0.011) }, hist: [5, 8, 20, 40, 60, 70, 50, 25, 12, 10], ind: [], recent: [["2330", "台積電", "2026-09", "2026-10-13", 0.02, null, null]] }] };
// at 超過 36 小時：會再問 /api/usearn（備援站是假 404），失敗後退回這份檔案
const US = { ok: true, source: "Nasdaq 財報行事曆", at: "2026-11-30T12:00:00Z", from: "2026-11-01", to: "2026-11-30", rows: [
  ["2026-11-19", "NVDA", "輝達", 4000, 1.3, 1.25, 4, "盤後", "Oct/2026", 0.81], ["2026-11-20", "WMT", "沃爾瑪", 800, 0.6, 0.58, 3.4, "盤前", "Oct/2026", 0.58]] };
const OAPI = { ok: true, ym: "11510", yq: "115Q3", source: "測試", rows: [["2330", "台積電", "半導體業", "上市", 3300, 1.2, 36, 30, 15.2, 9000, 3800, 59, 49, 42]] };
const FILES = { sig: /\/learner\/data\/signal-study\.json/, evt: /\/learner\/data\/event-study\.json/, us: /\/learner\/data\/us-earn\.json/ };
const apiReqs = reqs => reqs.filter(u => /^https?:\/\/[^/]+\/(?:[^/]+\/)?api\//.test(u));

// backup：本機 ?backup=1；api："json"（_harness 假資料）或 "404"（非 JSON 404，模擬正式站沒有資料服務）
async function openS({ width, backup, ia = false, api = "json" }) {
  const ctx = await B.newContext({ viewport: { width, height: width < 500 ? 844 : 800 }, hasTouch: width < 500, isMobile: width < 500, serviceWorkers: "block" });
  await ctx.addInitScript(() => { try { localStorage.setItem("kline:watch:onbOff", "true"); localStorage.setItem("kline:watch:lt:intel", '"money"'); } catch {} });
  await mock(ctx);
  if (api === "404") await ctx.route("**/api/**", r => r.fulfill({ status: 404, contentType: "text/plain", body: "nf" })); // 後註冊的優先：蓋掉所有 /api 假資料
  else await ctx.route("**/api/oapi?earn=1", r => J(r, OAPI));
  await ctx.route("**/data/signal-study.json*", r => J(r, SIG));
  await ctx.route("**/data/event-study.json*", r => J(r, EVS));
  await ctx.route("**/data/us-earn.json*", r => J(r, US));
  const reqs = [], errs = [], cons = [], p = await ctx.newPage();
  ctx.on("request", r => reqs.push(r.url()));
  p.on("pageerror", e => errs.push(`pageerror ${e.message}`));
  // 測試一律離線（_harness.mjs 擋掉所有外部 https）：被擋的外部資源產生的 console 錯誤不算
  p.on("console", m => { if (m.type() === "error" && !(/^Failed to load resource: net::ERR_FAILED$/.test(m.text()) && !m.location().url.startsWith(S.url))) cons.push(`console ${m.text()} ${m.location().url}`); });
  p.on("dialog", d => d.accept());
  const q = [ia ? "ia=b" : "", backup ? "backup=1" : ""].filter(Boolean).join("&");
  await p.goto(`${S.url}/learner/watch.html${q ? "?" + q : ""}`);
  await p.waitForFunction(() => typeof W === "object" && typeof setLt === "function" && typeof LAZY === "object");
  await p.evaluate(() => Promise.all(Object.keys(LAZY).map(lazy))).catch(() => {});
  return { ctx, p, reqs, errs, cons };
}
const hits = (reqs, re) => reqs.filter(u => re.test(u)).length;
const lx = p => p.evaluate(() => document.querySelector("#lx")?.innerText.replace(/\s+/g, " ") || "");
const goSig = p => p.evaluate(() => { showList?.(); setLt("screen"); W.scrG = "sig"; W.scrOpen = null; renderList(); });
const goEarn = (p, reg, view) => p.evaluate(([reg, view]) => { showList?.(); setLt("earn"); const E = ER(); E.reg = reg; if (reg === "us") E.usv = view; else E.view = view; renderList(); }, [reg, view]);

for (const width of [390, 1280]) for (const ia of [false, true]) {
  test(`備援站讀靜態檔 ${width}${ia ? " IA" : ""}：訊號回測、事件回測、美股財報有資料日期；/api 請求 0、console.error 與 pageerror 0`, async () => {
    const { ctx, p, reqs, errs, cons } = await openS({ width, backup: true, ia });
    await p.waitForFunction(() => W.off === true && self.__klIsBackup === true, null, { timeout: 15000 }); // 開頁的 /api 假 404 讓 W.off 變 true 之後才切分頁（和實際備援站一樣）
    // 選股 › 訊號回測
    await goSig(p); await p.waitForSelector(".sgtbl", { timeout: 15000 });
    assert.ok(hits(reqs, FILES.sig) >= 1, "要讀 data/signal-study.json");
    assert.match(await lx(p), /2025-10-20～2026-11-12・1700 檔/);
    assert.ok(await noHOverflow(p), "訊號回測沒有橫向溢出");
    // 財報 › 事件回測（不等 /api/oapi，直接用 event-study.json）
    await goEarn(p, "tw", "evt"); await p.waitForSelector(".evtbl", { timeout: 15000 });
    assert.ok(hits(reqs, FILES.evt) >= 1, "要讀 data/event-study.json");
    let t = await lx(p);
    assert.match(t, /2025-10-01～2026-10-21・1800 檔上市櫃股票/); assert.match(t, /20 天\s+300\s+\+3\.4%/);
    assert.doesNotMatch(t, /需要部署到網站|向證交所、櫃買中心抓/);
    assert.ok(await noHOverflow(p), "事件回測沒有橫向溢出");
    // 需要 /api/oapi 的台股檢視：維持原本說明（非 IA 模式下 mcap 會被重設成總覽，也是這句）
    for (const v of ["sum", "rev", "mcap"]) {
      await goEarn(p, "tw", v);
      if (ia && v === "mcap") { assert.equal(await p.locator("#lx .earn-af").count(), 1, "IA 的盤後排行（after.json）照常畫"); assert.doesNotMatch(await lx(p), /需要部署到網站/); continue; }
      assert.match(await lx(p), /需要部署到網站才有財報資料。/, `台股 ${v}`);
    }
    // 美股財報：讀 us-earn.json，/api/usearn 在瀏覽器內短路後退回檔案
    await goEarn(p, "us", "recent"); await p.waitForSelector(".earn.us .erlist li", { timeout: 15000 });
    assert.ok(hits(reqs, FILES.us) >= 1, "要讀 data/us-earn.json");
    t = await lx(p);
    assert.match(t, /Nasdaq 財報行事曆・11\/01～11\/30・11\/30 20:00 更新/); assert.match(t, /輝達/);
    assert.ok(await noHOverflow(p), "美股財報沒有橫向溢出");
    assert.deepEqual(apiReqs(reqs), [], "備援站不應送出 /api 請求");
    assert.deepEqual(errs, []); assert.deepEqual(cons, []);
    await ctx.close();
  });
}

for (const ia of [false, true]) test(`正式站不變${ia ? " IA" : ""}：/api 回非 JSON 404（W.off）時三個 loader 都不讀檔，訊息和改之前一樣`, async () => {
  const { ctx, p, reqs, errs } = await openS({ width: 1280, backup: false, ia, api: "404" });
  await p.waitForFunction(() => W.off === true, null, { timeout: 15000 });
  assert.notEqual(await p.evaluate(() => self.__klIsBackup), true); // 改之前沒有這個旗標（undefined），改之後是 false：兩版都要通過
  await goSig(p); await p.waitForTimeout(800);
  assert.match(await lx(p), /需要部署到網站才有回測資料。/);
  for (const [reg, v] of [["tw", "evt"], ["tw", "sum"], ["us", "recent"]]) { await goEarn(p, reg, v); await p.waitForTimeout(500); assert.match(await lx(p), /需要部署到網站才有財報資料。/, `${reg} ${v}`); }
  await p.waitForTimeout(800);
  for (const k of Object.keys(FILES)) assert.equal(hits(reqs, FILES[k]), 0, `${k} 不應讀資料檔`);
  assert.deepEqual(errs, []); // 真的 404 會讓瀏覽器印「Failed to load resource」，那是改之前就有的，不算
  await ctx.close();
});

for (const ia of [false, true]) test(`正式站不變${ia ? " IA" : ""}：/api 回 JSON 時照常載入（W.off 維持 false）`, async () => {
  const { ctx, p, reqs, errs } = await openS({ width: 1280, backup: false, ia });
  await p.waitForTimeout(800);
  assert.equal(await p.evaluate(() => W.off), false); assert.notEqual(await p.evaluate(() => self.__klIsBackup), true);
  await goSig(p); await p.waitForSelector(".sgtbl", { timeout: 15000 });
  assert.match(await lx(p), /2025-10-20～2026-11-12/);
  await p.evaluate(() => { ER().data = null; }); // 情報局其他頁可能先抓過財報：重新抓一次，確定是走 /api/oapi
  await goEarn(p, "tw", "evt"); await p.waitForSelector(".evtbl", { timeout: 15000 });
  assert.match(await lx(p), /2025-10-01～2026-10-21/);
  assert.ok(reqs.some(u => /\/api\/oapi\?earn=1/.test(u)), "正式站的財報照舊先問 /api/oapi");
  await goEarn(p, "us", "recent"); await p.waitForSelector(".earn.us .erlist li", { timeout: 15000 });
  assert.match(await lx(p), /11\/01～11\/30/);
  for (const k of Object.keys(FILES)) assert.ok(hits(reqs, FILES[k]) >= 1, `${k} 要讀資料檔`);
  assert.ok(reqs.some(u => /\/api\/usearn/.test(u)), "us-earn.json 太舊時照舊問 /api/usearn");
  assert.deepEqual(errs, []);
  await ctx.close();
});

// ===== PR2：learner/watch.html 的靜態資料 loader（ETF 殖利率、總經、總經消息、國會山交易）與備援站文案 =====
// 備援站：四個 loader 在 W.off 時仍讀 data/*.json、有畫面；預測市場維持原說明；三句文案只在備援站換掉
// 正式站不變：/api 回非 JSON 404 時四個 loader 都不讀檔、文案和改之前一樣；/api 回 JSON 時照常載入
const ETFY = { updated: "2026-11-20T06:00:00Z", rows: [{ code: "00919", name: "群益精選高息", price: 22, cash12: 2.2, yield: 10, n: 4 }, { code: "0056", name: "元大高股息", price: 36, cash12: 1.8, yield: 5, n: 4 }] };
const mnIt = (title, topic) => ({ title, source: "測試報", link: "https://example.com/" + encodeURIComponent(title), at: Date.parse("2026-11-20T00:00:00Z"), topic });
const MNEWS = { updated: 1, days: [{ date: "2026-11-20", at: Date.parse("2026-11-20T00:00:00Z"), tw: { sum: { head: "備援測試：央行按兵不動", points: ["外銷訂單年增"], impact: "可能支撐電子股" }, items: [mnIt("央行利率決議維持不變", "利率")] }, us: { items: [mnIt("美國 CPI 高於預期", "通膨")] }, world: { items: [] } }] };
const cday = n => new Date(Date.now() + 8 * 3600e3 + n * 864e5).toISOString().slice(0, 10); // 國會首頁看最近 30 天：日期跟著執行日走
const CONG = { updated: new Date().toISOString(), cutoff: cday(-2), sources: [["House", "https://example.com"]], notes: [],
  people: { p1: { name: "Backup Tester", chamber: "眾議院", state: "CA", party: "D" } },
  trades: [{ pid: "p1", ticker: "AAPL", asset: "Apple Inc.", k: "buy", traded: cday(-15), filed: cday(-5), amount: [100001, 250000], owner: "配偶", assetType: "股票", doc: "https://example.com/doc" }] };
const F2 = { etfy: /\/learner\/data\/etf-yield\.json/, macro: /\/learner\/data\/macro\.json/, mnews: /\/learner\/data\/macro-news\.json/, cong: /\/learner\/data\/congress\.json/ };
const BK = { us: "備援站目前沒有美股資料，請等正式站恢復。", svc: "這項資料需要正式站的服務，備援站暫時無法提供。", hold: "備援站不提供報價，持股損益暫時無法計算。" };
const OLD = { us: "需要部署到網站才有美股資料。", svc: "這個環境沒有資料服務；部署到網站（Vercel）後才會有即時資料。", getj: "這個環境沒有資料服務，部署到網站後才能用", hold: "需要部署到網站才有報價。" };
async function openW(o) {
  const r = await openS(o);
  await r.ctx.route("**/data/etf-yield.json*", x => J(x, ETFY));
  await r.ctx.route("**/data/macro-news.json*", x => J(x, MNEWS));
  await r.ctx.route("**/data/congress.json*", x => J(x, CONG));
  return r;
}
const wl = p => p.evaluate(() => document.querySelector("#wl")?.innerText.replace(/\s+/g, " ") || "");
const note = p => p.evaluate(() => document.querySelector("#wlNote")?.textContent || "");
const goEtfY = p => p.evaluate(() => { showList?.(); W.etfCat = "rank"; W.etfRk = "yield"; setLt("etf"); renderList(); });
const goMkt = (p, reg) => p.evaluate(reg => { showList?.(); setLt("mkt"); W.mkReg = reg; renderList(); }, reg);
const goCong = p => p.evaluate(() => { showList?.(); W.cv = "home"; setLt("cong"); renderList(); });
const goUs = p => p.evaluate(() => { showList?.(); setLt("us"); renderList(); });
const goHold = p => p.evaluate(() => { showList?.(); for (const [c, h] of Object.entries(HOLD_DEMO)) W.hold[c] = { ...h, demo: true }; W.holdView = "pnl"; setLt("hold"); renderList(); });
const getjMsg = p => p.evaluate(() => getJ("/api/backup-static-probe").then(() => "ok", e => e.message));

for (const width of [390, 1280]) for (const ia of [false, true]) {
  test(`備援站 watch.html ${width}${ia ? " IA" : ""}：ETF 殖利率、總經、總經消息、國會山讀靜態檔；預測市場維持說明；備援站文案；/api 請求 0`, async () => {
    const { ctx, p, reqs, errs, cons } = await openW({ width, backup: true, ia });
    await p.waitForFunction(() => W.off === true && self.__klIsBackup === true, null, { timeout: 15000 });
    // ETF 殖利率：讀 etf-yield.json，依殖利率排序（00919 在前），不補問 /api/yield
    await goEtfY(p); await p.waitForFunction(() => W.etfY && !W.etfY.busy && document.querySelector("#wl")?.innerText.includes("殖利率 10.00%"), null, { timeout: 15000 });
    assert.ok(hits(reqs, F2.etfy) >= 1, "要讀 data/etf-yield.json");
    let t = await wl(p); assert.ok(t.indexOf("00919") < t.indexOf("0056"), "依殖利率排序"); assert.doesNotMatch(t, /需要部署到網站/);
    assert.ok(await noHOverflow(p), "ETF 殖利率沒有橫向溢出"); assert.ok(!(await note(p)).includes(BK.svc), "有資料時不顯示備援站缺資料說明");
    // 總經數據：讀 macro.json
    await goMkt(p, "macro"); await p.waitForFunction(() => /總經儀表/.test(document.querySelector("#lx")?.innerText || ""), null, { timeout: 15000 });
    assert.ok(hits(reqs, F2.macro) >= 1, "要讀 data/macro.json"); assert.doesNotMatch(await lx(p), /需要部署到網站/);
    assert.ok(await noHOverflow(p), "總經沒有橫向溢出"); assert.ok(!(await note(p)).includes(BK.svc), "有資料時不顯示備援站缺資料說明");
    // 總經消息：讀 macro-news.json
    await goMkt(p, "news"); await p.waitForSelector("#lx .mn-sum", { timeout: 15000 });
    assert.ok(hits(reqs, F2.mnews) >= 1, "要讀 data/macro-news.json");
    t = await lx(p); assert.match(t, /備援測試：央行按兵不動/); assert.doesNotMatch(t, /需要部署到網站/);
    assert.ok(await noHOverflow(p), "總經消息沒有橫向溢出"); assert.ok(!(await note(p)).includes(BK.svc), "有資料時不顯示備援站缺資料說明");
    // 預測市場：主資料是 /api/poly，維持原本說明
    await goMkt(p, "poly"); await p.waitForTimeout(500);
    assert.match(await lx(p), /需要部署到網站才有預測市場資料。/);
    // 國會山交易：讀 congress.json，不會一直「載入中…」
    await goCong(p); await p.waitForFunction(() => /AAPL/.test(document.querySelector("#lx")?.innerText || ""), null, { timeout: 15000 });
    assert.ok(hits(reqs, F2.cong) >= 1, "要讀 data/congress.json");
    t = await lx(p); assert.doesNotMatch(t, /載入中…|需要部署到網站/);
    assert.ok(await noHOverflow(p), "國會山沒有橫向溢出"); assert.ok(!(await note(p)).includes(BK.svc), "有資料時不顯示備援站缺資料說明");
    // 三句文案：美股大盤、getJ 錯誤（美股清單顯示的就是它）與清單下方說明、持股損益
    await goMkt(p, "us"); await p.waitForTimeout(300);
    t = await lx(p); assert.ok(t.includes(BK.us), "美股大盤用備援站文案"); assert.ok(!t.includes(OLD.us));
    await goUs(p); await p.waitForTimeout(500);
    assert.ok((await wl(p)).includes(BK.svc), "美股清單的 getJ 錯誤用備援站文案");
    assert.equal(await note(p), BK.svc, "清單下方說明用備援站文案");
    assert.equal(await getjMsg(p), BK.svc, "getJ 的 404 錯誤用備援站文案");
    await goHold(p); await p.waitForTimeout(300);
    t = await lx(p); assert.ok(t.includes(BK.hold), "持股損益用備援站文案"); assert.ok(!t.includes(OLD.hold));
    for (const s of [OLD.us, OLD.svc, OLD.getj, OLD.hold]) assert.ok(!(await p.evaluate(() => document.body.innerText)).includes(s), `備援站不應出現舊文案：${s}`);
    assert.deepEqual(apiReqs(reqs), [], "備援站不應送出 /api 請求");
    assert.deepEqual(errs, []); assert.deepEqual(cons, []);
    await ctx.close();
  });
}

for (const width of [390, 1280]) for (const ia of [false, true]) test(`正式站不變 watch.html ${width}${ia ? " IA" : ""}：/api 回非 JSON 404（W.off）時四個 loader 不讀檔，文案和改之前一樣`, async () => {
  const { ctx, p, reqs, errs } = await openW({ width, backup: false, ia, api: "404" });
  await p.waitForFunction(() => W.off === true, null, { timeout: 15000 });
  assert.notEqual(await p.evaluate(() => self.__klIsBackup), true);
  await goEtfY(p); await p.waitForTimeout(500); assert.equal(await note(p), OLD.svc);
  assert.match(await wl(p), /需要部署到網站才有 ETF 排行。/);
  await goMkt(p, "macro"); await p.waitForTimeout(500); assert.match(await lx(p), /需要部署到網站才有總經數據。/); assert.equal(await note(p), OLD.svc);
  await goMkt(p, "news"); await p.waitForTimeout(500); assert.match(await lx(p), /需要部署到網站才有總經消息。/); assert.equal(await note(p), OLD.svc);
  await goMkt(p, "poly"); await p.waitForTimeout(300); assert.match(await lx(p), /需要部署到網站才有預測市場資料。/);
  await goCong(p); await p.waitForTimeout(500); assert.match(await lx(p), /載入中…/); assert.equal(await note(p), OLD.svc); // 改之前就是這樣（W.off 早退），正式站不變
  await goMkt(p, "us"); await p.waitForTimeout(300); assert.ok((await lx(p)).includes(OLD.us));
  await goUs(p); await p.waitForTimeout(500); assert.ok((await wl(p)).includes(OLD.getj));
  assert.equal(await note(p), OLD.svc);
  assert.equal(await getjMsg(p), OLD.getj);
  await goHold(p); await p.waitForTimeout(300); assert.ok((await lx(p)).includes(OLD.hold));
  const body = await p.evaluate(() => document.body.innerText);
  for (const s of Object.values(BK)) assert.ok(!body.includes(s), `正式站不應出現備援站文案：${s}`);
  await p.waitForTimeout(500);
  for (const k of Object.keys(F2)) assert.equal(hits(reqs, F2[k]), 0, `${k} 不應讀資料檔`);
  assert.deepEqual(errs, []);
  await ctx.close();
});

for (const ia of [false, true]) test(`正式站不變 watch.html${ia ? " IA" : ""}：/api 回 JSON 時四個 loader 照常載入（W.off 維持 false）`, async () => {
  const { ctx, p, reqs, errs } = await openW({ width: 1280, backup: false, ia });
  await p.waitForTimeout(800);
  assert.equal(await p.evaluate(() => W.off), false); assert.notEqual(await p.evaluate(() => self.__klIsBackup), true);
  await goEtfY(p); await p.waitForFunction(() => document.querySelector("#wl")?.innerText.includes("殖利率 10.00%"), null, { timeout: 15000 });
  await goMkt(p, "macro"); await p.waitForFunction(() => /總經儀表/.test(document.querySelector("#lx")?.innerText || ""), null, { timeout: 15000 });
  await goMkt(p, "news"); await p.waitForSelector("#lx .mn-sum", { timeout: 15000 });
  await goCong(p); await p.waitForFunction(() => /AAPL/.test(document.querySelector("#lx")?.innerText || ""), null, { timeout: 15000 });
  for (const k of Object.keys(F2)) assert.ok(hits(reqs, F2[k]) >= 1, `${k} 要讀資料檔`);
  const body = await p.evaluate(() => document.body.innerText);
  for (const s of Object.values(BK)) assert.ok(!body.includes(s), `正式站不應出現備援站文案：${s}`);
  assert.deepEqual(errs, []);
  await ctx.close();
});

// 備援站沒讀到靜態檔（404）：四個分頁的清單下方說明顯示備援站文案，不出現開發環境舊句
for (const width of [390, 1280]) test(`備援站 watch.html ${width}：靜態檔讀不到時，ETF 殖利率、總經、總經消息、國會山的清單下方說明是備援站文案`, async () => {
  const { ctx, p, reqs, errs } = await openW({ width, backup: true });
  for (const re of ["etf-yield", "macro", "macro-news", "congress"]) await ctx.route(`**/data/${re}.json*`, r => r.fulfill({ status: 404, contentType: "text/plain", body: "nf" }));
  await p.waitForFunction(() => W.off === true && self.__klIsBackup === true, null, { timeout: 15000 });
  await goEtfY(p); await p.waitForFunction(() => W.etfY && !W.etfY.busy, null, { timeout: 15000 }); await p.evaluate(() => renderList());
  assert.equal(await note(p), BK.svc, "ETF 殖利率");
  await goMkt(p, "macro"); await p.waitForFunction(() => W.mc && !W.mcLoading, null, { timeout: 15000 }); await p.evaluate(() => renderList());
  assert.equal(await note(p), BK.svc, "總經");
  await goMkt(p, "news"); await p.waitForFunction(() => W.mn && !W.mnLoading, null, { timeout: 15000 }); await p.evaluate(() => renderList());
  assert.equal(await note(p), BK.svc, "總經消息");
  await goCong(p); await p.waitForFunction(() => W.cong && !W.congBusy, null, { timeout: 15000 }); await p.evaluate(() => renderList());
  assert.equal(await note(p), BK.svc, "國會山");
  assert.ok(!(await p.evaluate(() => document.body.innerText)).includes(OLD.svc));
  assert.deepEqual(apiReqs(reqs), []); assert.deepEqual(errs, []);
  await ctx.close();
});

// ===== 外資持股增減榜（learner/after.js）：備援站讀 data/market/after.json 已算好的 fr／frPrev，標出資料日期；類股比率、前 20 名要 /api/oapi，備援站不提供 =====
const AFTER = { updated: "2026-11-24T10:00:00Z", date: "2026-11-25", frDate: "2026-11-24", hist: [],
  ranks: [{ id: "chips", title: "籌碼總覽排行", tabs: [{ id: "f", t: "外資", keys: ["f"], rows: [{ c: "2330", n: "台積電", p: 1000, pct: 1, f: 10 }, { c: "2317", n: "鴻海", p: 200, pct: -1, f: -5 }] }] }],
  fr: { 2330: 74.5, 2317: 41.1, 2454: 60.5 }, frPrev: { 2330: 74.1, 2317: 41.6, 2454: 60.5 } };
const FR_RE = /\/learner\/data\/market\/after\.json/, OFF_FR = "需要部署到網站才有資料。";
// 非 IA：盤後 › 外資持股；IA：市場 › 資金籌碼 › 法人資券 › 外資持股
const goFr = (p, ia) => p.evaluate(ia => { showList?.(); if (ia) { W.mf.view = "inst"; W.mf.instSub = "fr"; setLt("money"); loadAfter(); } else { W.afView = "fr"; setLt("after"); } renderList(); }, ia);
const openFr = async (o, after = AFTER) => { const r = await openS(o); await r.ctx.route("**/data/market/after.json*", x => (after ? J(x, after) : x.fulfill({ status: 404, contentType: "text/plain", body: "nf" }))); return r; };

for (const width of [390, 1280]) for (const ia of [false, true]) test(`備援站外資持股增減榜 ${width}${ia ? " IA" : ""}：有榜單、股名與資料日期（frDate，不是 date），沒有橫向溢出，/api 請求 0`, async () => {
  const { ctx, p, reqs, errs, cons } = await openFr({ width, backup: true, ia });
  await p.waitForFunction(() => W.off === true && self.__klIsBackup === true, null, { timeout: 15000 });
  await p.evaluate(() => { for (const c of ["2330", "2317"]) { delete W.names[c]; W.quotes.delete(c); } }); // 備援站沒有 /api/stocks、/api/quote：股名只能來自 after.json
  await goFr(p, ia); await p.waitForSelector("#lx .afbars", { timeout: 15000 });
  assert.ok(hits(reqs, FR_RE) >= 1, "要讀 data/market/after.json");
  const t = await lx(p);
  assert.match(t, /資料日期 2026\/11\/24/); assert.match(t, /外資持股增加最多/); assert.match(t, /外資持股減少最多/);
  assert.doesNotMatch(t, new RegExp(OFF_FR)); assert.doesNotMatch(t, /抓資料|暫時拿不到/);
  const L = await p.evaluate(() => [...document.querySelectorAll("#lx .afbars")].map(u => [...u.children].map(x => [x.querySelector("button").textContent, x.querySelector("b").textContent])));
  assert.deepEqual(L, [[["台積電2330", "+0.40"]], [["鴻海2317", "-0.50"]]], "增加榜只列增加的、減少榜只列減少的");
  assert.equal(await p.locator("#lx [data-affrm]").count(), 0, "榜單不分上市／上櫃，不顯示按了沒作用的切換鈕");
  assert.ok(await noHOverflow(p), "沒有橫向溢出");
  assert.deepEqual(apiReqs(reqs), []); assert.deepEqual(errs, []); assert.deepEqual(cons, []);
  await ctx.close();
});

test("備援站外資持股增減榜：檔案讀不到或沒有增減資料時照實說明，不畫空榜", async () => {
  for (const [after, re] of [[null, /盤後資料還沒產生/], [{ ...AFTER, fr: {}, frPrev: {}, frDate: null }, /目前沒有外資持股增減資料/]]) {
    const { ctx, p, errs } = await openFr({ width: 390, backup: true }, after);
    await p.waitForFunction(() => W.off === true, null, { timeout: 15000 });
    await goFr(p, false); await p.waitForFunction(() => W.af && !W.afLoading, null, { timeout: 15000 });
    assert.match(await lx(p), re); assert.equal(await p.locator("#lx .afbars").count(), 0);
    assert.deepEqual(errs, []);
    await ctx.close();
  }
});

for (const ia of [false, true]) test(`正式站不變外資持股${ia ? " IA" : ""}：W.off 時維持原說明；/api 正常時照舊問 /api/oapi 並有上市／上櫃切換`, async () => {
  const off = await openFr({ width: 1280, backup: false, ia, api: "404" });
  await off.p.waitForFunction(() => W.off === true, null, { timeout: 15000 });
  await goFr(off.p, ia); await off.p.waitForFunction(() => W.af && !W.afLoading, null, { timeout: 15000 });
  const t = await lx(off.p); assert.match(t, new RegExp(OFF_FR)); assert.doesNotMatch(t, /資料日期 2026/);
  assert.equal(await off.p.locator("#lx .afbars").count(), 0); assert.equal(await off.p.locator("#lx [data-affrm]").count(), 2);
  assert.deepEqual(off.errs, []); await off.ctx.close();
  const on = await openFr({ width: 1280, backup: false, ia });
  await on.ctx.route("**/api/oapi?src=twse&p=%2Ffund%2FMI_QFIIS_cat*", r => J(r, { ok: true, rows: [{ IndustryCat: "半導體", Numbers: "10", Percentage: "45.5" }] }));
  await goFr(on.p, ia); await on.p.waitForFunction(() => /各類股外資持股比率[\s\S]*外資持股增加最多/.test(document.querySelector("#lx")?.innerText || ""), null, { timeout: 15000 });
  assert.match(await lx(on.p), /2026\/11\/24 比前一個交易日，百分點/); assert.doesNotMatch(await lx(on.p), /資料日期 2026/);
  assert.equal(await on.p.locator("#lx [data-affrm]").count(), 2); assert.ok(on.reqs.some(u => /\/api\/oapi\?src=twse/.test(u)));
  assert.deepEqual(on.errs, []); await on.ctx.close();
});
