// 計畫 2a 財報白話卡串學堂：財報分析的指標列與區塊標題旁有中性的「了解『○○』怎麼看 ›」，點了開學堂對應課；
// 主站（嵌入）與獨立 watch.html 都要進到正確那一課；點擊前後不新增 /api 請求；390／1280 不溢出、不爆版
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, watchFrame, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });
const J = (r, o) => r.fulfill({ contentType: "application/json", body: JSON.stringify(o) });
// 與 finrep.test.mjs 相同的 CO／INFO 假資料
const qs = Array.from({ length: 12 }, (_, i) => `${2023 + (i >> 2)}Q${(i % 4) + 1}`);
const CO = { ok: true, code: "2330", source: "測試",
  income: qs.map((q, i) => ({ q, d: q, rev: 6e11 + i * 3e10, gp: (6e11 + i * 3e10) * (0.5 + i * 0.005), op: (6e11 + i * 3e10) * 0.4, ni: 2.5e11 + i * 1e10, nip: 2.5e11 + i * 1e10, eps: 9.6 + i * 0.4 })),
  balance: qs.map((q, i) => ({ q, d: q, assets: 6e12 + i * 1e11, liab: 2e12, equity: 4e12 + i * 1e11, ca: 2.5e12, cl: 1e12, parentEq: 4e12 + i * 1e11 })),
  cash: qs.map((q, i) => ({ q, d: q, ocf: 3.5e11, icf: -2e11, fin: -1e11, capex: -2e11, fcf: 1.5e11 + i })), dividend: [{ y: 2025, cash: 18, stock: 0 }], holders: [], foreign: [], profile: null };
const INFO = { ok: true, code: "2330", inst: [], margin: [], per: [], revenue: Array.from({ length: 24 }, (_, i) => ({ ym: `${2025 + (i >= 12 ? 1 : 0)}-${String(i % 12 + 1).padStart(2, "0")}`, rev: 2e11 + i * 5e9, mom: 1, yoy: 20 + i })), fin: [] };
const TW_ROWS = ["營收成長", "月營收動能", "EPS 成長", "毛利率", "營業利益率", "配息率"];
const US_ROWS = ["營收成長", "EPS 成長", "毛利率", "營業利益率"];
const BANNED = /好壞|買點|強勢|值得買|推薦|必看/;

// 財報分析畫面上的連結：文字、課程 id、所在列名稱、尺寸與是否超出所在列
const linksOf = f => f.evaluate(() => [...$("#sxBox").querySelectorAll("[data-frles]")].map(b => {
  const r = b.getBoundingClientRect(), box = b.closest("li, h4").getBoundingClientRect();
  return { text: b.textContent.trim(), id: b.dataset.frles, row: b.closest("li")?.querySelector("b")?.textContent || null, h: r.height, w: r.width, inside: r.left >= box.left - 1 && r.right <= box.right + 1 };
}));
function checkLinks(L, rows, tag) {
  assert.deepEqual(L.filter(x => x.row).map(x => x.row), rows, `${tag}：指標列連結只出現在對應表上的列`);
  for (const x of L) {
    assert.match(x.text, /^了解「[^」]+」怎麼看 ›$/, `${tag}：連結文字要中性（${x.text}）`);
    assert.doesNotMatch(x.text, BANNED, `${tag}：連結不得有評價字眼`);
    assert.ok(["fund-rev", "fund-val"].includes(x.id), `${tag}：只連現有基本面課（${x.id}）`);
    assert.ok(x.h >= 24 && x.w >= 24, `${tag}：點擊區至少 24px（${x.text} ${x.w}×${x.h}）`);
    assert.ok(x.inside, `${tag}：連結不超出所在列（${x.text}）`);
  }
  assert.equal(L.filter(x => x.row === "配息率").every(x => x.id === "fund-val"), true, `${tag}：配息率連到本益比與殖利率課`);
}

// 返回鍵只按一次（不補按第 2 下）：外層回到看盤，內層就是原個股的財報分析
async function backOnce(p, f, code, re, zone = "watch") {
  await p.evaluate(() => history.back());
  await p.waitForFunction(z => CUR_ZONE === z, zone, { timeout: 10000 });
  await f.waitForFunction(([c, src]) => W.sel === c && W.dtab === "fin" && W.dsub.fin === "fana" && $("#main").classList.contains("show-detail") && new RegExp(src).test($("#sxBox")?.innerText || ""), [code, re.source], { timeout: 10000 });
  await p.waitForTimeout(800);
  assert.equal(await f.evaluate(() => W.sel), code, "停在原個股，沒有被後續導覽蓋掉");
}
// 返回後：財報資料直接用快取重畫，不重抓 company／stockinfo／usinfo；只允許回到看盤區本來就會恢復的報價輪詢（quote／intraday／stocks，未點連結直接切學堂再返回也一樣）
const noRefetch = (reqs, tag) => {
  assert.deepEqual(reqs.filter(u => /\/api\/(company|stockinfo|usinfo)/.test(u)), [], `${tag}：返回後不重抓財報資料`);
  assert.deepEqual(reqs.filter(u => !/\/api\/(quote|intraday|stocks)\b/.test(u)), [], `${tag}：返回後沒有報價輪詢以外的 /api 請求`);
};
// 獨立 watch.html 點連結：瀏覽器整頁換到 index.html（學堂），只允許 index.html 開頁本來就會發的報價／行事曆請求，不能有財報資料或其他新 /api
const standaloneApi = (reqs, tag) => {
  assert.deepEqual(reqs.filter(u => /\/api\/(company|stockinfo|usinfo)/.test(u)), [], `${tag}：點連結不抓財報資料`);
  assert.deepEqual(reqs.filter(u => !/\/api\/(quote|calendar)\b/.test(u)), [], `${tag}：點連結後只有 index.html 開頁本來就有的請求`);
};
// console error：測試環境擋掉外部網站（Google Fonts）造成的載入失敗不算，本站自己的錯誤一律要 0
const consoleErrs = p => { const a = []; p.on("console", m => { const u = m.location()?.url || ""; if (m.type() === "error" && !(/^Failed to load resource/.test(m.text()) && /^https?:\/\/(?!localhost|127\.0\.0\.1)/.test(u))) a.push(`${m.text()} @${u}`); }); return a; };

for (const width of [390, 1280]) test(`財報分析 → 學堂（主站嵌入）台股、美股 ${width}`, async () => {
  const { ctx, p, errs } = await open(B, S.url, "index.html#watch/list", { width, touch: width < 500 });
  await p.setViewportSize({ width, height: width < 500 ? 844 : 800 }); const cerr = consoleErrs(p);
  await p.route("**/api/company**", r => J(r, CO)); await p.route("**/api/stockinfo**", r => J(r, INFO));
  const f = await watchFrame(p);
  const api = []; p.on("request", q => { if (/\/api\//.test(q.url())) api.push(q.url()); });
  // 台股
  await f.evaluate(() => { select("2454"); setDtab("fin"); setDsub("fana"); });
  await f.waitForFunction(() => /ROE/.test($("#sxBox").innerText) && $("#sxBox [data-frles]"), null, { timeout: 15000 });
  const L = await linksOf(f); checkLinks(L, TW_ROWS, `台股 ${width}`);
  assert.ok(L.some(x => x.text === "了解「三率趨勢」怎麼看 ›" && !x.row), "財報趨勢圖標題旁有三率趨勢連結");
  const tw = await f.evaluate(() => $("#sxBox").innerText);
  assert.match(tw, /「優／中／弱」是一般經驗值[\s\S]*不是投資建議/, "底部優中弱說明保留");
  for (const k of ["ROE", "負債比", "流動比率", "獲利含金量", "自由現金流"]) assert.ok(!L.some(x => x.text.includes(k)), `${k} 不連課`);
  assert.ok(await noHOverflow(f), "iframe 沒有橫向溢出"); assert.ok(await noHOverflow(p), "外層沒有橫向溢出");
  // 點「營收成長」→ 學堂「基本面（一）」；點擊前後不新增 /api 請求
  await p.waitForTimeout(300); const n0 = api.length;
  await f.click('#sxBox li:has(b:text-is("營收成長")) [data-frles]');
  await p.waitForFunction(() => CUR_ZONE === "school" && CUR_SUB === "learn" && LESSONS[lessonIdx].id === "fund-rev", null, { timeout: 10000 });
  assert.equal(await p.evaluate(() => $("#lessonTitle").textContent), "基本面（一）：營收、三率與 EPS");
  await p.waitForTimeout(500);
  assert.deepEqual(api.slice(n0), [], "點連結前後新增 /api 請求數為 0");
  // 返回鍵按一次：回到原個股的財報分析（外層 goLesson 帶 ret＋個股記住返回點，popstate 重開原個股與子分頁）
  const n0b = api.length; await backOnce(p, f, "2454", /ROE/);
  noRefetch(api.slice(n0b), "台股");
  // 美股
  await f.evaluate(() => { select("AAPL"); setDtab("fin"); setDsub("fana"); });
  await f.waitForFunction(() => /財報優於預期/.test($("#sxBox").innerText) && $("#sxBox [data-frles]"), null, { timeout: 15000 });
  const U = await linksOf(f); checkLinks(U, US_ROWS, `美股 ${width}`);
  for (const k of ["ROE", "負債權益比", "流動比率", "財報優於預期"]) assert.ok(!U.some(x => x.text.includes(k)), `${k} 不連課`);
  assert.ok(await noHOverflow(f), "美股 iframe 沒有橫向溢出");
  const n1 = api.length;
  await f.click('#sxBox li:has(b:text-is("毛利率")) [data-frles]');
  await p.waitForFunction(() => CUR_SUB === "learn" && LESSONS[lessonIdx].id === "fund-rev", null, { timeout: 10000 });
  assert.equal(await p.evaluate(() => $("#lessonTitle").textContent), "基本面（一）：營收、三率與 EPS");
  await p.waitForTimeout(500);
  assert.deepEqual(api.slice(n1), [], "美股：點連結前後新增 /api 請求數為 0");
  const n1b = api.length; await backOnce(p, f, "AAPL", /財報優於預期/);
  noRefetch(api.slice(n1b), "美股");
  await ctx.close(); assert.deepEqual(errs, []); assert.deepEqual(cerr, [], "0 個 console error");
});

for (const width of [390, 1280]) test(`獨立 watch.html：連結記下課程後前往學堂，打開正確那一課（配息率 → 本益比與殖利率），返回一次回原個股財報分析 ${width}`, async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width, touch: width < 500 });
  await p.setViewportSize({ width, height: width < 500 ? 844 : 800 }); const cerr = consoleErrs(p);
  const api = []; p.on("request", q => { if (/\/api\//.test(q.url())) api.push(q.url()); });
  await p.route("**/api/company**", r => J(r, CO)); await p.route("**/api/stockinfo**", r => J(r, INFO));
  await p.evaluate(() => { select("2454"); setDtab("fin"); setDsub("fana"); });
  await p.waitForFunction(() => /ROE/.test($("#sxBox").innerText) && $("#sxBox [data-frles]"), null, { timeout: 15000 });
  checkLinks(await linksOf(p), TW_ROWS, `獨立 ${width}`);
  assert.ok(await noHOverflow(p));
  await p.waitForTimeout(300); const n0 = api.length;
  await Promise.all([p.waitForURL(/index\.html#school\/learn/), p.click('#sxBox li:has(b:text-is("配息率")) [data-frles]')]);
  await p.waitForFunction(() => typeof LESSONS !== "undefined" && CUR_SUB === "learn" && LESSONS[lessonIdx].id === "fund-val" && !$("#view-learn").hidden, null, { timeout: 10000 });
  assert.equal(await p.evaluate(() => $("#lessonTitle").textContent), "基本面（二）：本益比、淨值比與殖利率");
  // 點連結到學堂：整頁換到 index.html，只有 index.html 開頁本來就有的請求，連結本身不新增任何 /api（不抓財報）
  standaloneApi(api.slice(n0), "獨立台股");
  // 返回鍵按一次：瀏覽器回到 watch.html，重開原個股財報分析
  await p.goBack();
  await p.waitForFunction(() => typeof W !== "undefined" && W.sel === "2454" && W.dtab === "fin" && W.dsub.fin === "fana" && /ROE/.test(document.querySelector("#sxBox")?.innerText || ""), null, { timeout: 15000 });
  await ctx.close(); assert.deepEqual(errs, []); assert.deepEqual(cerr, [], "0 個 console error");
});

// 審查 P1：首頁 market/today（看盤 iframe 回報別名 daily）與研究區子路由開個股，進學堂後返回一次也要回原個股財報分析
for (const [start, zone] of [["market/today", "market"], ["research/earnings", "research"]]) for (const width of [390, 1280]) test(`財報分析 → 學堂（主站嵌入，從 ${start}）返回一次回原個股財報分析 ${width}`, async () => {
  const { ctx, p, errs } = await open(B, S.url, `index.html#${start}`, { width, touch: width < 500 });
  await p.setViewportSize({ width, height: width < 500 ? 844 : 800 }); const cerr = consoleErrs(p);
  await p.route("**/api/company**", r => J(r, CO)); await p.route("**/api/stockinfo**", r => J(r, INFO));
  const f = await watchFrame(p);
  const api = []; p.on("request", q => { if (/\/api\//.test(q.url())) api.push(q.url()); });
  await f.evaluate(() => { select("2454"); setDtab("fin"); setDsub("fana"); });
  await f.waitForFunction(() => /ROE/.test($("#sxBox").innerText) && $("#sxBox [data-frles]"), null, { timeout: 15000 });
  assert.equal(await p.evaluate(() => CUR_ZONE), zone);
  await p.waitForTimeout(300); const n0 = api.length;
  await f.click('#sxBox li:has(b:text-is("營收成長")) [data-frles]');
  await p.waitForFunction(() => CUR_SUB === "learn" && LESSONS[lessonIdx].id === "fund-rev", null, { timeout: 10000 });
  assert.equal(await p.evaluate(() => $("#lessonTitle").textContent), "基本面（一）：營收、三率與 EPS");
  await p.waitForTimeout(500);
  assert.deepEqual(api.slice(n0), [], "點連結前後新增 /api 請求數為 0");
  const n1 = api.length; await backOnce(p, f, "2454", /ROE/, zone);
  noRefetch(api.slice(n1), start);
  await ctx.close(); assert.deepEqual(errs, []); assert.deepEqual(cerr, [], "0 個 console error");
});

// 審查 P2(a)：獨立 watch.html 的美股，返回後重新載入 watch.html#AAPL 不能被重設回「走勢」
for (const width of [390, 1280]) test(`獨立 watch.html 美股：返回一次回原個股財報分析 ${width}`, async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width, touch: width < 500 });
  await p.setViewportSize({ width, height: width < 500 ? 844 : 800 }); const cerr = consoleErrs(p);
  const api = []; p.on("request", q => { if (/\/api\//.test(q.url())) api.push(q.url()); });
  await p.evaluate(() => { select("AAPL"); setDtab("fin"); setDsub("fana"); });
  await p.waitForFunction(() => /財報優於預期/.test($("#sxBox").innerText) && $("#sxBox [data-frles]"), null, { timeout: 15000 });
  checkLinks(await linksOf(p), US_ROWS, `獨立美股 ${width}`);
  await p.waitForTimeout(300); const n0 = api.length;
  await Promise.all([p.waitForURL(/index\.html#school\/learn/), p.click('#sxBox li:has(b:text-is("毛利率")) [data-frles]')]);
  await p.waitForFunction(() => typeof LESSONS !== "undefined" && CUR_SUB === "learn" && LESSONS[lessonIdx].id === "fund-rev", null, { timeout: 10000 });
  standaloneApi(api.slice(n0), "獨立美股");
  await p.goBack();
  await p.waitForFunction(() => typeof W !== "undefined" && W.sel === "AAPL" && W.dtab === "fin" && W.dsub.fin === "fana" && /財報優於預期/.test(document.querySelector("#sxBox")?.innerText || ""), null, { timeout: 15000 });
  await ctx.close(); assert.deepEqual(errs, []); assert.deepEqual(cerr, [], "0 個 console error");
});

// 審查 P2(b)：finrep.js 延後載入前先看過別的子頁（#sxBox 有舊內容）再切到財報分析，載入完成後要補畫成財報分析
test("finrep.js 延後載入：先看指標與狀態再切財報分析，載入後補畫（不卡在舊子頁）", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 1280, lazy: false });
  const cerr = consoleErrs(p);
  await p.route("**/api/company**", r => J(r, CO)); await p.route("**/api/stockinfo**", r => J(r, INFO));
  let release; const gate = new Promise(r => (release = r));
  await p.route("**/learner/finrep.js*", async r => { await gate; await r.continue(); });
  assert.equal(await p.evaluate(() => typeof SX.fana), "undefined", "finrep.js 還沒載入");
  await p.evaluate(() => { select("2454"); setDtab("ovw"); setDsub("state"); });
  await p.waitForFunction(() => $("#sxBox").childElementCount > 0, null, { timeout: 15000 });
  await p.evaluate(() => { setDtab("fin"); setDsub("fana"); lazy("earn"); });
  await p.waitForTimeout(300);
  assert.equal(await p.evaluate(() => typeof SX.fana), "undefined", "finrep.js 仍被擋住");
  release();
  await p.waitForFunction(() => typeof SX.fana === "function" && /ROE/.test($("#sxBox").innerText) && $("#sxBox [data-frles]"), null, { timeout: 15000 });
  await ctx.close(); assert.deepEqual(errs, []); assert.deepEqual(cerr, [], "0 個 console error");
});
