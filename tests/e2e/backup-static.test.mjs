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
